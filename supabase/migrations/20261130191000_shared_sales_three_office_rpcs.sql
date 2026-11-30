-- Staged companion to 20261130190000. No Nashville IDs, values or ACLs.
-- No production application before synthetic multi-office sandbox certification.

CREATE OR REPLACE FUNCTION public.shared_sales_access_roster()
RETURNS TABLE(employee_id text,employee_name text,employee_email text,
 deals_view boolean,deals_edit boolean,deals_approve boolean,board_view boolean,
 commissions_view boolean,people_manage boolean,import_drafts boolean,
 allocate_payments boolean,adjust_financials boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF NOT app_private.shared_sales_office_admin() THEN RAISE EXCEPTION 'Office administrator required'; END IF;
 RETURN QUERY SELECT e.id,e.name,e.email,coalesce(a.deals_view,false),
 coalesce(a.deals_edit,false),coalesce(a.deals_approve,false),
 coalesce(a.board_view,false),coalesce(a.commissions_view,false),
 coalesce(a.people_manage,false),coalesce(a.import_drafts,false),
 coalesce(a.allocate_payments,false),coalesce(a.adjust_financials,false)
 FROM public.employees e LEFT JOIN app_private.shared_sales_access a
   ON a.tenant_id=e.tenant_id AND a.employee_id=e.id
 WHERE e.tenant_id=(SELECT public.current_tenant_id()) AND lower(e.status)='active'
 ORDER BY e.name,e.id;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_access_roster() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_access_roster() TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_set_access(p_employee_id text,p_rights jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();
BEGIN
 IF NOT app_private.shared_sales_office_admin() THEN RAISE EXCEPTION 'Office administrator required'; END IF;
 IF p_employee_id IS NULL OR jsonb_typeof(p_rights)<>'object' OR
 EXISTS(SELECT 1 FROM jsonb_object_keys(p_rights) x
 WHERE x NOT IN ('deals_view','deals_edit','deals_approve','board_view',
                 'commissions_view','people_manage','import_drafts',
                 'allocate_payments','adjust_financials'))
 THEN RAISE EXCEPTION 'Invalid Sales permission payload'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.employees e WHERE e.id=p_employee_id
 AND e.tenant_id=v_tenant AND lower(e.status)='active')
 THEN RAISE EXCEPTION 'Employee is not active in this office'; END IF;
 INSERT INTO app_private.shared_sales_access
 (tenant_id,employee_id,deals_view,deals_edit,deals_approve,board_view,
 commissions_view,people_manage,import_drafts,allocate_payments,adjust_financials)
 VALUES (v_tenant,p_employee_id,
 coalesce((p_rights->>'deals_view')::boolean,false),
 coalesce((p_rights->>'deals_edit')::boolean,false),
 coalesce((p_rights->>'deals_approve')::boolean,false),
 coalesce((p_rights->>'board_view')::boolean,false),
 coalesce((p_rights->>'commissions_view')::boolean,false),
 coalesce((p_rights->>'people_manage')::boolean,false),
 coalesce((p_rights->>'import_drafts')::boolean,false),
 coalesce((p_rights->>'allocate_payments')::boolean,false),
 coalesce((p_rights->>'adjust_financials')::boolean,false))
 ON CONFLICT (tenant_id,employee_id) DO UPDATE SET
 deals_view=excluded.deals_view,deals_edit=excluded.deals_edit,
 deals_approve=excluded.deals_approve,board_view=excluded.board_view,
 commissions_view=excluded.commissions_view,people_manage=excluded.people_manage,
 import_drafts=excluded.import_drafts,allocate_payments=excluded.allocate_payments,
 adjust_financials=excluded.adjust_financials,updated_at=now();
 INSERT INTO public.shared_sales_audit
 (tenant_id,table_name,record_id,operation,actor_uid,actor_email,after_data)
 VALUES(v_tenant,'shared_sales_access',p_employee_id,'UPDATE',auth.uid(),
 lower(btrim(coalesce((SELECT auth.jwt())->>'email',''))),p_rights);
 RETURN true;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_set_access(text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_set_access(text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_set_rates(
 p_opener_rate numeric,p_closer_rate numeric,p_approved boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();
BEGIN
 IF NOT app_private.shared_sales_office_admin() THEN RAISE EXCEPTION 'Office administrator required'; END IF;
 IF p_opener_rate IS NULL OR p_closer_rate IS NULL
 OR p_opener_rate NOT BETWEEN 0 AND 1 OR p_closer_rate NOT BETWEEN 0 AND 1
 THEN RAISE EXCEPTION 'Rates must be between 0 and 1'; END IF;
 INSERT INTO public.shared_sales_rates(tenant_id,opener_rate,closer_rate,approved)
 VALUES(v_tenant,p_opener_rate,p_closer_rate,coalesce(p_approved,false))
 ON CONFLICT(tenant_id) DO UPDATE SET
 opener_rate=excluded.opener_rate,closer_rate=excluded.closer_rate,
 approved=excluded.approved,updated_at=now();
 INSERT INTO public.shared_sales_audit
 (tenant_id,table_name,record_id,operation,actor_uid,actor_email,after_data)
 VALUES(v_tenant,'shared_sales_rates',v_tenant::text,'UPDATE',auth.uid(),
 lower(btrim(coalesce((SELECT auth.jwt())->>'email',''))),
 jsonb_build_object('opener_rate',p_opener_rate,'closer_rate',p_closer_rate,'approved',p_approved));
 RETURN true;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_set_rates(numeric,numeric,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_set_rates(numeric,numeric,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_client_search(p_query text)
RETURNS TABLE(client_id text,client_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF NOT app_private.shared_sales_can('deals_view') THEN RAISE EXCEPTION 'Sales access denied'; END IF;
 IF length(btrim(coalesce(p_query,'')))<2 OR length(p_query)>100 THEN RETURN; END IF;
 RETURN QUERY SELECT c.id,c.name FROM public.clients c
 WHERE c.tenant_id=public.current_tenant_id() AND c.deleted_at IS NULL
 AND (c.name ILIKE '%'||btrim(p_query)||'%')
 ORDER BY c.name,c.id LIMIT 30;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_client_search(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_client_search(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_import_drafts(p_deals jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();d jsonb;i jsonb;
 v_id uuid;v_legacy text;v_name text;v_new integer:=0;v_existing integer:=0;
 v_installments integer:=0;v_sequence integer;v_due date;v_amount numeric;
BEGIN
 IF NOT app_private.shared_sales_can('import_drafts') THEN RAISE EXCEPTION 'Sales import denied'; END IF;
 IF jsonb_typeof(p_deals)<>'array' OR jsonb_array_length(p_deals) NOT BETWEEN 1 AND 200
 THEN RAISE EXCEPTION 'Import 1-200 deal drafts at a time'; END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_deals)
 LOOP
   v_legacy=btrim(coalesce(d->>'legacy_id',''));
   v_name=btrim(coalesce(d->>'client_name',''));
   IF length(v_legacy) NOT BETWEEN 1 AND 100 OR length(v_name) NOT BETWEEN 1 AND 240
   OR v_legacy !~ '^[A-Za-z0-9._:/ -]+$'
   THEN RAISE EXCEPTION 'Import requires a stable, nonempty external deal ID and client name'; END IF;
   IF EXISTS(SELECT 1 FROM public.shared_sales_deals
    WHERE tenant_id=v_tenant AND legacy_id=v_legacy) THEN
      v_existing=v_existing+1;CONTINUE;
   END IF;
   IF coalesce(jsonb_typeof(d->'installments'),'array')<>'array' OR
     jsonb_array_length(coalesce(d->'installments','[]'::jsonb))>36
   THEN RAISE EXCEPTION 'Invalid installment array for %',v_legacy; END IF;
   IF coalesce((d->>'contract_total')::numeric,0)<0 OR
      coalesce((d->>'tbd_amount')::numeric,0)<0
   THEN RAISE EXCEPTION 'Negative contract/TBD is not permitted for %',v_legacy; END IF;
   INSERT INTO public.shared_sales_deals
   (tenant_id,legacy_id,client_name,opener,closer,contract_total,tbd_amount,
    signed_on,notes,source_label,reviewed,created_by)
   VALUES(v_tenant,v_legacy,v_name,
     left(coalesce(d->>'opener',''),150),left(coalesce(d->>'closer',''),150),
     coalesce((d->>'contract_total')::numeric,0),
     coalesce((d->>'tbd_amount')::numeric,0),nullif(d->>'signed_on','')::date,
     left(coalesce(d->>'notes',''),3000),
     'historical_workbook',false,auth.uid())
   RETURNING id INTO v_id;
   v_new=v_new+1;v_sequence=0;
   FOR i IN SELECT value FROM jsonb_array_elements(coalesce(d->'installments','[]'::jsonb))
   LOOP
     v_due=(i->>'due_on')::date;v_amount=(i->>'amount')::numeric;
     IF v_due IS NULL OR v_amount IS NULL OR v_amount=0 THEN
       RAISE EXCEPTION 'Missing date/amount for %',v_legacy;
     END IF;
     v_sequence=v_sequence+1;
     INSERT INTO public.shared_sales_installments
       (tenant_id,deal_id,installment_number,due_on,amount_due,excel_paid_flag)
     VALUES(v_tenant,v_id,v_sequence,v_due,v_amount,
       CASE WHEN (i->>'excel_paid_flag') IN ('Yes','No')
       THEN i->>'excel_paid_flag' ELSE 'Unverified' END);
     v_installments=v_installments+1;
   END LOOP;
 END LOOP;
 RETURN jsonb_build_object('new_deals',v_new,'already_present',v_existing,
 'installments',v_installments,'review_required',true);
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_import_drafts(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_import_drafts(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_available_payments(p_client_id text)
RETURNS TABLE(transaction_id uuid,funded_on date,amount numeric,remaining numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF NOT app_private.shared_sales_can('allocate_payments') THEN RAISE EXCEPTION 'Sales allocation denied'; END IF;
 RETURN QUERY SELECT p.id,pr.funded_at::date,p.amount,
  p.amount-coalesce((SELECT sum(a.allocated_amount) FROM public.shared_sales_allocations a
  WHERE a.payment_transaction_id=p.id AND a.tenant_id=p.tenant_id),0)
 FROM public.payment_transactions p
 JOIN app_private.shared_sales_funding_proofs pr ON pr.payment_transaction_id=p.id
  AND pr.tenant_id=p.tenant_id AND pr.funding_status='funded' AND pr.funded_at IS NOT NULL
 WHERE p.tenant_id=public.current_tenant_id() AND p.client_id=p_client_id
 AND p.status IN ('Cleared','Posted') AND p.amount>0
 ORDER BY pr.funded_at DESC LIMIT 100;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_available_payments(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_available_payments(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_reconciliation()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();v jsonb;
BEGIN
 IF NOT (app_private.shared_sales_can('deals_view') OR app_private.shared_sales_can('board_view'))
 THEN RAISE EXCEPTION 'Sales access denied'; END IF;
 SELECT jsonb_build_object(
 'deals_pending',(SELECT count(*) FROM public.shared_sales_deals WHERE tenant_id=v_tenant AND NOT reviewed AND NOT voided),
 'deals_approved',(SELECT count(*) FROM public.shared_sales_deals WHERE tenant_id=v_tenant AND reviewed AND NOT voided),
 'deals_voided',(SELECT count(*) FROM public.shared_sales_deals WHERE tenant_id=v_tenant AND voided),
 'unlinked_confirmed_payments',(SELECT count(*) FROM app_private.shared_sales_funding_proofs pr
 JOIN public.payment_transactions p ON p.id=pr.payment_transaction_id AND p.tenant_id=pr.tenant_id
 WHERE pr.tenant_id=v_tenant AND pr.funding_status='funded' AND pr.funded_at IS NOT NULL
 AND p.status IN ('Cleared','Posted') AND p.amount>0 AND NOT EXISTS
 (SELECT 1 FROM public.shared_sales_allocations a WHERE a.payment_transaction_id=p.id)),
 'unresolved_reversals',(SELECT count(*) FROM app_private.shared_sales_funding_proofs pr
 WHERE pr.tenant_id=v_tenant AND pr.funding_status='reversed')
 ) INTO v;
 RETURN v;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_reconciliation() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_reconciliation() TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_scoreboard(p_day date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();v jsonb;
BEGIN
 IF NOT app_private.shared_sales_can('board_view') THEN RAISE EXCEPTION 'Sales Board access denied'; END IF;
 WITH booked AS (
 SELECT signed_on as dt,sum(contract_total) AS amount,count(*) AS deals
 FROM public.shared_sales_deals
 WHERE tenant_id=v_tenant AND reviewed AND NOT voided AND signed_on IS NOT NULL
 GROUP BY signed_on
 ),banked AS (
 SELECT pr.funded_at::date AS dt,sum(a.allocated_amount) AS amount,
 count(DISTINCT a.payment_transaction_id) AS tx
 FROM public.shared_sales_allocations a
 JOIN public.shared_sales_installments i ON i.id=a.installment_id AND i.tenant_id=a.tenant_id
 JOIN public.shared_sales_deals d ON d.id=i.deal_id AND d.tenant_id=i.tenant_id
 JOIN public.payment_transactions p ON p.id=a.payment_transaction_id AND p.tenant_id=a.tenant_id
 JOIN app_private.shared_sales_funding_proofs pr ON pr.payment_transaction_id=p.id
 AND pr.tenant_id=a.tenant_id AND pr.funding_status='funded' AND pr.funded_at IS NOT NULL
 WHERE a.tenant_id=v_tenant AND d.reviewed AND NOT d.voided AND p.status IN ('Cleared','Posted')
 GROUP BY pr.funded_at::date
 )
 SELECT jsonb_build_object(
 'source','verified_sales_payment_ledger','banked_date_source','merchant_funded_date',
 'as_of',p_day,
 'booked_today',coalesce((SELECT amount FROM booked WHERE dt=p_day),0),
 'booked_month',coalesce((SELECT sum(amount) FROM booked WHERE dt>=date_trunc('month',p_day)::date AND dt<(date_trunc('month',p_day)+interval '1 month')::date),0),
 'banked_today',coalesce((SELECT amount FROM banked WHERE dt=p_day),0),
 'banked_month',coalesce((SELECT sum(amount) FROM banked WHERE dt>=date_trunc('month',p_day)::date AND dt<(date_trunc('month',p_day)+interval '1 month')::date),0),
 'booked_count_today',coalesce((SELECT deals FROM booked WHERE dt=p_day),0),
 'banked_count_today',coalesce((SELECT tx FROM banked WHERE dt=p_day),0),
 'reviewed_deals',(SELECT count(*) FROM public.shared_sales_deals WHERE tenant_id=v_tenant AND reviewed AND NOT voided),
 'last_refreshed_at',now()
 ) INTO v;
 RETURN v;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_scoreboard(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_scoreboard(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_leaderboard(p_day date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();v jsonb;
BEGIN
 IF NOT app_private.shared_sales_can('board_view') THEN RAISE EXCEPTION 'Sales Board access denied'; END IF;
 WITH contacts AS (
 SELECT d.id,d.opener,d.closer,d.contract_total,
 CASE WHEN d.signed_on>=date_trunc('month',p_day)::date
 AND d.signed_on<(date_trunc('month',p_day)+interval '1 month')::date
 AND d.reviewed AND NOT d.voided THEN d.contract_total ELSE 0 END AS booked,
 coalesce((SELECT sum(a.allocated_amount) FROM public.shared_sales_allocations a
 JOIN public.shared_sales_installments i ON i.id=a.installment_id AND i.tenant_id=a.tenant_id
 JOIN app_private.shared_sales_funding_proofs pr ON pr.payment_transaction_id=a.payment_transaction_id
 AND pr.tenant_id=a.tenant_id AND pr.funding_status='funded'
 WHERE i.deal_id=d.id AND pr.funded_at::date>=date_trunc('month',p_day)::date
 AND pr.funded_at::date<(date_trunc('month',p_day)+interval '1 month')::date),0) AS banked
 FROM public.shared_sales_deals d WHERE d.tenant_id=v_tenant AND d.reviewed AND NOT d.voided
 ), reps AS (
 SELECT 'opener' AS kind,btrim(opener) AS name,booked,banked
 FROM contacts WHERE btrim(coalesce(opener,''))<>'' UNION ALL
 SELECT 'closer',btrim(closer),booked,banked
 FROM contacts WHERE btrim(coalesce(closer,''))<>''
 ), totals AS (
 SELECT kind,name,sum(booked) AS booked,sum(banked) AS banked FROM reps GROUP BY kind,name
 )
 SELECT jsonb_build_object(
 'openers',coalesce((SELECT jsonb_agg(jsonb_build_object('name',name,'booked',booked,'banked',banked) ORDER BY booked DESC)
 FROM totals WHERE kind='opener'),'[]'::jsonb),
 'closers',coalesce((SELECT jsonb_agg(jsonb_build_object('name',name,'booked',booked,'banked',banked) ORDER BY booked DESC)
 FROM totals WHERE kind='closer'),'[]'::jsonb)
 ) INTO v;
 RETURN v;
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_leaderboard(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_leaderboard(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_booked_new_contracts(p_day date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();
BEGIN
 IF NOT app_private.shared_sales_can('board_view') THEN RAISE EXCEPTION 'Sales Board access denied'; END IF;
 RETURN jsonb_build_object('as_of',p_day,
 'approved_booked_today',(SELECT coalesce(sum(contract_total),0) FROM public.shared_sales_deals
 WHERE tenant_id=v_tenant AND reviewed AND NOT voided AND signed_on=p_day),
 'approved_contract_count_today',(SELECT count(*) FROM public.shared_sales_deals
 WHERE tenant_id=v_tenant AND reviewed AND NOT voided AND signed_on=p_day));
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_booked_new_contracts(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_booked_new_contracts(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_commission_preview(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid:=public.current_tenant_id();
 v_opener_rate numeric:=0;v_closer_rate numeric:=0;v_rates_approved boolean:=false;
 v_openers jsonb;v_closers jsonb;
BEGIN
 IF NOT app_private.shared_sales_can('commissions_view') THEN
 RAISE EXCEPTION 'Commission Preview access denied';END IF;
 SELECT opener_rate,closer_rate,approved INTO v_opener_rate,v_closer_rate,v_rates_approved
 FROM public.shared_sales_rates WHERE tenant_id=v_tenant;
 WITH funded AS (
 SELECT d.opener,d.closer,pr.funded_at::date AS dt,a.allocated_amount AS amount
 FROM public.shared_sales_allocations a
 JOIN public.shared_sales_installments i ON i.id=a.installment_id AND i.tenant_id=a.tenant_id
 JOIN public.shared_sales_deals d ON d.id=i.deal_id AND d.tenant_id=i.tenant_id
 JOIN public.payment_transactions p ON p.id=a.payment_transaction_id AND p.tenant_id=a.tenant_id
 JOIN app_private.shared_sales_funding_proofs pr ON pr.payment_transaction_id=p.id AND pr.tenant_id=p.tenant_id
 WHERE a.tenant_id=v_tenant AND d.reviewed AND NOT d.voided AND p.status IN ('Cleared','Posted')
 AND pr.funding_status='funded' AND pr.funded_at IS NOT NULL
 AND pr.funded_at::date>=date_trunc('month',p_month)::date
 AND pr.funded_at::date<(date_trunc('month',p_month)+interval '1 month')::date
 )
 SELECT
 coalesce((SELECT jsonb_agg(jsonb_build_object('person',opener,'week_start',week_start,
 'banked',banked,'commission',banked*coalesce(v_opener_rate,0))
 ORDER BY week_start,opener) FROM (
 SELECT opener,dt-extract(dow from dt)::int AS week_start,sum(amount) AS banked
 FROM funded WHERE btrim(coalesce(opener,''))<>'' GROUP BY opener,week_start
 ) x),'[]'::jsonb),
 coalesce((SELECT jsonb_agg(jsonb_build_object('person',closer,'payout_date',dt+1,
 'banked',banked,'commission',banked*coalesce(v_closer_rate,0))
 ORDER BY dt,closer) FROM (
 SELECT closer,dt,sum(amount) AS banked
 FROM funded WHERE btrim(coalesce(closer,''))<>'' GROUP BY closer,dt
 ) y),'[]'::jsonb)
 INTO v_openers,v_closers;
 RETURN jsonb_build_object(
 'status',CASE WHEN coalesce(v_rates_approved,false) THEN 'PREVIEW_APPROVED_RATES' ELSE 'DRAFT_RATES' END,
 'payable',false,'opener_weekly',v_openers,'closer_next_day',v_closers,
 'opener_rate',coalesce(v_opener_rate,0),'closer_rate',coalesce(v_closer_rate,0),
 'disclaimer','Estimated only; no payroll, transfer, commission approval or payout action');
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_commission_preview(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_commission_preview(date) TO authenticated;


CREATE OR REPLACE FUNCTION public.shared_sales_my_access()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
 RETURN jsonb_build_object(
 'office_admin',app_private.shared_sales_office_admin(),
 'deals_view',app_private.shared_sales_can('deals_view'),
 'deals_edit',app_private.shared_sales_can('deals_edit'),
 'deals_approve',app_private.shared_sales_can('deals_approve'),
 'board_view',app_private.shared_sales_can('board_view'),
 'commissions_view',app_private.shared_sales_can('commissions_view'),
 'people_manage',app_private.shared_sales_can('people_manage'),
 'import_drafts',app_private.shared_sales_can('import_drafts'),
 'allocate_payments',app_private.shared_sales_can('allocate_payments'),
 'adjust_financials',app_private.shared_sales_can('adjust_financials'));
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_my_access() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_my_access() TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_get_rates()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v record;
BEGIN
 IF NOT (app_private.shared_sales_office_admin() OR app_private.shared_sales_can('commissions_view'))
 THEN RAISE EXCEPTION 'Commission rates access denied'; END IF;
 SELECT opener_rate,closer_rate,approved INTO v
 FROM public.shared_sales_rates WHERE tenant_id=public.current_tenant_id();
 RETURN jsonb_build_object('opener_rate',coalesce(v.opener_rate,0),
 'closer_rate',coalesce(v.closer_rate,0),'approved',coalesce(v.approved,false));
END$$;
REVOKE ALL ON FUNCTION public.shared_sales_get_rates() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_get_rates() TO authenticated;
