-- STAGED ONLY. Shared TCR / TaxRes / Centurion Sales foundation.
-- Never apply before isolated synthetic sandbox and authenticated per-office verification.
-- All Sales access is explicit per employee+office; Manager alone confers none.
-- Existing client payment_transactions remain the amount source of truth.
-- Funding proof is an authorization gate, not a competing financial ledger.

CREATE TABLE IF NOT EXISTS app_private.shared_sales_access (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  employee_id text NOT NULL,
  deals_view boolean NOT NULL DEFAULT false,
  deals_edit boolean NOT NULL DEFAULT false,
  deals_approve boolean NOT NULL DEFAULT false,
  board_view boolean NOT NULL DEFAULT false,
  commissions_view boolean NOT NULL DEFAULT false,
  people_manage boolean NOT NULL DEFAULT false,
  import_drafts boolean NOT NULL DEFAULT false,
  allocate_payments boolean NOT NULL DEFAULT false,
  adjust_financials boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,employee_id)
);
REVOKE ALL ON app_private.shared_sales_access FROM PUBLIC,anon,authenticated;
ALTER TABLE app_private.shared_sales_access ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION app_private.shared_sales_office_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL
 AND (SELECT public.current_tenant_id()) IS NOT NULL
 AND (coalesce(public._is_platform_admin(),false) OR EXISTS (
   SELECT 1 FROM public.employees e
   WHERE e.tenant_id=(SELECT public.current_tenant_id())
   AND lower(btrim(e.email))=lower(btrim(coalesce((SELECT auth.jwt())->>'email','')))
   AND lower(coalesce(e.status,''))='active'
   AND lower(coalesce(e.access,'')) IN ('admin','super admin')
 ));
$$;
REVOKE ALL ON FUNCTION app_private.shared_sales_office_admin() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.shared_sales_office_admin() TO authenticated;

CREATE OR REPLACE FUNCTION app_private.shared_sales_can(p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT (SELECT auth.uid()) IS NOT NULL
 AND (SELECT public.current_tenant_id()) IS NOT NULL
 AND p_permission IN ('deals_view','deals_edit','deals_approve','board_view',
                      'commissions_view','people_manage','import_drafts',
                      'allocate_payments','adjust_financials')
 AND EXISTS (
   SELECT 1 FROM app_private.shared_sales_access a
   JOIN public.employees e ON e.id=a.employee_id AND e.tenant_id=a.tenant_id
   WHERE a.tenant_id=(SELECT public.current_tenant_id())
   AND lower(btrim(e.email))=lower(btrim(coalesce((SELECT auth.jwt())->>'email','')))
   AND lower(coalesce(e.status,''))='active'
   AND CASE p_permission
     WHEN 'deals_view' THEN a.deals_view
     WHEN 'deals_edit' THEN a.deals_edit
     WHEN 'deals_approve' THEN a.deals_approve
     WHEN 'board_view' THEN a.board_view
     WHEN 'commissions_view' THEN a.commissions_view
     WHEN 'people_manage' THEN a.people_manage
     WHEN 'import_drafts' THEN a.import_drafts
     WHEN 'allocate_payments' THEN a.allocate_payments
     WHEN 'adjust_financials' THEN a.adjust_financials
     ELSE false END
 );
$$;
REVOKE ALL ON FUNCTION app_private.shared_sales_can(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION app_private.shared_sales_can(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_can_access()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT app_private.shared_sales_can('deals_view');
$$;
REVOKE ALL ON FUNCTION public.shared_sales_can_access() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_can_access() TO authenticated;

CREATE OR REPLACE FUNCTION public.shared_sales_has_access(p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
 SELECT CASE WHEN p_permission='manage_access'
 THEN app_private.shared_sales_office_admin()
 ELSE app_private.shared_sales_can(p_permission) END;
$$;
REVOKE ALL ON FUNCTION public.shared_sales_has_access(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_sales_has_access(text) TO authenticated;

-- Intentionally no Nashville rates, office IDs, names, or allowlists.
CREATE TABLE IF NOT EXISTS public.shared_sales_rates (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id),
 opener_rate numeric NOT NULL DEFAULT 0 CHECK(opener_rate BETWEEN 0 AND 1),
 closer_rate numeric NOT NULL DEFAULT 0 CHECK(closer_rate BETWEEN 0 AND 1),
 approved boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.shared_sales_people (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL DEFAULT public.current_tenant_id() REFERENCES public.tenants(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 150),
 employee_id text,
 sales_role text NOT NULL DEFAULT 'Both' CHECK(sales_role IN ('Opener','Closer','Both','Lead source','Placeholder')),
 status text NOT NULL DEFAULT 'Active' CHECK(status IN ('Active','Inactive')),
 legacy_reference text,
 start_date date,
 last_day date,
 notes text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,name)
);
CREATE TABLE IF NOT EXISTS public.shared_sales_deals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL DEFAULT public.current_tenant_id() REFERENCES public.tenants(id),
 legacy_id text,
 client_id text,
 lead_id text,
 client_name text NOT NULL CHECK(length(btrim(client_name)) BETWEEN 1 AND 240),
 deal_name text,
 opener text,
 closer text,
 contract_total numeric NOT NULL DEFAULT 0 CHECK(contract_total BETWEEN 0 AND 1000000000),
 tbd_amount numeric NOT NULL DEFAULT 0 CHECK(tbd_amount BETWEEN 0 AND 1000000000),
 signed_on date,
 contract_signed_on date,
 reviewed boolean NOT NULL DEFAULT false,
 reviewed_by uuid,
 reviewed_at timestamptz,
 voided boolean NOT NULL DEFAULT false,
 source_label text,
 notes text,
 excel_tbd_paid_flag text NOT NULL DEFAULT 'Unverified'
  CHECK(excel_tbd_paid_flag IN ('Yes','No','Unverified')),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,legacy_id),
 UNIQUE(id,tenant_id)
);
CREATE TABLE IF NOT EXISTS public.shared_sales_installments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL DEFAULT public.current_tenant_id() REFERENCES public.tenants(id),
 deal_id uuid NOT NULL,
 installment_number integer NOT NULL CHECK(installment_number>0),
 due_on date NOT NULL,
 amount_due numeric NOT NULL CHECK(amount_due<>0 AND abs(amount_due)<=1000000000),
 excel_paid_flag text NOT NULL DEFAULT 'Unverified'
  CHECK(excel_paid_flag IN ('Yes','No','Unverified')),
 excel_chargeback numeric NOT NULL DEFAULT 0 CHECK(excel_chargeback>=0),
 notes text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(deal_id,tenant_id) REFERENCES public.shared_sales_deals(id,tenant_id) ON DELETE RESTRICT,
 UNIQUE(deal_id,installment_number),
 UNIQUE(id,tenant_id)
);
-- Only signed provider webhook or verified bank-feed code using service credentials
-- may write this proof. Staff/import API can never mark a payment funded.
CREATE TABLE IF NOT EXISTS app_private.shared_sales_funding_proofs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 payment_transaction_id uuid NOT NULL,
 provider_ref text NOT NULL,
 provider_event_ref text NOT NULL,
 funding_status text NOT NULL CHECK(funding_status IN ('funded','reversed')),
 funded_at timestamptz,
 verified_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant_id,payment_transaction_id),
 UNIQUE(tenant_id,provider_event_ref),
 FOREIGN KEY(payment_transaction_id) REFERENCES public.payment_transactions(id) ON DELETE RESTRICT
);
REVOKE ALL ON app_private.shared_sales_funding_proofs FROM PUBLIC,anon,authenticated;
ALTER TABLE app_private.shared_sales_funding_proofs ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.shared_sales_allocations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL DEFAULT public.current_tenant_id() REFERENCES public.tenants(id),
 installment_id uuid NOT NULL,
 payment_transaction_id uuid NOT NULL REFERENCES public.payment_transactions(id) ON DELETE RESTRICT,
 allocated_amount numeric NOT NULL CHECK(allocated_amount>0),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(installment_id,tenant_id) REFERENCES public.shared_sales_installments(id,tenant_id) ON DELETE RESTRICT,
 UNIQUE(installment_id,payment_transaction_id)
);
CREATE TABLE IF NOT EXISTS public.shared_sales_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant_id uuid NOT NULL,
 table_name text NOT NULL,
 record_id text NOT NULL,
 operation text NOT NULL CHECK(operation IN ('INSERT','UPDATE','DELETE')),
 actor_uid uuid,
 actor_email text,
 before_data jsonb,
 after_data jsonb,
 changed_at timestamptz NOT NULL DEFAULT now()
);

DO $$DECLARE tbl text;BEGIN
 FOREACH tbl IN ARRAY ARRAY['shared_sales_rates','shared_sales_people',
 'shared_sales_deals','shared_sales_installments','shared_sales_allocations','shared_sales_audit']
 LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tbl); END LOOP;
END$$;

CREATE POLICY shared_sales_rates_view ON public.shared_sales_rates FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('commissions_view'));
-- Rates are modified only through a separately authorized office-administrator RPC.
CREATE POLICY shared_sales_people_view ON public.shared_sales_people FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_view'));
CREATE POLICY shared_sales_people_insert ON public.shared_sales_people FOR INSERT TO authenticated
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('people_manage'));
CREATE POLICY shared_sales_people_update ON public.shared_sales_people FOR UPDATE TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('people_manage'))
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('people_manage'));
CREATE POLICY shared_sales_deals_view ON public.shared_sales_deals FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_view'));
CREATE POLICY shared_sales_deals_insert ON public.shared_sales_deals FOR INSERT TO authenticated
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'));
CREATE POLICY shared_sales_deals_update ON public.shared_sales_deals FOR UPDATE TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'))
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'));
CREATE POLICY shared_sales_installments_view ON public.shared_sales_installments FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_view'));
CREATE POLICY shared_sales_installments_insert ON public.shared_sales_installments FOR INSERT TO authenticated
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'));
CREATE POLICY shared_sales_installments_update ON public.shared_sales_installments FOR UPDATE TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'))
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'));
CREATE POLICY shared_sales_installments_delete ON public.shared_sales_installments FOR DELETE TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_edit'));
CREATE POLICY shared_sales_allocations_view ON public.shared_sales_allocations FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_view'));
CREATE POLICY shared_sales_allocations_insert ON public.shared_sales_allocations FOR INSERT TO authenticated
 WITH CHECK(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('allocate_payments'));
CREATE POLICY shared_sales_audit_view ON public.shared_sales_audit FOR SELECT TO authenticated
 USING(tenant_id=(SELECT public.current_tenant_id()) AND app_private.shared_sales_can('deals_view'));

GRANT SELECT ON public.shared_sales_rates,public.shared_sales_people,
 public.shared_sales_deals,public.shared_sales_installments,
 public.shared_sales_allocations,public.shared_sales_audit TO authenticated;
GRANT INSERT,UPDATE ON public.shared_sales_people,public.shared_sales_deals,
 public.shared_sales_installments TO authenticated;
GRANT DELETE ON public.shared_sales_installments TO authenticated;
GRANT INSERT ON public.shared_sales_allocations TO authenticated;
REVOKE INSERT,UPDATE,DELETE ON public.shared_sales_rates,public.shared_sales_audit FROM authenticated;

CREATE OR REPLACE FUNCTION app_private.shared_sales_deal_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_client_name text;v_lead_name text;v_scheduled numeric;
BEGIN
 IF NEW.tenant_id IS DISTINCT FROM (SELECT public.current_tenant_id()) OR
   NOT app_private.shared_sales_can('deals_edit')
 THEN RAISE EXCEPTION 'Sales editing denied for this office'; END IF;
 IF TG_OP='UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
 THEN RAISE EXCEPTION 'Cannot change office'; END IF;
 IF NEW.client_id IS NOT NULL THEN
   SELECT name INTO v_client_name FROM public.clients c
   WHERE c.id=NEW.client_id AND c.tenant_id=NEW.tenant_id AND c.deleted_at IS NULL;
   IF v_client_name IS NULL THEN RAISE EXCEPTION 'Client is not in this office'; END IF;
   NEW.client_name=v_client_name;
 END IF;
 IF NEW.lead_id IS NOT NULL THEN
   SELECT name INTO v_lead_name FROM public.leads l
   WHERE l.id=NEW.lead_id AND l.tenant_id=NEW.tenant_id;
   IF v_lead_name IS NULL THEN RAISE EXCEPTION 'Lead is not in this office'; END IF;
 END IF;
 IF TG_OP='INSERT' THEN
   NEW.created_by=auth.uid();
   IF NEW.reviewed THEN RAISE EXCEPTION 'Add and review installments before approval'; END IF;
 ELSE
   NEW.created_by=OLD.created_by;
   IF OLD.reviewed AND NEW.reviewed AND
    (NEW.client_id,NEW.lead_id,NEW.contract_total,NEW.tbd_amount,
     NEW.signed_on,NEW.opener,NEW.closer,NEW.voided) IS DISTINCT FROM
    (OLD.client_id,OLD.lead_id,OLD.contract_total,OLD.tbd_amount,
     OLD.signed_on,OLD.opener,OLD.closer,OLD.voided)
   THEN RAISE EXCEPTION 'Withdraw approval before material deal changes'; END IF;
   IF NEW.reviewed IS DISTINCT FROM OLD.reviewed AND
      NOT app_private.shared_sales_can('deals_approve')
   THEN RAISE EXCEPTION 'Financial approval permission required'; END IF;
 END IF;
 IF NEW.reviewed THEN
   IF NEW.voided OR NEW.client_id IS NULL OR NEW.signed_on IS NULL OR NEW.contract_total<=0
   THEN RAISE EXCEPTION 'Client, actual signing date and positive contract required'; END IF;
   SELECT coalesce(sum(i.amount_due),0) INTO v_scheduled
   FROM public.shared_sales_installments i
   WHERE i.deal_id=NEW.id AND i.tenant_id=NEW.tenant_id;
   IF abs(v_scheduled+NEW.tbd_amount-NEW.contract_total)>0.005
   THEN RAISE EXCEPTION 'Approved installments plus TBD must reconcile to contract'; END IF;
   IF TG_OP='INSERT' OR NOT OLD.reviewed THEN
     NEW.reviewed_by=auth.uid(); NEW.reviewed_at=now();
   END IF;
 ELSE
   NEW.reviewed_by=null;NEW.reviewed_at=null;
 END IF;
 NEW.updated_at=now();
 RETURN NEW;
END$$;
CREATE TRIGGER shared_sales_deal_guard BEFORE INSERT OR UPDATE ON public.shared_sales_deals
 FOR EACH ROW EXECUTE FUNCTION app_private.shared_sales_deal_guard();

CREATE OR REPLACE FUNCTION app_private.shared_sales_installment_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE d record;v_inst uuid;v_tenant uuid;
BEGIN
 v_inst=CASE WHEN TG_OP='DELETE' THEN OLD.deal_id ELSE NEW.deal_id END;
 v_tenant=CASE WHEN TG_OP='DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
 IF v_tenant IS DISTINCT FROM (SELECT public.current_tenant_id()) OR
   NOT app_private.shared_sales_can('deals_edit')
 THEN RAISE EXCEPTION 'Installment change denied'; END IF;
 SELECT reviewed,voided INTO d FROM public.shared_sales_deals
 WHERE id=v_inst AND tenant_id=v_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Deal does not belong to office'; END IF;
 IF d.reviewed THEN RAISE EXCEPTION 'Withdraw approval before changing installments'; END IF;
 IF d.voided THEN RAISE EXCEPTION 'Cancelled deals cannot be rescheduled'; END IF;
 IF TG_OP='DELETE' THEN
   IF EXISTS (SELECT 1 FROM public.shared_sales_allocations WHERE installment_id=OLD.id)
   THEN RAISE EXCEPTION 'Cannot delete installment with allocated payments'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND
   (NEW.tenant_id,NEW.deal_id) IS DISTINCT FROM (OLD.tenant_id,OLD.deal_id)
 THEN RAISE EXCEPTION 'Installments cannot move between deals/offices'; END IF;
 NEW.updated_at=now();
 RETURN NEW;
END$$;
CREATE TRIGGER shared_sales_installment_guard BEFORE INSERT OR UPDATE OR DELETE
 ON public.shared_sales_installments FOR EACH ROW
 EXECUTE FUNCTION app_private.shared_sales_installment_guard();

CREATE OR REPLACE FUNCTION app_private.shared_sales_allocation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_inst record;v_pay record;v_proof record;v_inst_used numeric;v_pay_used numeric;
BEGIN
 IF NEW.tenant_id IS DISTINCT FROM (SELECT public.current_tenant_id()) OR
   NOT app_private.shared_sales_can('allocate_payments')
 THEN RAISE EXCEPTION 'Payment allocation denied'; END IF;
 SELECT i.amount_due,d.client_id,d.reviewed,d.voided INTO v_inst
 FROM public.shared_sales_installments i JOIN public.shared_sales_deals d
 ON d.id=i.deal_id AND d.tenant_id=i.tenant_id
 WHERE i.id=NEW.installment_id AND i.tenant_id=NEW.tenant_id FOR UPDATE OF i;
 IF NOT FOUND OR NOT v_inst.reviewed OR v_inst.voided OR v_inst.amount_due<=0
 THEN RAISE EXCEPTION 'Approved, active, positive installment required'; END IF;
 SELECT p.client_id,p.amount,p.status INTO v_pay
 FROM public.payment_transactions p
 WHERE p.id=NEW.payment_transaction_id AND p.tenant_id=NEW.tenant_id FOR UPDATE;
 IF NOT FOUND OR v_pay.client_id IS DISTINCT FROM v_inst.client_id OR
   v_pay.amount<=0 OR v_pay.status NOT IN ('Cleared','Posted')
 THEN RAISE EXCEPTION 'Matched cleared client transaction required'; END IF;
 SELECT funding_status,funded_at INTO v_proof
 FROM app_private.shared_sales_funding_proofs
 WHERE tenant_id=NEW.tenant_id AND payment_transaction_id=NEW.payment_transaction_id;
 IF NOT FOUND OR v_proof.funding_status<>'funded' OR v_proof.funded_at IS NULL
 THEN RAISE EXCEPTION 'Signed provider funding evidence required'; END IF;
 SELECT coalesce(sum(a.allocated_amount),0) INTO v_inst_used
 FROM public.shared_sales_allocations a WHERE a.installment_id=NEW.installment_id;
 SELECT coalesce(sum(a.allocated_amount),0) INTO v_pay_used
 FROM public.shared_sales_allocations a WHERE a.payment_transaction_id=NEW.payment_transaction_id;
 IF v_inst_used+NEW.allocated_amount>v_inst.amount_due+0.005 OR
    v_pay_used+NEW.allocated_amount>v_pay.amount+0.005
 THEN RAISE EXCEPTION 'Payment allocation exceeds verified balance'; END IF;
 NEW.created_by=auth.uid();
 RETURN NEW;
END$$;
CREATE TRIGGER shared_sales_allocation_guard BEFORE INSERT ON public.shared_sales_allocations
 FOR EACH ROW EXECUTE FUNCTION app_private.shared_sales_allocation_guard();

CREATE OR REPLACE FUNCTION app_private.shared_sales_audit_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,app_private,pg_temp AS $$
DECLARE v_tenant uuid;v_id text;
BEGIN
 v_tenant=CASE WHEN TG_OP='DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
 v_id=CASE WHEN TG_OP='DELETE' THEN OLD.id::text ELSE NEW.id::text END;
 INSERT INTO public.shared_sales_audit
 (tenant_id,table_name,record_id,operation,actor_uid,actor_email,before_data,after_data)
 VALUES (v_tenant,TG_TABLE_NAME,v_id,TG_OP,auth.uid(),
 lower(btrim(coalesce((SELECT auth.jwt())->>'email',''))),
 CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD) END,
 CASE WHEN TG_OP='DELETE' THEN NULL ELSE to_jsonb(NEW) END);
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END$$;
DO $$DECLARE tbl text;BEGIN
 FOREACH tbl IN ARRAY ARRAY['shared_sales_deals','shared_sales_installments',
 'shared_sales_allocations','shared_sales_people']
 LOOP
 EXECUTE format('CREATE TRIGGER shared_sales_audit_write AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION app_private.shared_sales_audit_write()',tbl);
 END LOOP;
END$$;
