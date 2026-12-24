-- RomyLabs merchant-only Stripe reconciliation, fee monitoring, alerts and tax policy.
-- Additive: no existing table, row, function or policy is changed.

create table if not exists public.romylabs_stripe_transactions (
  id text primary key,                          -- Stripe balance transaction id
  created_at timestamptz not null,
  type text not null,
  status text not null,                         -- pending | available
  currency text not null,
  kind text not null check (kind in ('charge','processing_fee','billing_fee','tax_fee','other_fee','refund','adjustment','payout')),
  gross_cents bigint not null default 0,
  processing_fee_cents bigint not null default 0,
  billing_fee_cents bigint not null default 0,
  tax_fee_cents bigint not null default 0,
  other_fee_cents bigint not null default 0,
  refund_cents bigint not null default 0,
  adjustment_cents bigint not null default 0,
  net_cents bigint not null default 0,
  fee_date date,                                -- day a separately billed Stripe fee covers
  attributed_charge_txn text,                   -- only when exactly one charge matches that day
  description text,
  charge_id text,
  payment_intent_id text,
  invoice_id text,
  stripe_customer_id text,
  customer_name text,
  payment_method text,
  account_id uuid references public.romylabs_billing_accounts(id) on delete set null,
  product_key text,
  synced_at timestamptz not null default now()
);
create index if not exists romylabs_stripe_transactions_created_idx on public.romylabs_stripe_transactions(created_at desc);
create index if not exists romylabs_stripe_transactions_account_idx on public.romylabs_stripe_transactions(account_id);

-- Mirror of RomyLabs' own Stripe subscriptions (used to stop false "unpaid" reminders).
create table if not exists public.romylabs_stripe_subscriptions (
  subscription_id text primary key,
  account_id uuid references public.romylabs_billing_accounts(id) on delete set null,
  status text not null,
  amount_cents bigint not null default 0,
  automatic_tax boolean not null default false,
  current_period_end timestamptz,
  cancel_at timestamptz,
  synced_at timestamptz not null default now()
);

create table if not exists public.romylabs_stripe_sync_state (
  id boolean primary key default true check (id),
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  fee_percent_threshold numeric(5,2) not null default 4.50 check (fee_percent_threshold between 0 and 100)
);
insert into public.romylabs_stripe_sync_state(id) values (true) on conflict (id) do nothing;

-- One row per email. The unique key is what prevents duplicate receipts and alerts.
create table if not exists public.romylabs_stripe_notifications (
  dedupe_key text primary key,
  category text not null check (category in ('receipt','alert','monthly_summary')),
  subject text not null,
  html text not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','skipped')),
  attempts integer not null default 0,
  last_error text,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

-- Automatic Stripe Tax is OFF unless a row here, approved by an administrator, says otherwise.
create table if not exists public.romylabs_billing_tax_policy (
  scope_key text primary key check (scope_key = 'default' or scope_key ~ '^(product|office):[A-Za-z0-9_:-]{2,120}$'),
  automatic_tax boolean not null default false,
  reason text not null,
  approved_by text not null,
  approved_at timestamptz not null default now()
);
create table if not exists public.romylabs_billing_tax_policy_audit (
  id bigint generated always as identity primary key,
  action text not null,
  scope_key text not null,
  old_value jsonb,
  new_value jsonb,
  changed_by text,
  changed_at timestamptz not null default now()
);
create or replace function public.romylabs_audit_tax_policy() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.romylabs_billing_tax_policy_audit(action,scope_key,old_value,new_value,changed_by)
  values (tg_op, coalesce(new.scope_key, old.scope_key),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end,
          coalesce(auth.jwt()->>'email', auth.role(), current_user));
  return coalesce(new, old);
end $$;
revoke all on function public.romylabs_audit_tax_policy() from public, anon, authenticated;
drop trigger if exists romylabs_billing_tax_policy_audit on public.romylabs_billing_tax_policy;
create trigger romylabs_billing_tax_policy_audit after insert or update or delete
  on public.romylabs_billing_tax_policy for each row execute function public.romylabs_audit_tax_policy();
insert into public.romylabs_billing_tax_policy(scope_key,automatic_tax,reason,approved_by)
values ('default', false, 'Default: automatic Stripe Tax off unless explicitly authorized', 'migration'),
  -- Restore Relay already collects with automatic tax on. Keep that until the Florida treatment is confirmed.
  ('product:restore_relay', true, 'Keeps the existing live setting until the Florida tax treatment is confirmed', 'migration')
on conflict (scope_key) do nothing;

-- A partial refund lowers amount_cents (what was kept); this records what went back.
alter table public.romylabs_subscription_payments
  add column if not exists refunded_cents bigint not null default 0 check (refunded_cents >= 0);

-- Office rule wins over product rule, product over default. No row means off.
create or replace function public.romylabs_billing_auto_tax(p_product_key text, p_office_ref text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select automatic_tax from public.romylabs_billing_tax_policy
     where scope_key in ('office:'||p_product_key||':'||p_office_ref, 'product:'||p_product_key, 'default')
     order by case when scope_key like 'office:%' then 1 when scope_key like 'product:%' then 2 else 3 end
     limit 1), false)
$$;
revoke all on function public.romylabs_billing_auto_tax(text,text) from public, anon, authenticated;
grant execute on function public.romylabs_billing_auto_tax(text,text) to service_role;

create or replace function public.romylabs_set_billing_tax_policy(p_scope_key text, p_automatic_tax boolean, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public._is_platform_admin() then raise exception 'not authorized'; end if;
  if coalesce(length(trim(p_reason)),0) < 10 then raise exception 'A written reason is required'; end if;
  insert into public.romylabs_billing_tax_policy(scope_key,automatic_tax,reason,approved_by,approved_at)
  values (p_scope_key, p_automatic_tax, trim(p_reason), coalesce(auth.jwt()->>'email','service_role'), now())
  on conflict (scope_key) do update set automatic_tax = excluded.automatic_tax, reason = excluded.reason,
    approved_by = excluded.approved_by, approved_at = excluded.approved_at;
end $$;
revoke all on function public.romylabs_set_billing_tax_policy(text,boolean,text) from public, anon;
grant execute on function public.romylabs_set_billing_tax_policy(text,boolean,text) to authenticated, service_role;

-- Platform administrators read; only the server writes.
do $$
declare t text;
begin
  foreach t in array array['romylabs_stripe_transactions','romylabs_stripe_subscriptions','romylabs_stripe_sync_state',
    'romylabs_stripe_notifications','romylabs_billing_tax_policy','romylabs_billing_tax_policy_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t||'_platform_admin_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public._is_platform_admin())', t||'_platform_admin_read', t);
  end loop;
end $$;

-- The November receipt predates this system: never send it again.
insert into public.romylabs_stripe_notifications(dedupe_key,category,subject,html,status)
values ('receipt:in_1UdcxnFomt0HrzTfK70fQV9c','receipt','(sent before automatic receipts tracking)','','skipped')
on conflict (dedupe_key) do nothing;
