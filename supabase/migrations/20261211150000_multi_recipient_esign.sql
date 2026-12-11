-- Multi-recipient universal e-sign (RomyLabs Admin Portal).
--
-- Root cause being fixed: the public signing action resolved exactly one recipient
-- (the first role='signer') and the first submission flipped the WHOLE envelope to
-- 'signed'. The recipients/events/token-alias tables already existed; this migration
-- adds the missing atomic, per-recipient state machine on top of them.
--
-- Design rules
--   * Every signer owns an independent token (romylabs_esign_recipients.token_hash).
--   * A submission is stored per recipient (never merged into a shared PDF mid-flight),
--     so simultaneous signers cannot overwrite each other and every signature survives.
--   * The envelope row is locked FOR UPDATE for each state transition, so exactly one
--     caller wins the right to render the final PDF (finalize_claimed_at).
--   * The legacy single-signer flow is untouched: all new guards only apply when an
--     envelope has more than one signer recipient.
--   * No new tables. Existing RLS / immutable audit trigger / token alias table reused.

alter table public.romylabs_office_signing_documents
  add column if not exists routing_mode text not null default 'simultaneous',
  add column if not exists finalize_claimed_at timestamptz;

alter table public.romylabs_office_signing_documents
  drop constraint if exists romylabs_office_signing_documents_routing_mode_check;
alter table public.romylabs_office_signing_documents
  add constraint romylabs_office_signing_documents_routing_mode_check
  check (routing_mode in ('simultaneous','sequential'));

alter table public.romylabs_esign_recipients
  add column if not exists signature_name text,
  add column if not exists signature_mode text,
  add column if not exists submission jsonb,
  add column if not exists signature_image_path text,
  add column if not exists signed_ip text,
  add column if not exists signed_user_agent text,
  add column if not exists last_reminder_at timestamptz,
  add column if not exists reminder_count integer not null default 0,
  add column if not exists delivery_error text,
  add column if not exists delivery_failed_at timestamptz;

alter table public.romylabs_esign_recipients
  drop constraint if exists romylabs_esign_recipients_signature_mode_check;
alter table public.romylabs_esign_recipients
  add constraint romylabs_esign_recipients_signature_mode_check
  check (signature_mode is null or signature_mode in ('type','draw'));

-- ---------------------------------------------------------------------------
-- Premature-completion guard. Only applies to genuine multi-signer envelopes, so the
-- legacy single-signer finalizer (envelope row first, recipient row second) is unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.romylabs_esign_guard_envelope_completion()
returns trigger
language plpgsql
set search_path=public,pg_temp
as $$
declare v_signers integer; v_open integer;
begin
  if new.status='signed' and old.status is distinct from 'signed' then
    select count(*) filter (where role='signer'),
           count(*) filter (where role='signer' and status<>'completed')
      into v_signers,v_open
    from public.romylabs_esign_recipients where envelope_id=new.id;
    if v_signers>1 and v_open>0 then
      raise exception 'e-sign envelope cannot complete while % required recipient(s) have not signed',v_open
        using errcode='check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_romylabs_esign_guard_envelope_completion on public.romylabs_office_signing_documents;
create trigger trg_romylabs_esign_guard_envelope_completion
before update of status on public.romylabs_office_signing_documents
for each row execute function public.romylabs_esign_guard_envelope_completion();

-- ---------------------------------------------------------------------------
-- Create a multi-recipient envelope. One independent 256-bit token per signer.
-- Envelope + recipients start 'pending'; delivery is confirmed per recipient.
-- ---------------------------------------------------------------------------
create or replace function public.admin_romylabs_create_office_signing_envelope(
  p_product_key text,
  p_external_office_id text,
  p_firm_name text,
  p_title text,
  p_source_filename text,
  p_source_path text,
  p_recipients jsonb,
  p_fields jsonb,
  p_routing_mode text default 'simultaneous',
  p_expires_days integer default 14
) returns jsonb
language plpgsql security definer set search_path=public,extensions
as $$
declare
  v_product text; v_office text; v_mode text; v_id uuid:=gen_random_uuid();
  v_n integer; v_signers integer:=0; v_i integer;
  v_r jsonb; v_f jsonb; v_key text; v_role text; v_email text; v_name text;
  v_ids uuid[]:='{}'; v_keys text[]:='{}'; v_roles text[]:='{}'; v_emails text[]:='{}'; v_names text[]:='{}';
  v_tokens text[]:='{}'; v_hashes text[]:='{}';
  v_rfields jsonb[]:='{}';
  v_fields jsonb:='[]'::jsonb; v_seen_fields text[]:='{}';
  v_pos integer; v_first_signer integer:=null; v_fid text;
  v_out jsonb:='[]'::jsonb; v_exp timestamptz;
begin
  v_product:=lower(trim(coalesce(p_product_key,'')));
  v_office:=trim(coalesce(p_external_office_id,''));
  if v_product='' or v_office='' then raise exception 'office is required'; end if;
  if not public.can_manage_romylabs_office_esign(v_product,v_office) then raise exception 'not authorized'; end if;
  if not exists(select 1 from public.romylabs_office_registry r where r.product_key=v_product and r.external_office_id=v_office) then
    raise exception 'office is not registered';
  end if;
  if coalesce(trim(p_title),'')='' then raise exception 'document title required'; end if;
  if coalesce(trim(p_source_filename),'')='' or lower(trim(p_source_filename)) not like '%.pdf' then raise exception 'PDF filename required'; end if;
  if coalesce(trim(p_source_path),'')='' or p_source_path not like v_product||'/'||v_office||'/%' then raise exception 'invalid document storage path'; end if;
  v_mode:=lower(trim(coalesce(p_routing_mode,'simultaneous')));
  if v_mode not in ('simultaneous','sequential') then raise exception 'invalid routing mode'; end if;
  if jsonb_typeof(coalesce(p_recipients,'null'::jsonb))<>'array' then raise exception 'recipients must be an array'; end if;
  v_n:=jsonb_array_length(p_recipients);
  if v_n<1 or v_n>10 then raise exception 'between 1 and 10 recipients are required'; end if;
  if jsonb_typeof(coalesce(p_fields,'null'::jsonb))<>'array' or jsonb_array_length(p_fields)=0 then
    raise exception 'at least one signing field is required';
  end if;

  -- Recipients (array order == signing order for sequential routing).
  v_i:=0;
  for v_r in select * from jsonb_array_elements(p_recipients) loop
    v_i:=v_i+1;
    v_key:=trim(coalesce(v_r->>'key',''));
    v_role:=lower(trim(coalesce(v_r->>'role','signer')));
    v_email:=lower(trim(coalesce(v_r->>'email','')));
    v_name:=nullif(trim(coalesce(v_r->>'name','')),'');
    if v_key='' then raise exception 'every recipient needs a key'; end if;
    if v_key=any(v_keys) then raise exception 'duplicate recipient key'; end if;
    if v_role not in ('signer','cc') then raise exception 'unsupported recipient role'; end if;
    if v_email='' or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'valid email required for every recipient'; end if;
    if v_email=any(v_emails) then raise exception 'each recipient needs a unique email address'; end if;
    if v_role='signer' and v_name is null then raise exception 'every signer needs a name'; end if;
    v_keys:=v_keys||v_key; v_roles:=v_roles||v_role; v_emails:=v_emails||v_email; v_names:=v_names||coalesce(v_name,'');
    v_ids:=v_ids||gen_random_uuid();
    if v_role='signer' then
      v_signers:=v_signers+1;
      if v_first_signer is null then v_first_signer:=v_i; end if;
      v_tokens:=v_tokens||encode(gen_random_bytes(32),'hex');
      v_hashes:=v_hashes||encode(digest(v_tokens[v_i],'sha256'),'hex');
    else
      v_tokens:=v_tokens||''::text;
      v_hashes:=v_hashes||''::text;
    end if;
    v_rfields:=v_rfields||'[]'::jsonb;
  end loop;
  if v_signers<1 then raise exception 'at least one signer is required'; end if;

  -- Fields: each belongs to exactly one signer.
  for v_f in select * from jsonb_array_elements(p_fields) loop
    if jsonb_typeof(v_f)<>'object' then raise exception 'invalid field'; end if;
    if coalesce(v_f->>'type','') not in ('signature','initials','date','name','title','text') then raise exception 'unsupported signing field type'; end if;
    v_fid:=trim(coalesce(v_f->>'id',''));
    if v_fid='' then raise exception 'every field needs an id'; end if;
    if v_fid=any(v_seen_fields) then raise exception 'duplicate field id'; end if;
    v_seen_fields:=v_seen_fields||v_fid;
    v_key:=trim(coalesce(v_f->>'recipient_key',''));
    if v_key='' then
      if v_signers=1 then v_pos:=v_first_signer;
      else raise exception 'every field must be assigned to a recipient'; end if;
    else
      v_pos:=array_position(v_keys,v_key);
      if v_pos is null then raise exception 'field assigned to an unknown recipient'; end if;
    end if;
    if v_roles[v_pos]<>'signer' then raise exception 'fields can only be assigned to signers'; end if;
    v_f:=(v_f-'recipient_key')||jsonb_build_object('recipient_key',v_keys[v_pos],'recipient_id',v_ids[v_pos]::text,'recipient_order',v_pos);
    v_fields:=v_fields||jsonb_build_array(v_f);
    v_rfields[v_pos]:=v_rfields[v_pos]||jsonb_build_array(v_f);
  end loop;

  for v_i in 1..v_n loop
    if v_roles[v_i]='signer' and not exists(select 1 from jsonb_array_elements(v_rfields[v_i]) f where f->>'type'='signature') then
      raise exception 'every signer needs at least one signature field (%)',v_names[v_i];
    end if;
  end loop;

  v_exp:=now()+make_interval(days=>greatest(least(coalesce(p_expires_days,14),90),1));
  insert into public.romylabs_office_signing_documents(
    id,product_key,external_office_id,firm_name,title,source_filename,source_path,
    signer_name,signer_email,fields,token_hash,status,sent_at,expires_at,created_by,routing_mode,audit
  ) values(
    v_id,v_product,v_office,trim(p_firm_name),trim(p_title),trim(p_source_filename),trim(p_source_path),
    nullif(v_names[v_first_signer],''),v_emails[v_first_signer],v_fields,v_hashes[v_first_signer],'pending',null,v_exp,
    auth.jwt()->>'email',v_mode,
    jsonb_build_array(jsonb_build_object('event','created','at',now(),'actor',coalesce(auth.jwt()->>'email','platform-admin'),
      'recipients',v_n,'routing_mode',v_mode))
  );

  for v_i in 1..v_n loop
    insert into public.romylabs_esign_recipients(id,envelope_id,recipient_order,role,name,email,status,token_hash,fields)
    values(v_ids[v_i],v_id,v_i,v_roles[v_i],nullif(v_names[v_i],''),v_emails[v_i],'pending',nullif(v_hashes[v_i],''),v_rfields[v_i]);
    v_out:=v_out||jsonb_build_array(jsonb_build_object(
      'id',v_ids[v_i],'key',v_keys[v_i],'role',v_roles[v_i],'order',v_i,'name',nullif(v_names[v_i],''),'email',v_emails[v_i],
      'token',nullif(v_tokens[v_i],''),
      'sign_url',case when v_tokens[v_i]<>'' then '/office-sign/'||v_tokens[v_i] else null end));
  end loop;

  insert into public.romylabs_esign_events(envelope_id,event_type,actor_email,actor_name,metadata,occurred_at)
  values(v_id,'created',auth.jwt()->>'email',auth.jwt()->>'email',
    jsonb_build_object('routing_mode',v_mode,'recipient_count',v_n,'signer_count',v_signers,'source','admin_portal'),now());

  return jsonb_build_object('ok',true,'id',v_id,'routing_mode',v_mode,'recipients',v_out);
end $$;

revoke all on function public.admin_romylabs_create_office_signing_envelope(text,text,text,text,text,text,jsonb,jsonb,text,integer) from public,anon;
grant execute on function public.admin_romylabs_create_office_signing_envelope(text,text,text,text,text,text,jsonb,jsonb,text,integer) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Per-recipient delivery state (called by send-email after Stalwart accepts mail).
-- ---------------------------------------------------------------------------
create or replace function public.admin_romylabs_esign_recipient_mark_sent(
  p_recipient_id uuid,
  p_event text default 'sent',
  p_submission_id text default null
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_env public.romylabs_office_signing_documents; v_rec public.romylabs_esign_recipients; v_event text; v_now timestamptz:=now();
begin
  if not public._is_platform_admin() then raise exception 'not authorized'; end if;
  v_event:=case lower(coalesce(p_event,'')) when 'resent' then 'resent' when 'reminder' then 'reminder_sent' else 'sent' end;
  select e.* into v_env from public.romylabs_office_signing_documents e
    join public.romylabs_esign_recipients r on r.envelope_id=e.id where r.id=p_recipient_id for update of e;
  if not found then return jsonb_build_object('ok',false,'error','recipient not found'); end if;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id for update;
  if v_env.status not in ('pending','sent','viewed') then
    return jsonb_build_object('ok',false,'error','document is in terminal state','status',v_env.status);
  end if;
  if v_rec.role<>'signer' or v_rec.status in ('completed','declined','skipped') then
    return jsonb_build_object('ok',false,'error','recipient is not awaiting delivery','status',v_rec.status);
  end if;

  update public.romylabs_esign_recipients
    set status=case when status='viewed' then 'viewed' else 'sent' end,
        sent_at=case when v_event='reminder_sent' then coalesce(sent_at,v_now) else v_now end,
        delivery_error=null,delivery_failed_at=null,
        last_reminder_at=case when v_event='reminder_sent' then v_now else last_reminder_at end,
        reminder_count=reminder_count+case when v_event='reminder_sent' then 1 else 0 end,
        updated_at=v_now
    where id=p_recipient_id;

  update public.romylabs_office_signing_documents
    set status=case when status='pending' then 'sent' else status end,
        sent_at=coalesce(sent_at,v_now),updated_at=v_now,
        audit=audit||jsonb_build_array(jsonb_build_object('event',v_event,'at',v_now,'recipient_id',p_recipient_id,'email',v_rec.email,
          'actor',coalesce(auth.jwt()->>'email','platform-admin')))
    where id=v_env.id;

  insert into public.romylabs_esign_events(envelope_id,recipient_id,event_type,actor_email,actor_name,metadata,occurred_at)
  values(v_env.id,p_recipient_id,v_event,auth.jwt()->>'email',v_rec.name,
    jsonb_build_object('recipient_email',v_rec.email,'submission_id',p_submission_id,'source','admin_portal'),v_now);
  return jsonb_build_object('ok',true,'envelope_id',v_env.id,'recipient_id',p_recipient_id,'event',v_event);
end $$;
revoke all on function public.admin_romylabs_esign_recipient_mark_sent(uuid,text,text) from public,anon;
grant execute on function public.admin_romylabs_esign_recipient_mark_sent(uuid,text,text) to authenticated,service_role;

create or replace function public.admin_romylabs_esign_recipient_mark_failed(
  p_recipient_id uuid,
  p_error text default null
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_rec public.romylabs_esign_recipients; v_now timestamptz:=now();
begin
  if not public._is_platform_admin() then raise exception 'not authorized'; end if;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id for update;
  if not found then return jsonb_build_object('ok',false,'error','recipient not found'); end if;
  if v_rec.status in ('completed','declined','skipped') then return jsonb_build_object('ok',false,'error','recipient is terminal'); end if;
  update public.romylabs_esign_recipients
    set delivery_error=left(coalesce(p_error,'delivery failed'),300),delivery_failed_at=v_now,updated_at=v_now
    where id=p_recipient_id;
  insert into public.romylabs_esign_events(envelope_id,recipient_id,event_type,actor_email,actor_name,metadata,occurred_at)
  values(v_rec.envelope_id,p_recipient_id,'delivery_failed',auth.jwt()->>'email',v_rec.name,
    jsonb_build_object('recipient_email',v_rec.email,'error',left(coalesce(p_error,'delivery failed'),300)),v_now);
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.admin_romylabs_esign_recipient_mark_failed(uuid,text) from public,anon;
grant execute on function public.admin_romylabs_esign_recipient_mark_failed(uuid,text) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Individual resend / reminder: rotate ONE recipient's link, preserve the old one.
-- ---------------------------------------------------------------------------
create or replace function public.admin_romylabs_refresh_recipient_signing_link(
  p_document_id uuid,
  p_recipient_id uuid,
  p_expires_days integer default 14
) returns jsonb
language plpgsql security definer set search_path=public,extensions
as $$
declare
  v_env public.romylabs_office_signing_documents; v_rec public.romylabs_esign_recipients;
  v_token text; v_hash text; v_now timestamptz:=now(); v_exp timestamptz;
begin
  select * into v_env from public.romylabs_office_signing_documents where id=p_document_id for update;
  if not found then return jsonb_build_object('ok',false,'error','not found'); end if;
  if not public.can_manage_romylabs_office_esign(v_env.product_key,v_env.external_office_id) then raise exception 'not authorized'; end if;
  if v_env.status not in ('pending','sent','viewed') then
    return jsonb_build_object('ok',false,'error','document cannot be resent','status',v_env.status);
  end if;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id and envelope_id=p_document_id for update;
  if not found then return jsonb_build_object('ok',false,'error','recipient not found'); end if;
  if v_rec.role<>'signer' then return jsonb_build_object('ok',false,'error','only signers receive signing links'); end if;
  if v_rec.status in ('completed','declined','skipped') then
    return jsonb_build_object('ok',false,'error','recipient has already finished','status',v_rec.status);
  end if;
  if v_env.routing_mode='sequential' and exists(
    select 1 from public.romylabs_esign_recipients o
    where o.envelope_id=p_document_id and o.role='signer' and o.recipient_order<v_rec.recipient_order and o.status<>'completed'
  ) then
    return jsonb_build_object('ok',false,'error','it is not this recipient''s turn yet (sequential signing)');
  end if;

  if v_rec.token_hash is not null then
    insert into public.romylabs_esign_token_aliases(token_hash,envelope_id,recipient_id,source,created_at)
    values(v_rec.token_hash,p_document_id,p_recipient_id,'recipient_resend',v_now)
    on conflict (token_hash) do update set revoked_at=null,recipient_id=excluded.recipient_id;
  end if;
  v_token:=encode(gen_random_bytes(32),'hex');
  v_hash:=encode(digest(v_token,'sha256'),'hex');
  v_exp:=greatest(coalesce(v_env.expires_at,v_now),v_now+make_interval(days=>greatest(least(coalesce(p_expires_days,14),90),1)));

  update public.romylabs_esign_recipients set token_hash=v_hash,updated_at=v_now where id=p_recipient_id;
  update public.romylabs_office_signing_documents
    set token_hash=case when token_hash is not distinct from v_rec.token_hash then v_hash else token_hash end,
        expires_at=v_exp,updated_at=v_now,
        audit=audit||jsonb_build_array(jsonb_build_object('event','resend_prepared','at',v_now,'recipient_id',p_recipient_id,
          'email',v_rec.email,'actor',coalesce(auth.jwt()->>'email','platform-admin')))
    where id=p_document_id;
  insert into public.romylabs_esign_events(envelope_id,recipient_id,event_type,actor_email,actor_name,metadata,occurred_at)
  values(p_document_id,p_recipient_id,'resend_prepared',auth.jwt()->>'email',auth.jwt()->>'email',
    jsonb_build_object('recipient_email',v_rec.email,'source','admin_portal'),v_now);

  return jsonb_build_object('ok',true,'id',p_document_id,'recipient_id',p_recipient_id,'token',v_token,
    'sign_url','/office-sign/'||v_token,'signer_name',v_rec.name,'signer_email',v_rec.email,
    'title',v_env.title,'firm_name',v_env.firm_name,'expires_at',v_exp);
end $$;
revoke all on function public.admin_romylabs_refresh_recipient_signing_link(uuid,uuid,integer) from public,anon;
grant execute on function public.admin_romylabs_refresh_recipient_signing_link(uuid,uuid,integer) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Recipient list for the dashboard (no tokens, no submission payloads).
-- ---------------------------------------------------------------------------
create or replace function public.admin_romylabs_office_esign_recipients(p_product_key text,p_external_office_id text)
returns table(
  id uuid,envelope_id uuid,recipient_order integer,role text,name text,email text,status text,
  sent_at timestamptz,opened_at timestamptz,completed_at timestamptz,declined_at timestamptz,decline_reason text,
  last_reminder_at timestamptz,reminder_count integer,delivery_error text,delivery_failed_at timestamptz,signature_mode text
)
language sql stable security definer set search_path=public
as $$
  select r.id,r.envelope_id,r.recipient_order,r.role,r.name,r.email,r.status,r.sent_at,r.opened_at,r.completed_at,
         r.declined_at,r.decline_reason,r.last_reminder_at,r.reminder_count,r.delivery_error,r.delivery_failed_at,r.signature_mode
  from public.romylabs_esign_recipients r
  join public.romylabs_office_signing_documents d on d.id=r.envelope_id
  where public.can_manage_romylabs_office_esign(p_product_key,p_external_office_id)
    and d.product_key=p_product_key and d.external_office_id=p_external_office_id
  order by d.created_at desc,r.recipient_order
$$;
revoke all on function public.admin_romylabs_office_esign_recipients(text,text) from public,anon;
grant execute on function public.admin_romylabs_office_esign_recipients(text,text) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Public-link helpers. SERVICE ROLE ONLY (called by the office-agreement-file edge
-- function after it validates the secret token). Never exposed to anon/authenticated.
-- ---------------------------------------------------------------------------
create or replace function public.romylabs_esign_mark_recipient_viewed(p_recipient_id uuid)
returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_env public.romylabs_office_signing_documents; v_rec public.romylabs_esign_recipients; v_now timestamptz:=now(); v_first boolean:=false;
begin
  select e.* into v_env from public.romylabs_office_signing_documents e
    join public.romylabs_esign_recipients r on r.envelope_id=e.id where r.id=p_recipient_id for update of e;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id for update;
  if v_env.status in ('pending','sent','viewed') and v_rec.status in ('pending','sent') then
    update public.romylabs_esign_recipients set status='viewed',opened_at=coalesce(opened_at,v_now),updated_at=v_now where id=p_recipient_id;
    update public.romylabs_office_signing_documents
      set status=case when status in ('pending','sent') then 'viewed' else status end,
          opened_at=coalesce(opened_at,v_now),updated_at=v_now
      where id=v_env.id;
    v_first:=true;
  end if;
  return jsonb_build_object('ok',true,'first_view',v_first,'recipient_status',case when v_first then 'viewed' else v_rec.status end);
end $$;
revoke all on function public.romylabs_esign_mark_recipient_viewed(uuid) from public,anon,authenticated;
grant execute on function public.romylabs_esign_mark_recipient_viewed(uuid) to service_role;

create or replace function public.romylabs_esign_submit_recipient(
  p_recipient_id uuid,
  p_signature_name text,
  p_signature_mode text,
  p_submission jsonb,
  p_signature_image_path text,
  p_ip text,
  p_user_agent text
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_env public.romylabs_office_signing_documents; v_rec public.romylabs_esign_recipients;
  v_envelope uuid; v_now timestamptz:=now(); v_open integer; v_claim boolean:=false; v_next uuid:=null;
  v_min_open integer; v_already boolean:=false;
begin
  select envelope_id into v_envelope from public.romylabs_esign_recipients where id=p_recipient_id;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select * into v_env from public.romylabs_office_signing_documents where id=v_envelope for update;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id for update;

  if v_rec.role<>'signer' then return jsonb_build_object('ok',false,'code','not_signer'); end if;

  if v_rec.status='completed' then
    v_already:=true;   -- duplicate submission: keep the original signature untouched
  else
    if v_env.status not in ('sent','viewed') or v_rec.status in ('declined','skipped') then
      return jsonb_build_object('ok',false,'code','not_signable','status',v_env.status,'recipient_status',v_rec.status);
    end if;
    if v_env.routing_mode='sequential' and exists(
      select 1 from public.romylabs_esign_recipients o
      where o.envelope_id=v_envelope and o.role='signer' and o.recipient_order<v_rec.recipient_order and o.status<>'completed'
    ) then
      return jsonb_build_object('ok',false,'code','not_your_turn');
    end if;
    if coalesce(trim(p_signature_name),'')='' then return jsonb_build_object('ok',false,'code','signature_required'); end if;

    update public.romylabs_esign_recipients
      set status='completed',completed_at=v_now,signature_name=trim(p_signature_name),
          signature_mode=case when p_signature_mode='draw' then 'draw' else 'type' end,
          submission=p_submission,signature_image_path=p_signature_image_path,
          signed_ip=p_ip,signed_user_agent=left(coalesce(p_user_agent,''),400),
          opened_at=coalesce(opened_at,v_now),updated_at=v_now
      where id=p_recipient_id;
    update public.romylabs_office_signing_documents
      set updated_at=v_now,
          audit=audit||jsonb_build_array(jsonb_build_object('event','recipient_signed','at',v_now,'recipient_id',p_recipient_id,
            'email',v_rec.email,'signer',trim(p_signature_name),'ip',p_ip,'user_agent',left(coalesce(p_user_agent,''),400)))
      where id=v_envelope;
    insert into public.romylabs_esign_events(envelope_id,recipient_id,event_type,actor_email,actor_name,ip_address,user_agent,metadata,occurred_at)
    values(v_envelope,p_recipient_id,'recipient_completed',v_rec.email,trim(p_signature_name),p_ip,left(coalesce(p_user_agent,''),400),
      jsonb_build_object('signature_mode',case when p_signature_mode='draw' then 'draw' else 'type' end,
        'fields_completed',coalesce((select count(*) from jsonb_object_keys(coalesce(p_submission->'fields','{}'::jsonb))),0)),v_now);
  end if;

  select count(*),min(recipient_order) into v_open,v_min_open
    from public.romylabs_esign_recipients where envelope_id=v_envelope and role='signer' and status<>'completed';

  if v_env.status in ('sent','viewed') then
    if v_open=0 then
      if v_env.finalize_claimed_at is null or v_env.finalize_claimed_at<v_now-interval '5 minutes' then
        update public.romylabs_office_signing_documents set finalize_claimed_at=v_now where id=v_envelope;
        v_claim:=true;
      end if;
    elsif v_env.routing_mode='sequential' and not v_already then
      select id into v_next from public.romylabs_esign_recipients
        where envelope_id=v_envelope and role='signer' and recipient_order=v_min_open and status='pending';
    end if;
  end if;

  return jsonb_build_object('ok',true,'already_signed',v_already,'completed_at',coalesce(v_rec.completed_at,v_now),
    'remaining',v_open,'all_complete',(v_open=0),'claim',v_claim,'next_recipient_id',v_next,
    'envelope_status',v_env.status);
end $$;
revoke all on function public.romylabs_esign_submit_recipient(uuid,text,text,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.romylabs_esign_submit_recipient(uuid,text,text,jsonb,text,text,text) to service_role;

create or replace function public.romylabs_esign_claim_finalize(p_envelope_id uuid)
returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_env public.romylabs_office_signing_documents; v_open integer; v_now timestamptz:=now();
begin
  select * into v_env from public.romylabs_office_signing_documents where id=p_envelope_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if v_env.status not in ('sent','viewed') then return jsonb_build_object('ok',true,'claim',false,'status',v_env.status); end if;
  select count(*) into v_open from public.romylabs_esign_recipients where envelope_id=p_envelope_id and role='signer' and status<>'completed';
  if v_open>0 then return jsonb_build_object('ok',true,'claim',false,'remaining',v_open); end if;
  if v_env.finalize_claimed_at is not null and v_env.finalize_claimed_at>=v_now-interval '5 minutes' then
    return jsonb_build_object('ok',true,'claim',false,'reason','finalize_in_progress');
  end if;
  update public.romylabs_office_signing_documents set finalize_claimed_at=v_now where id=p_envelope_id;
  return jsonb_build_object('ok',true,'claim',true);
end $$;
revoke all on function public.romylabs_esign_claim_finalize(uuid) from public,anon,authenticated;
grant execute on function public.romylabs_esign_claim_finalize(uuid) to service_role;

create or replace function public.romylabs_esign_decline_recipient(p_recipient_id uuid,p_reason text)
returns jsonb
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_env public.romylabs_office_signing_documents; v_rec public.romylabs_esign_recipients; v_envelope uuid; v_now timestamptz:=now();
begin
  select envelope_id into v_envelope from public.romylabs_esign_recipients where id=p_recipient_id;
  if not found then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select * into v_env from public.romylabs_office_signing_documents where id=v_envelope for update;
  select * into v_rec from public.romylabs_esign_recipients where id=p_recipient_id for update;
  if v_rec.role<>'signer' then return jsonb_build_object('ok',false,'code','not_signer'); end if;
  if v_env.status not in ('sent','viewed') or v_rec.status in ('completed','declined','skipped') then
    return jsonb_build_object('ok',false,'code','not_declinable','status',v_env.status,'recipient_status',v_rec.status);
  end if;
  if coalesce(trim(p_reason),'')='' then return jsonb_build_object('ok',false,'code','reason_required'); end if;
  update public.romylabs_esign_recipients set status='declined',declined_at=v_now,decline_reason=trim(p_reason),updated_at=v_now where id=p_recipient_id;
  update public.romylabs_esign_recipients set status='skipped',updated_at=v_now
    where envelope_id=v_envelope and id<>p_recipient_id and status in ('pending','sent','viewed');
  update public.romylabs_office_signing_documents
    set status='declined',declined_at=v_now,decline_reason=coalesce(v_rec.name,v_rec.email)||': '||trim(p_reason),updated_at=v_now,
        audit=audit||jsonb_build_array(jsonb_build_object('event','declined','at',v_now,'recipient_id',p_recipient_id,'email',v_rec.email,'reason',trim(p_reason)))
    where id=v_envelope;
  return jsonb_build_object('ok',true,'declined_at',v_now,'recipient_name',v_rec.name,'recipient_email',v_rec.email);
end $$;
revoke all on function public.romylabs_esign_decline_recipient(uuid,text) from public,anon,authenticated;
grant execute on function public.romylabs_esign_decline_recipient(uuid,text) to service_role;
