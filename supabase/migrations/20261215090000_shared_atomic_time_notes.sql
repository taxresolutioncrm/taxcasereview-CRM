-- Shared Round 8: atomic time and private note; existing generated amount and RLS remain intact.
CREATE OR REPLACE FUNCTION public.shared_save_time_with_note(p_entry jsonb,p_request_id uuid,p_copy boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog,public,pg_temp AS $fn$
DECLARE
 t uuid := public.current_tenant_id();
 actor public.employees%ROWTYPE; c public.clients%ROWTYPE;
 task_row public.tasks%ROWTYPE; existing public.billing_time_entries%ROWTYPE;
 h numeric(6,2); r numeric(10,2); d date; descr text; activity text;
 entry_id text := p_request_id::text; task_key text; task_label text;
 note_body text; billed_value boolean; copied boolean;
BEGIN
 IF auth.uid() IS NULL OR t IS NULL OR coalesce(public.current_employee_permission('perm_billing'),0)<2 OR coalesce(public.current_employee_permission('perm_clients'),0)<1 THEN
   RAISE EXCEPTION 'Billing edit and client access required' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL OR p_copy IS NULL OR jsonb_typeof(p_entry) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Choose a save option'; END IF;
 SELECT * INTO STRICT actor FROM public.employees WHERE tenant_id=t AND status='Active' AND lower(email)=lower(auth.email());
 IF p_copy AND coalesce(public.current_employee_permission('perm_clients'),0)<2 THEN RAISE EXCEPTION 'Client note edit permission required' USING ERRCODE='42501'; END IF;
 SELECT * INTO c FROM public.clients WHERE tenant_id=t AND id=p_entry->>'client_id' AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Select an existing accessible client account' USING ERRCODE='42501'; END IF;
 h:=(p_entry->>'hours')::numeric; r:=(p_entry->>'rate')::numeric; d:=(p_entry->>'date')::date;
 descr:=nullif(btrim(p_entry->>'description'),''); activity:=nullif(btrim(p_entry->>'activity_type'),'');
 billed_value:=coalesce((p_entry->>'billed')::boolean,false);
 IF h IS NULL OR h<=0 OR h::text='NaN' OR r IS NULL OR r<0 OR r::text='NaN' OR d IS NULL OR NOT isfinite(d) OR activity IS NULL THEN RAISE EXCEPTION 'Invalid time entry'; END IF;
 IF p_copy AND descr IS NULL THEN RAISE EXCEPTION 'Enter a description to copy to Case Notes'; END IF;
 task_key:=nullif(p_entry->>'task_id','');
 IF task_key IS NOT NULL THEN
   SELECT * INTO task_row FROM public.tasks WHERE tenant_id=t AND id=task_key AND client_id=c.id AND deleted_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION 'Select a task belonging to this client' USING ERRCODE='42501'; END IF;
   task_label:=task_row.title;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':'||entry_id,0));
 SELECT * INTO existing FROM public.billing_time_entries WHERE tenant_id=t AND id=entry_id;
 IF FOUND THEN
   IF existing.recorded_by_employee_id IS DISTINCT FROM actor.id OR existing.performed_by_employee_id IS DISTINCT FROM actor.id OR existing.client_id IS DISTINCT FROM c.id OR existing.hours IS DISTINCT FROM h OR existing.rate IS DISTINCT FROM r OR existing.date IS DISTINCT FROM d OR existing.activity_type IS DISTINCT FROM activity OR existing.description IS DISTINCT FROM descr OR existing.task_id IS DISTINCT FROM task_key THEN RAISE EXCEPTION 'Save request already used for a different entry' USING ERRCODE='42501'; END IF;
   SELECT EXISTS(SELECT 1 FROM public.client_notes WHERE tenant_id=t AND client_id=c.id AND id=p_request_id) INTO copied;
   IF copied IS DISTINCT FROM p_copy THEN RAISE EXCEPTION 'Save request already completed with a different note option'; END IF;
   RETURN jsonb_build_object('id',entry_id,'copied',copied);
 END IF;
 INSERT INTO public.billing_time_entries(id,tenant_id,client_id,client_name,task_id,task_title,activity_type,date,hours,rate,description,employee_name,recorded_by_employee_id,performed_by_employee_id,billed)
 VALUES(entry_id,t,c.id,c.name,task_key,task_label,activity,d,h,r,descr,actor.name,actor.id,actor.id,billed_value);
 IF p_copy THEN
   note_body:=descr||E'\n\nWork date: '||d::text||' · Activity: '||activity||' · Work performed by: '||actor.name;
   INSERT INTO public.client_notes(id,tenant_id,client_id,clientname,text,author,type,note_type,visible_to_client)
   VALUES(p_request_id,t,c.id,c.name,note_body,actor.name,'Note','Note',false);
 END IF;
 RETURN jsonb_build_object('id',entry_id,'copied',p_copy);
END $fn$;
REVOKE ALL ON FUNCTION public.shared_save_time_with_note(jsonb,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.shared_save_time_with_note(jsonb,uuid,boolean) TO authenticated;
