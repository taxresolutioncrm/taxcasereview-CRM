-- Nashville Tax Solutions is billed and has paid $1,965.00 monthly by Zelle (confirmed by Romy, 12/23/2026).
-- Corrects existing records only: no new payments, invoices, charges or emails. Safe to run twice.
-- Run after migration 20261223160200.
-- Applied to production 12/24/2026.
begin;
do $$
declare
  v_id uuid := '3aa7c0d0-3765-4e9c-9838-9e8efa6c4448';
  v_before jsonb; n int;
begin
  if not exists (select 1 from public.romylabs_billing_accounts where id=v_id and monthly_amount_cents=195000) then
    raise notice 'Nothing to correct.'; return;
  end if;
  select jsonb_build_object(
    'account', (select to_jsonb(a) from public.romylabs_billing_accounts a where a.id=v_id),
    'invoices', (select jsonb_agg(to_jsonb(i)) from public.romylabs_invoices i where i.account_id=v_id),
    'payments', (select jsonb_agg(to_jsonb(p)) from public.romylabs_subscription_payments p where p.account_id=v_id),
    'office', (select jsonb_agg(to_jsonb(r)) from public.romylabs_office_registry r
               where r.product_key='taxres_crm' and r.external_office_id='489ace07-1a6b-4864-833a-4f8420568b40'))
  into v_before;

  update public.romylabs_billing_accounts set agreed_monthly_amount_cents=196500, updated_at=now() where id=v_id;

  update public.romylabs_invoices set amount_cents=196500, amount_paid_cents=196500, updated_at=now()
    where account_id=v_id and status='paid' and amount_cents=195000 and amount_paid_cents=195000
      and period_start in ('2026-09-01','2026-10-01','2026-11-01','2026-12-01');
  get diagnostics n = row_count;
  if n <> 4 then raise exception 'Expected 4 invoices, found %', n; end if;

  update public.romylabs_subscription_payments set amount_cents=196500
    where account_id=v_id and status='succeeded' and provider='zelle' and amount_cents=195000;
  get diagnostics n = row_count;
  if n <> 4 then raise exception 'Expected 4 payments, found %', n; end if;

  update public.romylabs_office_registry set status='active', monthly_amount=1965, updated_at=now()
    where product_key='taxres_crm' and external_office_id='489ace07-1a6b-4864-833a-4f8420568b40';

  insert into public.romylabs_collection_events(account_id, event_type, detail, created_by)
  values (v_id, 'manual_override', jsonb_build_object('action','billing_correction','reason','Monthly price is $1,965.00, not $1,950.00','before',v_before), 'info@romylabs.com');
end $$;
commit;
