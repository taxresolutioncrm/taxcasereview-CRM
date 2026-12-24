-- Uses the existing pg_cron + vault cron token. Apply only after the function is deployed.
select cron.unschedule(jobid) from cron.job where jobname = 'romylabs-stripe-reconcile';
select cron.schedule('romylabs-stripe-reconcile', '7 * * * *', $cron$
  select net.http_post(
    url := 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/romylabs-stripe-sync',
    headers := jsonb_build_object('Content-Type','application/json','x-internal-cron-token',
      (select decrypted_secret from vault.decrypted_secrets where name='tcr_internal_cron_token' limit 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$cron$);
