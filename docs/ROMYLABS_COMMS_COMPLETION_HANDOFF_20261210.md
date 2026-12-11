# RomyLabs Communications Completion — Handoff (2026-12-10)

Branch: `sandbox/romylabs-comms-completion-20261210` (base `9681fd7`, the confirmed production commit).
Scope: RomyLabs Admin Portal only (tenant `a0000000-0000-0000-0000-000000000001`). Release version 3.2.201.

Status words used below are strict: **source-ready** = written and tested here; **UNTESTED-LIVE** = needs the live Supabase/SignalWire environment to prove. Nothing in this document has been deployed or live-verified.

## 1. What changed

| Area | Files |
|---|---|
| Missed-call acknowledgment | `supabase/migrations/romylabs_missed_call_acks.sql`, `romylabs-phone-state` (`recent_calls`, `ack_missed_calls`), `AdminCommsNotifications.jsx`, Phone deep link in `AdminPortal.jsx` |
| Recording lifecycle | `call-recorded` (RomyLabs delegates, JSON relay callback), new `romylabs-call-process` (+`policy.ts`), `romylabs-phone-state` (`direct_outbound_record`, restore actions, delete) , `romylabs-ivr-route` (spoken notice) |
| AI processing | `romylabs-call-process` (Groq `whisper-large-v3` verbose_json, `llama-3.3-70b-versatile` JSON mode; both env-overridable) |
| Call detail UI | `src/components/admin/RomyLabsCallDetails.jsx`, mounted in the Recordings tab; new `romylabs-phone-state` actions `call_list`, `call_detail`, `process_retry`, `associate_call`, `prospect_search`, `action_item_to_prospect` |
| Multi-recipient SMS | `romylabs-sms` (`send_batch`, `retry_batch`, `batch_status`, `batches`, `contacts`, `opt_outs`, `reconcile`), new `romylabs-sms-status`, `receive-sms` (RomyLabs STOP/START only), `RomyLabsBulkSms.jsx`, SMS tab in `AdminPortal.jsx` |
| Database | `romylabs_comms_completion_20261210.sql`, `romylabs_missed_call_acks.sql` (both additive, idempotent) |
| Release | `package.json`, `package-lock.json`, `src/releaseInfo.js` → 3.2.201 |
| Tests | `tests/romylabs-comms-completion.test.mjs` (25 checks), updated `tests/romylabs-admin-comms-notifications.test.mjs` |

Unchanged by design (byte-identical to `9681fd7`, asserted by the test): `send-sms`, `call-ai-summary`, `start-outbound-call`, `receive-call`. The single-message RomyLabs send now goes through `romylabs-sms send_batch` (one recipient) so opt-outs and tracking apply; `send-sms` itself is not touched, which also sidesteps the deployed-v48-vs-GitHub drift.

## 2. Root causes found (traced in source)

1. **2-second recording kept forever:** `call-recorded` returned early whenever a `call_sid` already had a row, so the first (short) callback permanently won. Now a longer recording replaces a shorter one; shorter/duplicate callbacks are ignored (`policy.shouldStoreRecording`, tested).
2. **Provider URL stored instead of private file:** any download/upload error silently fell back to the external URL with no record of the failure. Now `stored_privately=false` + `last_error` are saved, status is `retry_scheduled`, and the sweep re-hosts it.
3. **Direct outbound recordings never reached the CRM:** `direct_outbound_record` started `calling.record` with no callback URL, so nothing ever called `call-recorded`. Now it registers a `status_url` carrying an HMAC bound to tenant+call+outbound id; `call-recorded` accepts the JSON Relay payload. If the provider rejects the field the recording still starts and the sweep recovers media from provider history (response flag `callback_registered:false`).
4. **Wrong media URL:** `.mp3` was appended to every URL; Relay `/download` URLs break. Fixed.
5. **AI pipeline reported success on failure:** `call-ai-summary` returned HTTP 200 on audio failure, stored empty transcripts/summaries as success, and the unique-insert then blocked retries. RomyLabs now uses `romylabs-call-process` with persistent state, compare-and-set claiming, bounded retries (4 attempts, 2/10/30 min), and an empty transcript is a `failed` state. Other tenants still use `call-ai-summary` unchanged.
6. **Refresh reconnected ended calls:** `restore_inbound/outbound` trusted DB status only. They now ask SignalWire (call status / in-progress conference); if the provider says the call is over the stale row is closed and `row:null` is returned so the browser clears its saved session. If SignalWire cannot be reached the old behavior (DB status) is kept.
7. **Missed badge never cleared:** counted all missed calls in 24h; now per-user server acknowledgment.
8. **Phone deep link ignored on the SMS tab:** only `tab=sms` was handled.
9. **No recording disclosure existed anywhere:** inbound now speaks a notice before joining the recorded conference; outbound plays a TTS notice and recording is **not started** if the notice command is rejected.

## 3. Deployment order (do not deploy the missed-call fix alone)

1. **Before anything:** diff each deployed function against this branch. Known drift exists. Functions in this release: `call-recorded`, `romylabs-phone-state`, `romylabs-sms`, `receive-sms`, `romylabs-ivr-route`, plus new `romylabs-call-process`, `romylabs-sms-status`. If a deployed version contains logic not in GitHub (e.g. the `bridged_at` writer, see V3), reconcile it into source first.
2. **Migrations** (both, in this order): `romylabs_missed_call_acks.sql`, `romylabs_comms_completion_20261210.sql`. Run validation V1, V2, V4 first, V10 after.
3. **Secrets:** `GROQ_API_KEY` (exists), **`SW_SIGNING_SECRET` must be set** (the SMS status webhook fails closed with 503 without it; also confirm it matches the SignalWire signing key so `call-recorded` signature checks pass), optional `RECORDING_CALLBACK_SECRET` (falls back to the service key), optional `GROQ_STT_MODEL`, `GROQ_ANALYSIS_MODEL`.
4. **Edge Functions, one at a time by name only** (never a blanket deploy; `config.toml` has `verify_jwt=false` entries for the two new functions): `romylabs-call-process`, `romylabs-sms-status`, `call-recorded`, `romylabs-phone-state`, `romylabs-sms`, `receive-sms`, `romylabs-ivr-route`.
5. **Cron** (recovery sweep every 3 minutes; uses the platform's existing cron token like `hub-proxy`):
```sql
select cron.schedule('romylabs-call-process-sweep','*/3 * * * *',$job$
  select net.http_post(
    url := 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/romylabs-call-process',
    headers := jsonb_build_object('Content-Type','application/json','x-internal-cron-token',
      (select decrypted_secret from vault.decrypted_secrets where name='tcr_internal_cron_token' limit 1)),
    body := '{"action":"sweep"}'::jsonb);
$job$);
```
6. **Frontend:** merge to `main`; Cloudflare builds. The build runs the repository's prebuild guards (all pass locally except 3 that need packages unavailable in this sandbox and one that already fails on the base commit here: see §6).
7. No SignalWire dashboard change is needed. Message status callbacks are supplied per message; recording callbacks are supplied per call/command.

## 4. Validation queries (read-only)

```sql
-- V1 columns added to call_recordings
select column_name from information_schema.columns where table_schema='public' and table_name='call_recordings'
 and column_name in ('provider_recording_sid','storage_path','stored_privately','last_error','direction','updated_at');
-- V2 incoming_calls shape and status vocabulary (acks assume id can be cast to text; code assumes statuses ringing/answered/completed/missed/menu)
select column_name,data_type from information_schema.columns where table_schema='public' and table_name='incoming_calls' order by 1;
select status,count(*) from incoming_calls where tenant_id='a0000000-0000-0000-0000-000000000001' group by 1;
-- V3 who writes bridged_at? (no source writes it)
select proname from pg_proc where prosrc ilike '%bridged_at%';
select id,callsid,status,bridged_at,created_at from incoming_calls where tenant_id='a0000000-0000-0000-0000-000000000001' order by created_at desc limit 10;
-- V4 uniqueness on call_recordings (expected: one row per call_sid)
select indexdef from pg_indexes where schemaname='public' and tablename='call_recordings';
-- V5 current RomyLabs recordings
select id,call_sid,duration_seconds,left(recording_url,48) url,stored_privately,last_error,created_at from call_recordings where tenant_id='a0000000-0000-0000-0000-000000000001' order by created_at desc;
-- V6 duplicate inbound messages (index in migration is created only when this returns no rows)
select tenant_id,signalwire_sms_id,count(*) from sms_messages where signalwire_sms_id is not null group by 1,2 having count(*)>1;
-- V7 storage privacy
select id,public from storage.buckets where id='voicemails';
-- V8 processing state after tests
select status,count(*),max(attempts) from romylabs_call_processing group by 1;
-- V9 acknowledgments
select user_id,count(*) from romylabs_missed_call_acks group by 1;
-- V10 RLS on every new table
select relname,relrowsecurity from pg_class where relname in ('romylabs_call_processing','romylabs_sms_batches','romylabs_sms_batch_recipients','romylabs_sms_opt_outs','romylabs_missed_call_acks');
-- V11 cron
select jobname,schedule,active from cron.job where jobname like 'romylabs%';
-- V12 SMS batch outcomes
select b.created_at,r.status,count(*) from romylabs_sms_batches b join romylabs_sms_batch_recipients r on r.batch_id=b.id group by 1,2 order by 1 desc;
```

## 5. Live test script (everything here is UNTESTED-LIVE)

1. **Inbound answered call, 60+ s, both parties speak.** Expect: spoken notice; one `call_recordings` row with full duration, `stored_privately=true`; processing goes `recording_available → transcribing → analyzing → completed`; Recordings tab shows player, transcript with timestamps, summary, action items, email draft. Repeat once in Spanish.
2. **Outbound direct call, 60+ s.** Expect the callee hears the notice; response of `direct_outbound_record` has `notice_played:true`; check `callback_registered`. If `false`, confirm the sweep recovers the recording within ~3 minutes; if the provider history lookup cannot match the Relay call id, report it (that is the one path that may need a provider-side adjustment). If the notice is not audible to the callee, **stop and report** (recording consent depends on it).
3. **Hang up, hard refresh:** no reconnect. **Refresh mid-call:** call restores.
4. **Short call (<5 s):** status `failed` with "too short"; no transcript fabricated.
5. **Missed calls:** click the badge; count drops; refresh, sign out/in, second browser: stays cleared; new miss increments; email/SMS counts unchanged.
6. **Multi-recipient SMS** (after SignalWire campaign assignment is fixed): 3 recipients incl. a duplicate and an invalid number; confirm per-recipient statuses, separate threads, retry only for failed ones, STOP reply blocks later sends, START re-enables. Until the campaign issue is resolved sends will show `Failed` with the provider message, which is the correct accurate result.
7. **Sync with SignalWire** button: reports provider inbound count, already present, recovered.

## 6. Known limits and honest notes

- **Speaker diarization is not available** from the configured transcription service (Groq Whisper). Timestamps are real segment times; no speaker labels are invented and the UI says so.
- **`status_url` on `calling.record`** is documented for SWML; its acceptance on the REST calling endpoint is unconfirmed. The code falls back safely (recording still starts; sweep recovers) but this is the first thing to verify live (test 2).
- **TTS notice on the direct outbound leg** is sent with `calling.play`; whether the remote party hears it depends on the leg topology and must be confirmed live. Recording is withheld if the provider rejects the command, but a provider that accepts it silently cannot be detected from here.
- **Customer/lead records** for RomyLabs are the `prospects` table (`contact_phone`); there is no other RomyLabs customer table in source. Ambiguous numbers are never auto-assigned; manual association is available.
- **Action-item "tasks"** are logged to the associated prospect's activity timeline (`prospect_activities`); no separate RomyLabs tasks table exists in source.
- **"Open in email composer"** uses the system mail app (`mailto:`) because the embedded webmail has no compose deep link. Drafts are never auto-sent.
- **`bridged_at`:** no source writes it, so the "inbound completed with missing `bridged_at`" observation cannot be explained from GitHub; run V3 and compare with deployed functions.
- **Retention:** recordings, transcripts, summaries and drafts are deleted together by the existing Delete action. No automatic retention window was invented; set one only if you choose a policy.
- **Build:** `vite build` succeeds with zero warnings in an isolated copy using a stub for `xlsx` (its tarball host is blocked in this sandbox). `check-staging-security-harness` also fails on base commit `9681fd7` in this sandbox; `check-payments-date-excel` and `check-client-router-compatibility` need packages not installable here. Cloudflare is the first full build.
- **Existing production data** is not modified by the migrations. The existing 2-second recording will show as a failed/too-short item; the sweep re-checks short recordings against provider history and replaces them only with a longer one.

## 7. Rollback

Frontend: revert the merge on `main`. Functions: redeploy previous versions by name. Database: new tables/columns are additive and unused by old code; no rollback needed. The cron job can be removed with `select cron.unschedule('romylabs-call-process-sweep');`.
