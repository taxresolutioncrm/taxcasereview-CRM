CREATE OR REPLACE FUNCTION public.shared_document_capture_uploader()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor_name text; actor_count integer; object_path text;
BEGIN
IF TG_OP='UPDATE' THEN
 IF auth.uid() IS NOT NULL THEN NEW.uploaded_by:=OLD.uploaded_by; END IF;
 RETURN NEW;
END IF;
IF auth.uid() IS NULL THEN RETURN NEW; END IF;
NEW.uploaded_by:=NULL;
IF NEW.tenant_id IS NULL OR NEW.tenant_id IS DISTINCT FROM public.current_tenant_id() THEN RETURN NEW; END IF;
IF coalesce(NEW.source,'') ~* '(import|migration|canopy|seed)' THEN RETURN NEW; END IF;
object_path:=coalesce(nullif(NEW.storage_path,''),substring(NEW.file_url from '/documents/([^?]+)'));
IF object_path IS NULL OR split_part(object_path,'/',1)<>NEW.tenant_id::text THEN RETURN NEW; END IF;
IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='documents' AND o.name=object_path AND coalesce(o.owner_id,o.owner::text)=auth.uid()::text) THEN RETURN NEW; END IF;
SELECT count(*),min(e.name) INTO actor_count,actor_name FROM public.employees e WHERE e.tenant_id=NEW.tenant_id AND lower(e.email)=lower(auth.email()) AND lower(e.status)='active';
IF actor_count=1 THEN NEW.uploaded_by:=actor_name; END IF;
RETURN NEW;
END $function$
;
REVOKE ALL ON FUNCTION public.shared_document_capture_uploader() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS zz_shared_document_capture_uploader ON public.documents;
CREATE TRIGGER zz_shared_document_capture_uploader BEFORE INSERT OR UPDATE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.shared_document_capture_uploader();
CREATE INDEX IF NOT EXISTS documents_tenant_created_id_order_idx ON public.documents(tenant_id,created_at DESC NULLS LAST,id ASC);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='documents' AND policyname='documents_select_perm') THEN ALTER POLICY documents_select_perm ON public.documents USING (tenant_id=(SELECT public.current_tenant_id()) AND (SELECT public.current_employee_permission('perm_documents'))>=1); END IF; END $$;
