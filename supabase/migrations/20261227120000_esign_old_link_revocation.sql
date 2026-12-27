-- Round 13 e-sign parity: resent signing links are permanently invalidated.
-- Applies only to the shared TCR / TaxRes / Centurion office-envelope flow.
-- The active recipient.token_hash remains the only valid token after rotation.
-- Historical aliases are retained for audit, but cannot authenticate a signer.

update public.romylabs_esign_token_aliases
set revoked_at = coalesce(revoked_at, created_at, now())
where source in (
  'recipient_resend',
  'scheduled_reminder',
  'manual_resend',
  'recipient_correction',
  'reminder'
)
and revoked_at is null;

create or replace function public.revoke_romylabs_esign_old_alias()
returns trigger
language plpgsql
set search_path=public,pg_temp
as $$
begin
  if new.source in (
    'recipient_resend',
    'scheduled_reminder',
    'manual_resend',
    'recipient_correction',
    'reminder'
  ) then
    new.revoked_at := coalesce(new.revoked_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists trg_revoke_romylabs_esign_old_alias on public.romylabs_esign_token_aliases;
create trigger trg_revoke_romylabs_esign_old_alias
before insert on public.romylabs_esign_token_aliases
for each row
execute function public.revoke_romylabs_esign_old_alias();

comment on function public.revoke_romylabs_esign_old_alias()
is 'Round 13: old e-sign links are retained for audit but cannot be used after resend/rotation.';
