// firmBranding.js — one live source of firm identity for EMAIL + DOCUMENT
// templates.
//
// Many templates are giant inline HTML strings built at call time, so they
// can't easily await a fetch. Instead this module exports a mutable FIRM
// object that is filled once at app start (and refreshed after Settings
// saves). Templates interpolate ${FIRM.name} / ${FIRM.logoUrl} etc. and always
// render the CURRENT tenant's branding.
//
// Every value comes from that tenant's own `settings` row (RLS-scoped), so a
// demo/prospect tenant renders its own firm — never Tax Case Review's.

import { supabase } from './supabase'
import { CENTURION_TENANT_ID, CENTURION_LOGO_DATA_URL, CENTURION_FAVICON_DATA_URL } from './centurionBrand'

const ROMYLABS_ADMIN_HOST = 'admin.romylabs.com'
const ROMYLABS_ADMIN_FAVICON = '/romylabs-favicon.svg?v=20260830-3'

function isRomyLabsAdminHost() {
  try {
    return typeof window !== 'undefined' && window.location.hostname.toLowerCase() === ROMYLABS_ADMIN_HOST
  } catch (_) {
    return false
  }
}

// Public booking owns its tab identity, independently of a logged-in office.
function isPublicBookingRoute() {
  return typeof window !== 'undefined' && /^\/book\/?$/.test(window.location.pathname)
}

function setBrowserTitle(title) {
  try {
    if (isPublicBookingRoute() && !isRomyLabsAdminHost()) return
    document.title = isRomyLabsAdminHost() ? 'RomyLabs Admin' : title
  } catch (_) {}
}

// Slug for per-tenant asset folders (blank IRS/state form templates carrying
// that firm's representative details). Derived from the firm name rather than a
// tenant id so it needs no schema change and stays readable on disk.
export function firmSlug(name) {
  return String(name || '').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// Branding starts neutral and is resolved from the authoritative tenant on
// every app/session load. A process-wide localStorage cache can retain another
// office's logo/contact data after tenant switching, so it is intentionally not
// used here.
export const FIRM = {
  name: '',
  slug: '',
  tenantId: '',
  logoUrl: '',
  pdfLogoUrl: '',
  address: '',
  phone: '',
  email: '',
  website: '',
  fax: '',
  loaded: false,
  labels: {},
  paymentProvider: 'stripe',
}

function resetFirmBranding() {
  FIRM.name = ''
  FIRM.slug = ''
  FIRM.tenantId = ''
  FIRM.logoUrl = ''
  FIRM.pdfLogoUrl = ''
  FIRM.address = ''
  FIRM.phone = ''
  FIRM.email = ''
  FIRM.website = ''
  FIRM.fax = ''
  FIRM.labels = {}
  FIRM.paymentProvider = 'stripe'
  FIRM.loaded = false
}

// Resolve a UI label — falls back to the default if the tenant hasn't overridden it
export function label(key, defaultVal) {
  return (FIRM.labels && FIRM.labels[key]) || defaultVal
}

export async function loadFirmBranding() {
  try {
    resetFirmBranding()
    // During admin impersonation, RLS on settings always returns TCR's row
    // (romy's JWT never changes). Read branding from sessionStorage instead —
    // it was populated by ImpersonateGate when the token was validated.
    try {
      const imp = sessionStorage.getItem('admin_impersonation')
      if (imp) {
        const { tenant_id, firm_name, logo_url } = JSON.parse(imp)
        if (tenant_id) FIRM.tenantId = tenant_id
        if (firm_name) FIRM.name = firm_name
        if (firm_name) FIRM.slug = firmSlug(firm_name)
        FIRM.logoUrl = logo_url || (tenant_id === CENTURION_TENANT_ID ? 'https://taxrescrm.app/centurion-logo.svg' : '')
        FIRM.pdfLogoUrl = tenant_id === CENTURION_TENANT_ID ? CENTURION_LOGO_DATA_URL : FIRM.logoUrl
        FIRM.loaded = true
        setBrowserTitle(`${FIRM.name} — IRS Resolution CRM`)
        setFavicon(FIRM.tenantId, FIRM.name)
        return FIRM
      }
    } catch (_) {}

    const { data: tenantId } = await supabase.rpc('current_tenant_id')
    if (!tenantId) return FIRM
    const { data: s } = await supabase
      .from('settings')
      .select('tenant_id,name,firmname,logourl,address,firmaddress,city,state,zip,phone,firmphone,email,firmemail,website,firm_fax_number,labels')
      .eq('tenant_id', tenantId)
      .maybeSingle()
    if (!s) return FIRM

    const name = s.name || s.firmname || ''
    // Prefer the structured address parts; fall back to the legacy one-liner.
    const cityLine = [s.city, s.state].filter(Boolean).join(', ')
    const built = [s.address, cityLine, s.zip].filter(Boolean).join(', ')
    const address = built || s.firmaddress || ''

    FIRM.name = name
    FIRM.slug = firmSlug(name)
    FIRM.tenantId = s.tenant_id || ''
    // The browser tab is part of the product's face — a prospect signed into
    // their demo should not see another firm's name above their own CRM. The
    // static index.html title remains the pre-login fallback. Admin Portal is
    // explicitly excluded from tenant browser branding.
    FIRM.logoUrl = s.logourl || (s.tenant_id === CENTURION_TENANT_ID ? 'https://taxrescrm.app/centurion-logo.svg' : '')
    FIRM.pdfLogoUrl = s.tenant_id === CENTURION_TENANT_ID ? CENTURION_LOGO_DATA_URL : FIRM.logoUrl
    setBrowserTitle(`${name} — IRS Resolution CRM`)
    setFavicon(s.tenant_id, name)
    FIRM.address = address
    FIRM.phone = s.phone || s.firmphone || ''
    FIRM.email = s.email || s.firmemail || ''
    FIRM.website = s.website || ''
    FIRM.fax = s.firm_fax_number || ''
    FIRM.labels = s.labels || {}
    FIRM.loaded = true
    // No global tenant-branding cache: current_tenant_id() is authoritative.
  } catch (_) { /* leave whatever we have; templates degrade gracefully */ }
  return FIRM
}

// Footer line used at the bottom of most transactional emails.
// For PUBLIC/anon pages (SignPage, intake + organizer wizards, client portal).
// Anonymous visitors can't read `settings` under RLS, so branding comes from
// the anon-safe booking_get_public_meta RPC instead. Call this on mount of any
// page a logged-out client can reach, or it will render the default firm.
export function clearFirmBrandingCache() {
  resetFirmBranding()
  try { localStorage.removeItem('tcr_firm_branding') } catch (_) {}
}

export async function loadFirmBrandingPublic(tenantHint) {
  try {
    // Public branding must have an explicit tenant. Never invoke the legacy
    // no-argument RPC path because it selects the first settings row and can
    // display another office's logo/name on a CloudCPA document.
    if (!tenantHint) {
      if (!FIRM.loaded) resetFirmBranding()
      return FIRM
    }
    const { data } = await supabase.rpc('booking_get_public_meta', { p_tenant: String(tenantHint) })
    if (data) {
      if (data.tenant_id) FIRM.tenantId = data.tenant_id
      if (data.firm_name) FIRM.name = data.firm_name
      FIRM.logoUrl = data.logo_url || (data.tenant_id === CENTURION_TENANT_ID ? 'https://taxrescrm.app/centurion-logo.svg' : '')
      FIRM.pdfLogoUrl = data.tenant_id === CENTURION_TENANT_ID ? CENTURION_LOGO_DATA_URL : FIRM.logoUrl
      if (data.email) FIRM.email = data.email
      if (data.phone) FIRM.phone = data.phone
      FIRM.loaded = true
      setFavicon(FIRM.tenantId, FIRM.name)
      setBrowserTitle(`${FIRM.name} — IRS Resolution CRM`)
    }
  } catch (_) { /* keep defaults */ }
  return FIRM
}

// Dynamically swap the browser favicon to match the current tenant.
// TCR keeps its own favicon; other tenants use their own logo URL as favicon
// (set when the logo is uploaded in Settings). Falls back to taxrescrm favicon.
// SECURITY/BRANDING BOUNDARY: tenant/demo branding must never overwrite the
// RomyLabs Admin browser identity on admin.romylabs.com.
function setFavicon(tenantId, name) {
  try {
    if (isPublicBookingRoute() && !isRomyLabsAdminHost()) return
    if (isRomyLabsAdminHost()) {
      document.querySelectorAll('link[rel*="icon"]').forEach(el => {
        el.setAttribute('type', 'image/svg+xml')
        el.setAttribute('href', ROMYLABS_ADMIN_FAVICON)
      })
      return
    }

    const BASE = '/'
    const TCR_TENANT = '61a89aef-0e7e-4ea2-b222-44ab2024655a'
    let href
    if (tenantId === TCR_TENANT) {
      href = BASE + 'favicon.png'       // TCR keeps its own branded favicon
    } else if (tenantId === CENTURION_TENANT_ID) {
      href = CENTURION_FAVICON_DATA_URL // Centurion is embedded so favicon cannot 404
    } else if (FIRM.logoUrl) {
      href = FIRM.logoUrl               // tenant's own uploaded logo as favicon
    } else {
      href = BASE + 'taxrescrm-favicon.png' // fallback for tenants without a logo
    }
    document.querySelectorAll('link[rel*="icon"]').forEach(el => {
      el.setAttribute('href', href)
    })
  } catch (_) {}
}

export function firmFooterLine() {
  return [FIRM.name, FIRM.address, FIRM.phone].filter(Boolean).join(' · ')
}
