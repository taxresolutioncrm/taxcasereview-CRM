// Tenant-isolated Help content loader.
// Help text is NOT part of the app bundle. It is read from public.training_help_content,
// where row-level security returns only the signed-in user's own office (tenant_id = current_tenant_id()).
// A user from another office therefore cannot receive this office's text, whatever the UI does.
import { supabase } from '../supabase'

let cache = null // { tenantKey, content }
let inflight = null

export function resetTenantHelpCache() { cache = null; inflight = null }
export function getCachedTenantHelp() { return cache?.content || null }

export async function loadTenantHelp() {
  if (cache) return cache.content
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const { data, error } = await supabase.from('training_help_content').select('tenant_id, content').limit(2)
      if (error || !Array.isArray(data) || data.length !== 1) return null // none, or ambiguous: show nothing
      const row = data[0]
      const content = { ...(row.content || {}), HELP_TENANT: row.tenant_id }
      cache = { content }
      return content
    } catch { return null }
    finally { inflight = null }
  })()
  return inflight
}

export async function getManualUrl(content) {
  if (!content?.HELP_TENANT || !content?.HELP_MANUAL_FILE) return null
  const { data, error } = await supabase.storage.from('training-manuals')
    .createSignedUrl(`${content.HELP_TENANT}/${content.HELP_MANUAL_FILE}`, 300)
  return error ? null : data?.signedUrl || null
}
