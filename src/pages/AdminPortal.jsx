import { placeBuildingCRMsAfterHealth } from '../lib/adminProductOrdering'
import AdminBookingAlerts from '../components/AdminBookingAlerts'
import AdminOculivoDemoRequests from '../components/AdminOculivoDemoRequests'
import AdminCommsNotifications from '../components/admin/AdminCommsNotifications'
// AdminPortal — TaxRes CRM founder/admin shell.
// Only renders for romy@taxrescrm.net. Full platform control:
// impersonation, per-office deep dive, billing, provisioning,
// demo management, system health, audit log, support, email.

import React, { useState, useEffect, Suspense, lazy, useCallback } from 'react'
import AdminPortalReleaseControl from '../components/AdminPortalReleaseControl'
import { ScreenShareProvider, useScreenShare } from '../context/ScreenShareContext'
import { Routes, Route, NavLink, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { FIRM, loadFirmBranding, loadFirmBrandingPublic } from '../lib/firmBranding'
import { useApp } from '../context/AppContext'
import AIAssistant from '../components/AIAssistant'
import { CallProvider, useCall } from '../context/CallContext'
import ActiveCallBar from '../components/calling/ActiveCallBar'
import RomyLabsCallDetails from '../components/admin/RomyLabsCallDetails'
import RomyLabsBulkSms from '../components/admin/RomyLabsBulkSms'
const AdminChatPage = lazy(() => import('./AdminChat'))
const RomyLabsBilling = lazy(() => import('../components/admin/RomyLabsBilling'))
const TrafficCoverage = lazy(() => import('../components/admin/TrafficCoverage'))
const CredentialVault = lazy(() => import('../components/admin/CredentialVault'))
const UniversalOfficeESign = lazy(() => import('../components/admin/UniversalOfficeESign'))

const ESignaturesHub = lazy(() => import('./ESignaturesHub'))
const NewOffice    = lazy(() => import('./NewOffice'))
const OfficeDepartmentsSettings = lazy(() => import('../components/settings/OfficeDepartmentsSettings'))
const Support      = lazy(() => import('./Support'))
const CalendarPage = lazy(() => import('./Calendar'))
const TrainingPage = lazy(() => import('./MeetTrainingHub'))

// ── Constants ────────────────────────────────────────────────────────────────
const TCR_TENANT            = '61a89aef-0e7e-4ea2-b222-44ab2024655a'
const NASH_TENANT           = '489ace07-1a6b-4864-833a-4f8420568b40'
const DEMO_DIRECTORY_TENANT = '518808b4-10dd-47fd-900e-6c3fc1ff2e7e'
const DEMO_RUNTIME_TENANT   = 'a0000000-0000-0000-0000-000000000001'
const DEMO_TENANT           = DEMO_RUNTIME_TENANT
const STATUS_COLOR = { active:'#10b981', trial:'#f59e0b', past_due:'#f97316', cancelled:'#ef4444', suspended:'#ef4444' }
const TIER_COLOR   = { starter:'#6366f1', growth:'#0ea5e9', pro:'#10b981' }

// ── ErrorBoundary — catches crashes in individual routes without killing the portal ──
class AdminRouteErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null } }
  static getDerivedStateFromError(error) { return { hasError: true, error } }
  componentDidCatch(error, info) { console.error('[AdminPortal] Route crashed:', error, info) }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 40, textAlign: 'center' }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>⚠️</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>This page encountered an error</div>
          <div style={{ fontSize: 13, color: '#64748b', marginBottom: 20 }}>{this.state.error?.message || 'Unknown error'}</div>
          <button onClick={() => this.setState({ hasError: false, error: null })}
            style={{ background: '#6366f1', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 20px', cursor: 'pointer', fontSize: 13 }}>
            Try Again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}


function fmtBytes(n) {
  if (!n) return '0 B'
  if (n < 1048576)    return (n/1024).toFixed(0) + ' KB'
  if (n < 1073741824) return (n/1048576).toFixed(1) + ' MB'
  return (n/1073741824).toFixed(2) + ' GB'
}
function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—' }
function fmtAgo(d) {
  if (!d) return 'Never'
  const s = (Date.now()-new Date(d).getTime())/1000
  if (s < 60) return 'Just now'
  if (s < 3600) return Math.floor(s/60)+'m ago'
  if (s < 86400) return Math.floor(s/3600)+'h ago'
  if (s < 604800) return Math.floor(s/86400)+'d ago'
  return fmtDate(d)
}

// ── Shared UI primitives ─────────────────────────────────────────────────────
const S = {
  card: { background:'rgba(255,255,255,.03)', border:'1px solid rgba(99,102,241,.2)', borderRadius:14, overflow:'hidden' },
  th:   { padding:'10px 16px', fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.05em', textAlign:'left', borderBottom:'1px solid rgba(99,102,241,.12)' },
  td:   { padding:'11px 16px', borderBottom:'1px solid rgba(99,102,241,.07)', fontSize:13 },
  badge:(color,bg)=>({ fontSize:10, fontWeight:700, padding:'2px 9px', borderRadius:20, textTransform:'capitalize', background:bg||color+'22', color }),
  btn:  (variant='primary')=>({
    padding:'8px 18px', borderRadius:8, border:'none', cursor:'pointer', fontWeight:700, fontSize:13,
    ...(variant==='primary'   ? { background:'linear-gradient(135deg,#6366f1,#8b5cf6)', color:'#fff' }
      : variant==='danger'    ? { background:'rgba(239,68,68,.12)', color:'#ef4444', border:'1px solid rgba(239,68,68,.3)' }
      : variant==='ghost'     ? { background:'rgba(99,102,241,.1)', color:'#a5b4fc', border:'1px solid rgba(99,102,241,.25)' }
      :                         { background:'rgba(255,255,255,.06)', color:'#94a3b8', border:'1px solid rgba(255,255,255,.1)' })
  }),
}

function Toast({ msg, type='ok' }) {
  if (!msg) return null
  return (
    <div style={{ position:'fixed', bottom:24, right:24, zIndex:9999, padding:'12px 20px', borderRadius:10,
      background: type==='error' ? '#7f1d1d' : '#14532d', color:'#fff', fontWeight:600, fontSize:13,
      boxShadow:'0 8px 32px rgba(0,0,0,.4)' }}>{msg}</div>
  )
}

function Spinner() {
  return <div style={{ padding:48, textAlign:'center', color:'#475569', fontSize:13 }}>Loading…</div>
}

// Legacy product registry key maps to the canonical Health Insurance CRM family.
const crmFamilyKey = key => key === 'nashville' ? 'taxres_crm' : key === 'health_insurance_crm' ? 'health_insurance' : (key || 'taxres_crm')

const EXTERNAL_OFFICE_PRODUCTS = {
  arcvena:       { label:'Arcvena',       color:'#00c2ff', appUrl:'https://app.arcvena.com/' },
  camvella:      { label:'Camvella',      color:'#55B96A', appUrl:'https://app.camvella.com/' },
  bocasync:      { label:'BocaSync',      color:'#22c7d3', appUrl:'https://app.bocasync.com/' },
  groundivo:     { label:'GroundIVO',     color:'#16a34a', appUrl:'https://app.groundivo.com/' },
  oculivo:       { label:'Oculivo',       color:'#7C3AED', appUrl:'https://app.oculivo.com/' },
  restore_relay: { label:'Restore Relay', color:'#C2410C', appUrl:'https://restorerelay.com/login' },
  pool_crm:      { label:'PoolVerge', color:'#0891B2', appUrl:'https://app.poolverge.com/' },
  nashville:     { label:'Nashville Tax Solutions', color:'#6366f1', appUrl:'https://nashville.taxrescrm.app' },
}

let platformOfficeRowsCache = null
let platformOfficeRowsCacheAt = 0
let platformOfficeRowsInflight = null
const PLATFORM_OFFICE_CACHE_MS = 60000
const PLATFORM_BATCH_BUDGET_MS = 8000
const platformMetricsRequests = new Map()
function requestPlatformMetricsBatch(products) {
  const key = [...new Set(products)].sort().join(',')
  if (platformMetricsRequests.has(key)) return platformMetricsRequests.get(key)
  const request = Promise.resolve(supabase.functions.invoke('hub-proxy', {body:{action:'metrics_batch',products:[...new Set(products)]}}))
    .finally(() => platformMetricsRequests.delete(key))
  platformMetricsRequests.set(key, request)
  return request
}

function fetchPlatformOfficeDirectory() {
  return Promise.all([
    supabase.rpc('admin_tenant_overview'),
    supabase.rpc('admin_romylabs_office_registry'),
    supabase.rpc('admin_romylabs_billing_totals'),
    supabase.from('romylabs_products')
      .select('product_id,name,accent_color,app_url,lifecycle,active,sort_order')
      .eq('active', true),
  ])
}

async function loadPlatformOfficeRowsFresh({ directoryOnly = false, directoryPromise = null } = {}) {
  const [
    { data: taxresRows, error: taxresError },
    { data: registryData, error: registryError },
    { data: billingData, error: billingError },
    { data: productRows, error: productError },
  ] = await (directoryPromise || fetchPlatformOfficeDirectory())
  if (taxresError) throw taxresError
  if (billingError) throw billingError
  if (productError) throw productError

  const rows = (taxresRows || []).filter(r => String(r.id) !== NASH_TENANT).map(r => ({
    ...r,
    product: r.product || 'taxres_crm',
    brand_color: r.brand_color || '#2563EB',
    is_demo:
      String(r.tenant_code || '').toUpperCase() === 'DEMO' ||
      /\bdemo\b/i.test(String(r.firm_name || '')),
  }))
  const billingByOffice = new Map(
    (Array.isArray(billingData) ? billingData : []).map(b => [
      `${b.product_key}:${b.external_tenant_id}`,
      {
        total_collected:Number(b.collected_cents || 0) / 100,
        transaction_count:Number(b.payment_count || 0),
        effective_monthly:Number(b.monthly_amount_cents || 0) / 100,
        billing_seats:b.seat_count == null ? null : Number(b.seat_count),
        per_seat_rate:b.per_seat_amount_cents == null ? null : Number(b.per_seat_amount_cents) / 100,
      },
    ])
  )
  const warnings = []
  const externalMetrics = { active_staff:0, active_clients:0, active_leads:0, storage_bytes:0 }
  const seen = new Set(rows.map(r => `taxres_crm:${r.id}`))
  const externalProductConfigs = Object.fromEntries(
    (productRows || [])
      .filter(p => p.product_id !== 'taxres_crm' && p.product_id !== 'romylabs' && String(p.lifecycle || '').toLowerCase() !== 'internal')
      .map(p => [p.product_id, {
        label:p.name || p.product_id,
        color:p.accent_color || '#6366f1',
        appUrl:p.app_url || EXTERNAL_OFFICE_PRODUCTS[p.product_id]?.appUrl || null,
        sortOrder:Number.isFinite(Number(p.sort_order)) ? Number(p.sort_order) : 999,
      }])
  )

  // Overlay each known TaxRes tenant with the same authenticated platform-metrics
  // feed used by the CRM drilldown. admin_tenant_overview remains the directory/
  // billing source, while platform-metrics owns usage counts and tenant storage.
  const taxResTenantFeeds = [
    { key:'tax_case_review', name:'Tax Case Review' },
    { key:'demo', name:'Tax Res CRM Demo' },
  ]
  // Nashville runs in its own Supabase project and is not an entry in
  // romylabs_products. Its authenticated hub feed must still be included.
  // Treat the existing registry as display metadata, never read Nashville tables.
  externalProductConfigs.nashville ||= EXTERNAL_OFFICE_PRODUCTS.nashville
  const productKeys = Object.keys(externalProductConfigs).filter(key => key === 'nashville' || ['live','available'].includes(String((productRows || []).find(p => p.product_id === key)?.lifecycle || '').toLowerCase()))

  // One authenticated hub call fetches all products concurrently server-side.
  // If the batch path is unavailable for any reason, fall back to the existing
  // per-product parallel calls so reporting behavior never depends on batching.
  const requestedProducts = ['taxres_crm', ...taxResTenantFeeds.map(feed => feed.key), ...productKeys]
  const metricsTimeout = (promise, label, ms = 4000) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' timed out after ' + ms + 'ms')), ms)),
  ])

  let tenantFeedResults = []
  let results = []
  if (!directoryOnly) {
  let batchData = null
  let batchError = null
  let batchTimedOut = false
  try {
    const response = await metricsTimeout(
      requestPlatformMetricsBatch(requestedProducts),
      'hub metrics batch', PLATFORM_BATCH_BUDGET_MS,
    )
    batchData = response.data
    batchError = response.error
  } catch (error) {
    batchError = error
    batchTimedOut = /timed out/i.test(String(error?.message || error))
  }

  if (!batchError && batchData?.ok && batchData?.results) {
    tenantFeedResults = taxResTenantFeeds.map(feed => {
      const item = batchData.results[feed.key] || {}
      return { ...feed, data:item.data, error:item.error ? new Error(item.error) : null }
    })
    results = productKeys.map(productKey => {
      const item = batchData.results[productKey] || {}
      return { productKey, data:item.data, error:item.error ? new Error(item.error) : null }
    })
  } else if (batchTimedOut) {
    tenantFeedResults = taxResTenantFeeds.map(feed => ({ ...feed, data:null, error:batchError }))
    results = productKeys.map(productKey => ({ productKey, data:null, error:batchError }))
  } else {
    const tenantFeedPromise = Promise.all(taxResTenantFeeds.map(async feed => {
      try {
        const response = await metricsTimeout(
          supabase.functions.invoke('hub-proxy', { body:{ product:feed.key } }),
          feed.name + ' metrics',
        )
        return { ...feed, ...response }
      } catch (error) {
        return { ...feed, data:null, error }
      }
    }))
    const productFeedPromise = Promise.all(productKeys.map(async productKey => {
      try {
        const response = await metricsTimeout(
          supabase.functions.invoke('hub-proxy', { body:{ product:productKey } }),
          productKey + ' metrics',
        )
        return { productKey, ...response }
      } catch (error) {
        return { productKey, data:null, error }
      }
    }))
    ;[tenantFeedResults, results] = await Promise.all([tenantFeedPromise, productFeedPromise])
  }

  // Batch HTTP 200 may wrap per-office timeouts. Retry only failed products
  // from the existing hub, once per user request, with no background polling.
  if (!batchError && batchData?.ok && batchData?.results) {
    const failedKeys = [
      ...tenantFeedResults.filter(feed => feed.error || !feed.data?.ok).map(feed => feed.key),
      ...results.filter(item => item.error || !Array.isArray(item.data?.offices))
        .filter(item => String((productRows || []).find(p => p.product_id === item.productKey)?.lifecycle || '').toLowerCase() !== 'building')
        .map(item => item.productKey),
    ]
    const retried = await Promise.all(failedKeys.map(async key => {
      try {
        const response = await metricsTimeout(
          supabase.functions.invoke('hub-proxy', { body:{ product:key } }),
          key + ' individual retry',
          4000,
        )
        return { key, ...response }
      } catch (error) { return { key, data:null, error } }
    }))
    const byKey = new Map(retried.map(item => [item.key, item]))
    tenantFeedResults = tenantFeedResults.map(feed => byKey.has(feed.key) ? { ...feed, ...byKey.get(feed.key) } : feed)
    results = results.map(item => byKey.has(item.productKey) ? { ...item, ...byKey.get(item.productKey) } : item)
  }

  } else {
    warnings.push('Live CRM metrics are being refreshed; directory and billing data only.')
  }

  // The platform metrics cache exposes when an external CRM last supplied
  // trustworthy source data. A stale stored zero must never look like a fresh
  // measurement merely because the Admin Portal loaded today.
  const {data:metricsCacheRows,error:metricsCacheError}=directoryOnly ? {data:[],error:null} : await supabase
    .from('romylabs_metrics_cache').select('product_key,updated_at')
  const metricSyncByProduct=new Map((metricsCacheRows||[]).map(row=>[String(row.product_key),row.updated_at]))
  const isMetricCacheStale=key=>{
    const stamp=metricSyncByProduct.get(String(key))
    const time=stamp?new Date(stamp).getTime():NaN
    return Number.isFinite(time) && (Date.now()-time)>48*60*60*1000
  }
  if(metricsCacheError)warnings.push('Metrics sync timestamps unavailable')
  for(const [productKey,stamp] of metricSyncByProduct){
    if(isMetricCacheStale(productKey))
      warnings.push(`${productKey} cached usage was last synchronized ${new Date(stamp).toLocaleDateString()}; verify current values`)
  }

  for (const result of tenantFeedResults) {
    if (result.error || result.data?.ok === false) {
      warnings.push(`${result.name} usage feed unavailable`)
      continue
    }
    const metrics = result.data?.metrics || {}
    const idx = rows.findIndex(r => String(r.firm_name || '').trim().toLowerCase() === result.name.toLowerCase())
    if (idx < 0) continue
    const centralStaff = Number(rows[idx].employee_count ?? 0)
    const liveStaffRaw = metrics.active_staff ?? metrics.active_users
    const liveStaff = liveStaffRaw == null ? null : Number(liveStaffRaw)
    const resolvedStaff = result.key === 'nashville'
      ? (Number.isFinite(liveStaff) ? liveStaff : centralStaff)
      : centralStaff
    rows[idx] = {
      ...rows[idx],
      client_count:Number(metrics.total_clients ?? metrics.active_clients ?? rows[idx].client_count ?? 0),
      lead_count:Number(metrics.total_leads ?? metrics.active_leads ?? rows[idx].lead_count ?? 0),
      // Central TaxRes tenants use the active employee directory as the staff
      // authority. Nashville stays remote-authoritative because its CRM lives
      // in a separate project.
      employee_count:resolvedStaff,
      cases_count:Number(metrics.open_jobs ?? metrics.active_cases ?? rows[idx].cases_count ?? 0),
      tasks_count:Number(metrics.pending_tasks ?? rows[idx].tasks_count ?? 0),
      storage_bytes:Number(metrics.storage_bytes ?? rows[idx].storage_bytes ?? 0),
      last_activity:metrics.last_activity ?? result.data?.offices?.[0]?.last_activity ?? rows[idx].last_activity ?? null,
    }
  }

  // Central registry is the fallback/source of truth for offices already registered with RomyLabs.
  if (!registryError && Array.isArray(registryData)) {
    for (const office of registryData) {
      // Nashville belongs to the TaxRes family, but its operations come from its dedicated project.
      // Keep its central registry row as a fallback if the remote feed is unavailable.
      if (!office?.product_key || !office.external_office_id) continue
      if (office.product_key === 'taxres_crm' && String(office.external_office_id) !== NASH_TENANT) continue
      // Both legacy and current Health Insurance demos are registry-only. Keep the
      // original demo in the canonical family, without displaying a duplicate.
      if (office.product_key === 'health_insurance' && office.external_office_id === 'romylabs-demo' && registryData.some(o => o.product_key === 'health_insurance_crm' && o.external_office_id === 'romylabs-demo')) continue
      const operationalProduct = office.product_key === 'taxres_crm' && String(office.external_office_id) === NASH_TENANT ? 'nashville' : crmFamilyKey(office.product_key)
      const cfg = externalProductConfigs[operationalProduct] || EXTERNAL_OFFICE_PRODUCTS[operationalProduct] || { label:operationalProduct, color:'#6366f1', appUrl:null }
      const key = `${operationalProduct}:${office.external_office_id}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({
        id:key,
        source_id:office.external_office_id,
        product:operationalProduct,
        firm_name:office.firm_name || `${cfg.label} Office`,
        primary_contact_name:office.primary_contact_name || null,
        primary_contact_email:office.primary_contact_email || null,
        brand_color:cfg.color,
        employee_count:null,
        registry_seat_hint:office.seats == null ? null : Number(office.seats),
        is_demo:
          office.metadata?.demo === true ||
          office.metadata?.required_demo_office === true ||
          /\bdemo\b/i.test(String(office.firm_name || '')),
        client_count:null,
        lead_count:null,
        storage_bytes:null,
        total_collected:null,
        transaction_count:null,
        status:office.status || 'active',
        plan_tier:cfg.label,
        effective_monthly:Number(office.monthly_amount || 0),
        // Registry timestamps describe registry maintenance, not CRM usage.
        // Never present them as user activity.
        last_activity:office.metadata?.last_activity || null,
      })
    }
  } else if (registryError) {
    warnings.push('RomyLabs office registry unavailable')
  }

  const registrySyncJobs = []

  for (const result of results) {
    const cfg = externalProductConfigs[result.productKey] || EXTERNAL_OFFICE_PRODUCTS[result.productKey] || { label:result.productKey, color:'#6366f1', appUrl:null }
    const offices = Array.isArray(result.data?.offices) ? result.data.offices : null
    if (result.error || !offices) {
      const lifecycle = (productRows || []).find(p => p.product_id === result.productKey)?.lifecycle
      if (String(lifecycle || '').toLowerCase() !== 'building') warnings.push(`${cfg.label} live office feed unavailable`)
      continue
    }

    const metrics = result.data?.metrics || {}
    const singleOffice = offices.length === 1
    const aggregateLastActivity =
      metrics.last_activity ||
      result.data?.recent_activity?.[0]?.at ||
      result.data?.recent_activity?.[0]?.ts ||
      null
    const valueOrNull = (value) => value === null || value === undefined ? null : Number(value)

    for (const office of offices) {
      const key = `${result.productKey}:${office.id}`
      const existing = rows.findIndex(r => r.id === key)
      const normalized = {
        id:key,
        source_id:office.id,
        product:result.productKey,
        firm_name:office.name || `${cfg.label} Office`,
        brand_color:cfg.color,
        is_demo:
          existing >= 0
            ? Boolean(rows[existing].is_demo)
            : /\bdemo\b/i.test(String(office.name || '')),
        // If a product has exactly one real office, aggregate product metrics are
        // authoritative for that office. For multi-office products, missing
        // per-office values stay unknown instead of being fabricated as zero.
        employee_count:valueOrNull(
          office.employee_count ?? office.active_staff ?? office.staff_count ??
          (singleOffice ? (metrics.active_staff ?? metrics.active_users) : null)
        ),
        client_count:valueOrNull(
          office.client_count ?? office.active_clients ?? office.customer_count ??
          (singleOffice ? (metrics.total_clients ?? metrics.active_clients) : null)
        ),
        lead_count:valueOrNull(
          office.lead_count ?? office.active_leads ??
          (singleOffice ? (metrics.total_leads ?? metrics.active_leads) : null)
        ),
        cases_count:valueOrNull(
          office.open_jobs ?? office.job_count ?? office.active_cases ??
          (singleOffice ? (metrics.open_jobs ?? metrics.active_cases) : null)
        ),
        storage_bytes:valueOrNull(
          office.storage_bytes ?? (singleOffice ? metrics.storage_bytes : null)
        ),
        // Platform revenue is owned by the central RomyLabs billing ledger,
        // never by a product CRM's client-payment totals.
        total_collected:0,
        transaction_count:0,
        status:office.status || (office.is_active === false ? 'inactive' : 'active'),
        plan_tier:office.plan_tier || office.plan || office.subscription_status || (existing >= 0 ? rows[existing].plan_tier : null),
        tenant_code:office.tenant_code || (existing >= 0 ? rows[existing].tenant_code : null),
        primary_contact_name:office.primary_contact_name || (existing >= 0 ? rows[existing].primary_contact_name : null),
        primary_contact_email:office.primary_contact_email || (existing >= 0 ? rows[existing].primary_contact_email : null),
        effective_monthly:Number(office.mrr || 0),
        // Never use office creation/registry timestamps as user activity.
        last_activity:office.last_activity || (singleOffice ? aggregateLastActivity : null),
      }
      if (existing >= 0) rows[existing] = { ...rows[existing], ...normalized }
      else rows.push(normalized)
      seen.add(key)

      // Any office successfully loaded into Admin Portal is also registered
      // for the universal contract/e-sign engine. This keeps sender routing,
      // document history, and future contract sends product-aware without
      // requiring manual registry rows.
      if (result.productKey !== 'nashville') registrySyncJobs.push({
        label:cfg.label,
        promise:supabase.rpc('admin_romylabs_upsert_office_registry', {
          p_product_key:result.productKey,
          p_external_office_id:String(office.id),
          p_firm_name:normalized.firm_name,
          p_status:normalized.status,
          p_seats:null,
          p_monthly_amount:normalized.effective_monthly || null,
          p_metadata:{
            source:'hub-proxy',
            last_activity:normalized.last_activity,
            synced_at:new Date().toISOString(),
          },
        }),
      })
    }

    // Add only aggregate metrics that are not already represented by office rows.
    // This preserves accurate portfolio totals without double-counting.
    const officeRowsForProduct = rows.filter(row => row.product === result.productKey)
    const representedStaff = officeRowsForProduct.reduce((sum,row)=>sum+Number(row.employee_count ?? 0),0)
    const representedClients = officeRowsForProduct.reduce((sum,row)=>sum+Number(row.client_count ?? 0),0)
    const representedLeads = officeRowsForProduct.reduce((sum,row)=>sum+Number(row.lead_count ?? 0),0)
    const representedStorage = officeRowsForProduct.reduce((sum,row)=>sum+Number(row.storage_bytes ?? 0),0)
    const aggregateStaff = Number(metrics.active_staff ?? metrics.active_users ?? 0)
    const aggregateClients = Number(metrics.total_clients ?? metrics.active_clients ?? 0)
    const aggregateLeads = Number(metrics.total_leads ?? metrics.active_leads ?? 0)
    const aggregateStorage = Number(metrics.storage_bytes ?? 0)
    externalMetrics.active_staff += Math.max(0, aggregateStaff - representedStaff)
    externalMetrics.active_clients += Math.max(0, aggregateClients - representedClients)
    externalMetrics.active_leads += Math.max(0, aggregateLeads - representedLeads)
    externalMetrics.storage_bytes += Math.max(0, aggregateStorage - representedStorage)
    if (result.data?.ok === false) warnings.push(`${cfg.label} metrics are partial`)
  }

  if (registrySyncJobs.length) {
    void Promise.allSettled(registrySyncJobs.map(job => job.promise)).then(syncResults => {
      syncResults.forEach((syncResult, index) => {
        const error = syncResult.status === 'rejected'
          ? syncResult.reason
          : syncResult.value?.error
        if (error) console.warn('[AdminPortal] office registry sync failed:', registrySyncJobs[index].label, error)
      })
    })
  }

  // Final revenue overlay: every product/office gets subscription collections
  // exclusively from the central RomyLabs billing ledger. This prevents an
  // office's own client revenue from ever appearing as RomyLabs collections.
  for (let i=0; i<rows.length; i++) {
    const row = rows[i]
    const productKey = row.product || 'taxres_crm'
    const externalId = row.source_id || row.id
    // Nashville's operational metrics come from its separate project (nashville)
    // while its existing subscription account is keyed taxres_crm in the
    // RomyLabs billing ledger. Resolve that exact office ID without changing
    // either product's authoritative records or duplicating collections.
    const billing = billingByOffice.get(`${productKey}:${externalId}`)
      || (productKey === 'nashville' && String(externalId) === NASH_TENANT
        ? billingByOffice.get(`taxres_crm:${NASH_TENANT}`)
        : null)
    rows[i] = {
      ...row,
      // Distinguish a real zero-payment billing account from no billing account.
      total_collected:billing ? Number(billing.total_collected || 0) : null,
      transaction_count:billing ? Number(billing.transaction_count || 0) : null,
      // The RomyLabs billing ledger is authoritative. A missing billing record
      // means unknown — not $0 revenue or an unverified subscription amount.
      effective_monthly:billing
        ? Number(billing.effective_monthly || 0)
        : null,
      billing_seats:billing?.billing_seats ?? row.billing_seats ?? null,
      per_seat_rate:billing?.per_seat_rate ?? row.per_seat_rate ?? null,
    }
  }

  // Portfolio hierarchy is presentation metadata only. It reuses already-loaded
  // product/office data, so it adds no requests and no blocking I/O.
  const portfolioProducts = (productRows || [])
    .filter(p =>
      p.product_id !== 'romylabs' &&
      String(p.lifecycle || '').toLowerCase() !== 'internal'
    )
    .sort((a,b) =>
      Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999) ||
      String(a.name || '').localeCompare(String(b.name || ''))
    )
  const productSortByKey = new Map(
    portfolioProducts.map((product,index) => [
      product.product_id,
      Number.isFinite(Number(product.sort_order)) ? Number(product.sort_order) : 1000 + index,
    ])
  )

  for (let i=0; i<rows.length; i++) {
    const row = rows[i]
    rows[i] = {
      ...row,
      row_kind:row.is_demo ? 'demo' : 'customer',
      counts_as_office:true,
      product_sort:productSortByKey.get(crmFamilyKey(row.product)) ?? 9999,
      row_sort:row.is_demo ? 1 : 2,
    }
  }

  // Aggregate existing office data into the collapsible product header.
  // Unknown values remain null; revenue is sourced only from the central billing overlay.
  const productOfficeTotals = productKey => {
    const offices = rows.filter(row => crmFamilyKey(row.product) === productKey && row.counts_as_office !== false)
    // An incomplete remote feed must not be described as a complete sum.
    // Keep partial values available for diagnostics, but mark missing coverage.
    const knownCounts = key => offices.filter(row => row[key] !== null && row[key] !== undefined && Number.isFinite(Number(row[key])))
    const sumKnown = key => {
      const known = knownCounts(key)
      return known.length && offices.length
        ? known.reduce((sum,row) => sum + Number(row[key]),0)
        : null
    }
    const coverage = Object.fromEntries(['employee_count','client_count','cases_count','billing_seats'].map(key => [
      key, { known:knownCounts(key).length, total:offices.length }
    ]))
    const recent = offices.map(row => row.last_activity).filter(Boolean)
      .map(value => new Date(value).getTime()).filter(Number.isFinite)
    return {
      metric_coverage:coverage,
      employee_count:sumKnown('employee_count'),
      billing_seats:sumKnown('billing_seats'),
      client_count:sumKnown('client_count'),
      cases_count:sumKnown('cases_count'),
      transaction_count:sumKnown('transaction_count'),
      storage_bytes:sumKnown('storage_bytes'),
      total_collected:sumKnown('total_collected'),
      effective_monthly:sumKnown('effective_monthly'),
      last_activity:recent.length ? new Date(Math.max(...recent)).toISOString() : null,
    }
  }

  for (const product of portfolioProducts) {
    const cfg = product.product_id === 'taxres_crm'
      ? { label:product.name || 'TaxRes CRM', color:'#2563EB', appUrl:product.app_url || 'https://taxrescrm.app' }
      : externalProductConfigs[product.product_id] || EXTERNAL_OFFICE_PRODUCTS[product.product_id] || {
          label:product.name || product.product_id,
          color:product.accent_color || '#6366f1',
          appUrl:product.app_url || null,
        }
    rows.push({
      id:`product-main:${product.product_id}`,
      source_id:null,
      product:product.product_id,
      firm_name:product.product_id === 'pool_crm' ? 'PoolVerge' : (product.name || cfg.label),
      brand_color:cfg.color,
      app_url:product.app_url || cfg.appUrl || null,
      is_product_main:true,
      ...productOfficeTotals(product.product_id),
      is_demo:false,
      row_kind:'main',
      counts_as_office:false,
      product_sort:productSortByKey.get(product.product_id) ?? 9999,
      row_sort:0,


      registry_seat_hint:null,

      lead_count:null,




      // Product rollout status is not the same as an active customer tenant.
      // Building products must never appear Active only because their marketing
      // record is published. Conversely, do not infer production readiness from
      // a working app URL or a nonempty demo database.
      status:String(product.lifecycle||'').toLowerCase()==='live'?'CRM Live'
        : String(product.lifecycle||'').toLowerCase()==='available'?'Available'
        : String(product.lifecycle||'').toLowerCase()==='building'?'In Development'
        : String(product.lifecycle||'').toLowerCase()==='coming_soon'?'Coming Soon'
        : 'Unverified',
      plan_tier:'Product',


    })
  }

  for(let i=0;i<rows.length;i++){
    const sourceKey=String(rows[i].product||'taxres_crm')
    rows[i]={...rows[i],
      metrics_cache_updated_at:metricSyncByProduct.get(sourceKey)||null,
      metrics_cache_stale:isMetricCacheStale(sourceKey),
    }
  }

  rows.sort((a,b) =>
    Number(a.product_sort ?? 9999) - Number(b.product_sort ?? 9999) ||
    Number(a.row_sort ?? 9) - Number(b.row_sort ?? 9) ||
    String(a.firm_name || '').localeCompare(String(b.firm_name || ''), undefined, { numeric:true, sensitivity:'base' })
  )

  return { rows, warnings:[...new Set(warnings)], externalMetrics }
}

async function loadPlatformOfficeRows(forceRefresh = false, directoryPromise = null) {
  const now = Date.now()
  if (!forceRefresh && platformOfficeRowsCache && now - platformOfficeRowsCacheAt < PLATFORM_OFFICE_CACHE_MS) {
    return platformOfficeRowsCache
  }
  if (platformOfficeRowsInflight) return platformOfficeRowsInflight

  platformOfficeRowsInflight = loadPlatformOfficeRowsFresh({directoryPromise})
    .then(result => {
      platformOfficeRowsCache = result
      platformOfficeRowsCacheAt = Date.now()
      return result
    })
    .finally(() => { platformOfficeRowsInflight = null })

  return platformOfficeRowsInflight
}

function AdminOfficeDepartments() {
  const { user, showToast } = useApp()
  return <div style={{padding:'28px 30px',maxWidth:940}}>
    <h1 style={{fontSize:22,color:'#fff',margin:'0 0 10px'}}>Office Departments &amp; Access</h1>
    <p style={{fontSize:13,color:'#94a3b8',lineHeight:1.6,margin:'0 0 22px'}}>This is the same department configuration managed in CRM Settings. Select any shared TaxRes CRM office, enable its workspaces, and save. Changes made here appear in the CRM. Nashville is separately deployed and remains full-featured.</p>
    <OfficeDepartmentsSettings user={user} showToast={showToast}/>
  </div>
}

// ── Sidebar ──────────────────────────────────────────────────────────────────
// Operational items only — Marketing/Content/LinkedIn/Search/System live in Command Center tabs
const NAV = [
  { path:'/crm-admin',                label:'Overview',        icon:'📊' },
  { path:'/crm-admin/email',          label:'Email',           icon:'📧' },
  { path:'/crm-admin/calendar',       label:'Calendar',        icon:'📅' },
  { path:'/crm-admin/tasks',          label:'Tasks',           icon:'✅' },
  { path:'/crm-admin/command-center', label:'Command Center',  icon:'⚡' },
  { path:'/crm-admin/traffic',        label:'Traffic Coverage', icon:'🌐' },
  { path:'/crm-admin/vault',          label:'Credential Vault', icon:'🔐' },
  { path:'/crm-admin/dialer',         label:'Communications',  icon:'📞' },
  { path:'/crm-admin/meet',           label:'Meet & Training', icon:'🎥' },
  { path:'/crm-admin/chat',           label:'Chat (All)',      icon:'💬' },
  { path:'/crm-admin/provision',      label:'+ New Office',   icon:'➕' },
  { path:'/crm-admin/offices',        label:'Offices',         icon:'🏢' },
  { path:'/crm-admin/departments',    label:'Office Departments', icon:'🧩' },
  { path:'/crm-admin/esign',          label:'E-Signatures',    icon:'✍️' },
  { path:'/crm-admin/demo',           label:'Demo Mgmt',       icon:'🎭' },
  { path:'/crm-admin/employees',      label:'Employees',       icon:'👥' },
  { path:'/crm-admin/support',        label:'Support',         icon:'🎫' },
  { path:'/crm-admin/audit',          label:'Audit Log',       icon:'📋' },
  { path:'/crm-admin/billing',        label:'Billing',         icon:'💳' },
]

function Sidebar({ onSignOut, mobile=false, onClose }) {
  const location = useLocation()
  return (
    <div style={{ width:mobile ? 'min(86vw,300px)' : 220, minHeight:'100vh', flexShrink:0, background:'#0f0e1a',
      borderRight:'1px solid rgba(99,102,241,.2)', display:'flex', flexDirection:'column' }}>
      <div style={{ padding:'18px 16px 16px', borderBottom:'1px solid rgba(99,102,241,.15)' }}>
        <img src="/romylabs-logo.png" alt="RomyLabs"
          style={{ height:38, objectFit:'contain', display:'block', marginBottom:6 }}
          onError={e=>{e.target.style.display='none'}} />
        <div style={{ fontSize:10, color:'#C6FF00', letterSpacing:'.06em', fontWeight:700, textTransform:'uppercase' }}>Command Center</div>
      </div>

      <nav style={{ flex:1, padding:'10px 8px', overflowY:'auto' }}>
        {NAV.map(item => {
          const active = item.path === '/crm-admin'
            ? location.pathname === '/crm-admin' || location.pathname === '/crm-admin/'
            : location.pathname === item.path || location.pathname.startsWith(item.path + '/')
          return (
            <NavLink key={item.path} to={item.path} onClick={mobile ? onClose : undefined}
              style={{ display:'flex', alignItems:'center', gap:9, padding:mobile ? '11px 12px' : '8px 11px',
                borderRadius:8, marginBottom:1, textDecoration:'none', fontSize:13,
                fontWeight: active ? 700 : 400,
                background: active ? 'rgba(99,102,241,.18)' : 'transparent',
                color: active ? '#a5b4fc' : '#64748b' }}>
              <span style={{ fontSize:15, width:20, textAlign:'center' }}>{item.icon}</span>
              {item.label}
            </NavLink>
          )
        })}
      </nav>

      <div style={{ padding:'14px 14px', borderTop:'1px solid rgba(99,102,241,.15)' }}>
        <div style={{ fontSize:11, color:'#a5b4fc', fontWeight:600, marginBottom:2 }}>info@romylabs.com</div>
        <div style={{ fontSize:10, color:'#6366f1', fontWeight:700, marginBottom:10 }}>Platform Owner</div>
        <AdminPortalReleaseControl />
        <button onClick={onSignOut} style={{ ...S.btn('ghost'), width:'100%', justifyContent:'center', fontSize:12, padding:'7px 0' }}>
          Sign Out
        </button>
      </div>
    </div>
  )
}


function AdminDialer() {
  const location = useLocation()
  const {
    relayStatus, calling, active, elapsed,
    startCall, endCall, cancelCall, sendDTMF,
    ringAudioStatus, ringVolume, setRingVolume, ringtone, setRingtone, testRingtone,
  } = useCall()
  const [tab,setTab] = useState(() => new URLSearchParams(window.location.search).get('tab') === 'sms' ? 'sms' : 'phone')
  useEffect(() => { const t = new URLSearchParams(location.search).get('tab'); if (t === 'sms') setTab('sms'); else if (t === 'phone') setTab('phone') }, [location.search])
  const [number, setNumber] = useState('')
  const [voicemails, setVoicemails] = useState([])
  const [vmLoading, setVmLoading] = useState(true)
  const [recentCalls, setRecentCalls] = useState([])
  const [recentCallsExpanded,setRecentCallsExpanded] = useState(false)
  const recentCallsLimit = recentCallsExpanded ? recentCalls.length : 5
  const [callsLoading, setCallsLoading] = useState(true)
  const [recordings, setRecordings] = useState([])
  const [recordingsLoading, setRecordingsLoading] = useState(true)
  const [smsMessages,setSmsMessages] = useState([])
  const [smsLoading,setSmsLoading] = useState(true)
  const [smsSending,setSmsSending] = useState(false)
  const [smsPhone,setSmsPhone] = useState('')
  const [smsBody,setSmsBody] = useState('')
  const [selectedSmsPhone,setSelectedSmsPhone] = useState('')
  const [smsToast,setSmsToast] = useState('')
  const [bulkSmsOpen,setBulkSmsOpen] = useState(false)
  const [smsSyncNote,setSmsSyncNote] = useState('')
  const [ivrSettings,setIvrSettings] = useState(null)
  const [ivrInitial,setIvrInitial] = useState(null)
  const [ivrLoading,setIvrLoading] = useState(false)
  const [ivrSaving,setIvrSaving] = useState(false)
  const [ivrNotice,setIvrNotice] = useState('')
  const weekdays=[['Sun',0],['Mon',1],['Tue',2],['Wed',3],['Thu',4],['Fri',5],['Sat',6]]
  const ivrFields=[
    ['menu_greeting','Business-hours menu greeting','Message played before callers press 1–5'],
    ['after_hours_greeting','After-hours greeting','Message played outside your configured business hours'],
    ['voicemail_greeting','Voicemail greeting','Message played when someone chooses voicemail or nobody answers'],
  ]
  const ivrChanged=ivrSettings&&ivrInitial&&JSON.stringify(ivrSettings)!==JSON.stringify(ivrInitial)
  async function loadIvrSettings(){
    setIvrLoading(true)
    setIvrNotice('')
    try{
      const {data,error}=await supabase.functions.invoke('romylabs-phone-state',{body:{action:'ivr_settings_get'}})
      if(error||!data?.ok||!data.settings)throw new Error(data?.error||error?.message||'IVR settings unavailable')
      const value={...data.settings};delete value.updated_at
      setIvrSettings(value);setIvrInitial(value)
    }catch(error){setIvrNotice('Unable to load IVR settings: '+String(error?.message||error))}
    finally{setIvrLoading(false)}
  }
  async function saveIvrSettings(){
    if(!ivrSettings||ivrSaving)return
    setIvrSaving(true);setIvrNotice('')
    try{
      const {data,error}=await supabase.functions.invoke('romylabs-phone-state',{body:{action:'ivr_settings_save',settings:ivrSettings}})
      if(error||!data?.ok||!data.settings)throw new Error(data?.error||error?.message||'Save failed')
      const value={...data.settings};delete value.updated_at
      setIvrSettings(value);setIvrInitial(value);setIvrNotice('IVR and voicemail settings saved.')
    }catch(error){setIvrNotice('Could not save: '+String(error?.message||error))}
    finally{setIvrSaving(false)}
  }
  useEffect(()=>{if(tab==='ivr'&&!ivrSettings)void loadIvrSettings()},[tab])

  const loadVoicemails = useCallback(async () => {
    setVmLoading(true)
    const { data, error } = await supabase.functions.invoke('romylabs-voicemails', { body:{ action:'list' } })
    if (!error && data?.ok) setVoicemails(data.voicemails || [])
    setVmLoading(false)
  }, [])

  const loadRecentCalls = useCallback(async () => {
    setCallsLoading(true)
    const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'recent_calls' } })
    if (!error && data?.ok) setRecentCalls(data.calls || [])
    setCallsLoading(false)
  }, [])

  const loadRecordings = useCallback(async () => {
    setRecordingsLoading(true)
    const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'recordings' } })
    if (!error && data?.ok) setRecordings(data.recordings || [])
    setRecordingsLoading(false)
  }, [])

  async function deleteRecording(id) {
    if (!window.confirm('Delete this RomyLabs call recording and its AI summary?')) return
    const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'delete_recording', id } })
    if (error || !data?.ok) {
      window.alert(data?.error || error?.message || 'Recording could not be deleted.')
      return
    }
    setRecordings(rows => rows.filter(x => x.id !== id))
  }

  function loadRecentCallIntoDialer(call) {
    if (!call?.phone) return
    setNumber(call.phone)
    setTab('phone')
  }

  const loadSms = useCallback(async (silent=false) => {
    if(silent!==true)setSmsLoading(true)
    const {data,error}=await supabase.functions.invoke('romylabs-sms',{body:{action:'list',limit:300}})
    if(!error&&data?.ok)setSmsMessages(data.messages||[])
    if(silent!==true)setSmsLoading(false)
  },[])

  async function syncSmsWithProvider(){
    setSmsSyncNote('Checking SignalWire history…')
    const {data,error}=await supabase.functions.invoke('romylabs-sms',{body:{action:'reconcile',days:14}})
    if(error||!data?.ok){setSmsSyncNote(data?.error||error?.message||'Provider history could not be checked');return}
    setSmsSyncNote(`SignalWire holds ${data.provider_inbound} inbound text${data.provider_inbound===1?'':'s'} from the last ${data.window_days} days: ${data.already_in_crm} already here, ${data.recovered} recovered${data.failed?`, ${data.failed} could not be saved`:''}. Texts that never reached SignalWire cannot be recovered.`)
    await loadSms(true)
  }

  useEffect(() => {
    loadVoicemails(); loadRecentCalls(); loadRecordings(); loadSms()
    const refreshOnFocus = () => { loadVoicemails(); loadRecentCalls(); loadRecordings(); loadSms() }
    const smsTimer = setInterval(() => { if (document.visibilityState !== 'hidden') loadSms(true) }, 15000)
    window.addEventListener('focus', refreshOnFocus)
    return () => { clearInterval(smsTimer); window.removeEventListener('focus', refreshOnFocus) }
  }, [loadVoicemails, loadRecentCalls, loadRecordings, loadSms])

  const smsNorm=v=>String(v||'').replace(/\D/g,'').slice(-10)
  const smsFmt=v=>{const d=smsNorm(v);return d.length===10?`(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}`:String(v||'')}
  const smsThreads=Object.values(smsMessages.reduce((acc,m)=>{
    const key=smsNorm(m.phone)
    if(!key)return acc
    if(!acc[key])acc[key]={phone:m.phone,key,messages:[],unread:0,lastAt:m.created_at,lastBody:m.body||'',name:m.clientName||''}
    acc[key].messages.push(m)
    if(m.direction==='inbound'&&!m.read)acc[key].unread++
    if(new Date(m.created_at||0)>new Date(acc[key].lastAt||0)){acc[key].lastAt=m.created_at;acc[key].lastBody=m.body||''}
    if(!acc[key].name&&m.clientName)acc[key].name=m.clientName
    return acc
  },{})).sort((a,b)=>new Date(b.lastAt||0)-new Date(a.lastAt||0))
  const selectedThread=smsThreads.find(t=>t.key===selectedSmsPhone)||null
  const selectedMessages=(selectedThread?.messages||[]).slice().sort((a,b)=>new Date(a.created_at||0)-new Date(b.created_at||0))
  const unreadSms=smsMessages.filter(m=>m.direction==='inbound'&&!m.read).length
  const unreadVm=voicemails.filter(v=>!v.is_read).length

  async function selectSmsThread(thread){
    setSelectedSmsPhone(thread.key); setSmsPhone(thread.phone||'')
    if(thread.unread){
      await supabase.functions.invoke('romylabs-sms',{body:{action:'mark_thread_read',phone:thread.phone}})
      setSmsMessages(ms=>ms.map(m=>smsNorm(m.phone)===thread.key&&m.direction==='inbound'?{...m,read:true}:m))
    }
  }

  async function sendSms(){
    const d=smsNorm(smsPhone)
    if(d.length!==10||!smsBody.trim()||smsSending)return
    setSmsSending(true);setSmsToast('')
    // One idempotency key per click: a double-click or retry of the same click cannot text twice.
    const key=(globalThis.crypto?.randomUUID?crypto.randomUUID().replace(/-/g,''):(Math.random().toString(36).slice(2)+Date.now().toString(36)).padEnd(16,'0'))
    const {data,error}=await supabase.functions.invoke('romylabs-sms',{
      body:{action:'send_batch',idempotency_key:key,body:smsBody.trim(),recipients:[{phone:'+1'+d,name:selectedThread?.name||''}]}
    })
    setSmsSending(false)
    const result=data?.batch?.recipients?.[0]
    if(error||!data?.ok||!result||['failed','opted_out'].includes(result.status)){
      let detail=result?.error||data?.error
      try {
        if(!detail&&error?.context instanceof Response){
          const failure=await error.context.clone().json()
          detail=failure?.error||detail
        }
      }catch{/* preserve original error when provider response is not JSON */}
      setSmsToast(detail||error?.message||'SMS send failed');await loadSms(true);return
    }
    setSmsBody('');setSelectedSmsPhone(d);setSmsToast('Sent')
    await loadSms()
    setTimeout(()=>setSmsToast(''),2500)
  }

  async function markVoicemailRead(id) {
    const { data, error } = await supabase.functions.invoke('romylabs-voicemails', { body:{ action:'mark_read', id } })
    if (!error && data?.ok) setVoicemails(v => v.map(x => x.id===id ? { ...x, is_read:true } : x))
  }

  async function deleteVoicemail(id) {
    if (!window.confirm('Delete this RomyLabs voicemail?')) return
    const { data, error } = await supabase.functions.invoke('romylabs-voicemails', { body:{ action:'delete', id } })
    if (!error && data?.ok) setVoicemails(v => v.filter(x => x.id !== id))
  }

  const clean = number.replace(/\D/g, '')
  const canCall = relayStatus === 'ready' && !calling && clean.length >= 7

  function placeCall() {
    if (!canCall) return
    startCall({id:null,name:number,phone:number,status:'Manual',entityType:null})
  }

  function callBack(phone, name) {
    const digits=String(phone||'').replace(/\D/g,'')
    if (relayStatus !== 'ready' || calling || digits.length < 7) return
    setNumber(phone);setTab('phone')
    startCall({id:null,name:name || phone || 'RomyLabs Call',phone,status:'Manual',entityType:null})
  }

  // The keypad is intentionally bound to the existing SignalWire call context.
  // Before a call it edits the dialed destination; during a call it sends DTMF
  // to the remote IVR and never changes the original destination number.
  const dialPad = [
    ['1',''],['2','ABC'],['3','DEF'],
    ['4','GHI'],['5','JKL'],['6','MNO'],
    ['7','PQRS'],['8','TUV'],['9','WXYZ'],
    ['*',''],['0','+'],['#',''],
  ]
  function pressDialDigit(digit) {
    if(calling) { sendDTMF(digit);return }
    setNumber(prev => String(prev||'').length < 24 ? String(prev||'')+digit : prev)
  }
  function eraseDialDigit() {
    if(calling) return
    setNumber(prev=>String(prev||'').slice(0,-1))
  }
  const ivrOptions=[['1','Sales'],['2','Support'],['3','Billing'],['4','Representative'],['5','Voicemail']]

  const tabs=[
    ['phone','Phone',0],
    ['sms','SMS',unreadSms],
    ['voicemail','Voicemail',unreadVm],
    ['recordings','Recordings',0],
    ['ivr','IVR & Voicemail Settings',0],
  ]

  return (
    <div style={{ padding:'28px 32px', maxWidth:1180 }}>
      <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:16, marginBottom:18 }}>
        <div>
          <div style={{ fontSize:27, fontWeight:900, color:'#fff', marginBottom:4 }}>RomyLabs Communications</div>
          <div style={{ fontSize:13, color:'#64748b' }}>Calls, texts, voicemail and recordings from the RomyLabs main line.</div>
        </div>
        <div style={{ textAlign:'right' }}>
          <div style={{ fontSize:10, color:'#64748b', fontWeight:800, textTransform:'uppercase', letterSpacing:'.06em' }}>SignalWire</div>
          <div style={{ fontSize:13, fontWeight:800, color:relayStatus==='ready'?'#10b981':relayStatus==='error'?'#ef4444':'#f59e0b' }}>
            {relayStatus==='ready' ? '● Ready' : relayStatus==='connecting' ? '● Connecting' : '● '+relayStatus}
          </div>
        </div>
      </div>

      <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:18,padding:5,borderRadius:12,background:'rgba(255,255,255,.025)',border:'1px solid rgba(99,102,241,.12)',width:'fit-content'}}>
        {tabs.map(([key,label,badge])=><button key={key} onClick={()=>setTab(key)} style={{
          border:'none',cursor:'pointer',borderRadius:9,padding:'9px 14px',fontSize:12,fontWeight:800,
          background:tab===key?'linear-gradient(135deg,#6366f1,#8b5cf6)':'transparent',
          color:tab===key?'#fff':'#64748b'
        }}>{label}{badge>0&&<span style={{marginLeft:7,background:'#ef4444',color:'#fff',fontSize:9,borderRadius:999,padding:'2px 6px'}}>{badge}</span>}</button>)}
      </div>

      {tab==='phone' && <>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,390px),1fr))',gap:16,alignItems:'start'}}>
          <section aria-label="RomyLabs dial pad" style={{...S.card,padding:'clamp(16px,2vw,24px)',borderRadius:16,display:'flex',flexDirection:'column',gap:16}}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
              <div>
                <div style={{fontSize:15,fontWeight:900,color:'#f8fafc'}}>Phone dialer</div>
                <div style={{fontSize:11,color:'#94a3b8',marginTop:4}}>Make calls from your RomyLabs number</div>
              </div>
              <span style={{fontSize:11,fontWeight:700,color:relayStatus==='ready'?'#34d399':'#fbbf24',padding:'6px 10px',background:relayStatus==='ready'?'rgba(16,185,129,.1)':'rgba(245,158,11,.1)',borderRadius:20}}>
                {relayStatus==='ready'?'● Line ready':'● '+relayStatus}
              </span>
            </div>
            <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap'}}>
              <label style={{fontSize:12,color:'#cbd5e1'}}>Ringtone <select aria-label="Ringtone" value={ringtone} disabled={calling} onChange={e=>setRingtone(e.target.value)} style={{background:'#0d0c1a',color:'#fff',padding:6,borderRadius:6}}>{[['classic','Classic Telephone'],['double','Double Ring'],['digital','Digital Office'],['soft','Soft Ring']].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
              <button type="button" onClick={testRingtone} disabled={calling} style={S.btn('ghost')}>Test ringtone</button>
              <label style={{fontSize:12,color:'#cbd5e1'}}>Ringtone volume <input aria-label="Ringtone volume" type="range" min="0" max="1" step="0.05" value={ringVolume} onChange={e=>setRingVolume(e.target.value)}/></label>
              <span role="status" style={{fontSize:11,color:'#cbd5e1'}}>{ringAudioStatus} · uses browser default audio output</span>
            </div>
            <div style={{padding:'12px 14px',background:'rgba(99,102,241,.07)',border:'1px solid rgba(139,92,246,.18)',borderRadius:10}}>
              <div style={{fontSize:10,fontWeight:800,color:'#94a3b8',textTransform:'uppercase',letterSpacing:'.09em'}}>Outbound caller ID</div>
              <div style={{fontSize:13,fontWeight:800,color:'#e2e8f0',marginTop:6}}>RomyLabs Main Line · (561) 420-6999</div>
            </div>
            <div>
              <label htmlFor="romylabs-dial-number" style={{fontSize:11,fontWeight:800,color:'#a5b4fc',display:'block',marginBottom:8}}>{calling?'Current call':'Number to call'}</label>
              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <input id="romylabs-dial-number" aria-label="Phone number to call" type="tel" value={number} disabled={calling}
                  onChange={e=>setNumber(e.target.value)}
                  onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();placeCall()}}}
                  placeholder="Enter or tap a number" inputMode="tel" autoComplete="tel"
                  style={{flex:1,minWidth:0,width:'100%',boxSizing:'border-box',background:'#0d0c1a',color:'#fff',border:'1px solid rgba(139,92,246,.35)',borderRadius:11,padding:'14px 16px',fontSize:21,letterSpacing:'.045em',fontVariantNumeric:'tabular-nums',outlineOffset:2}}/>
                <button type="button" onClick={eraseDialDigit} disabled={calling||!number} aria-label="Delete last digit" title="Delete last digit"
                  style={{minWidth:48,height:50,borderRadius:11,border:'1px solid rgba(139,92,246,.32)',color:'#c4b5fd',background:'rgba(99,102,241,.08)',cursor:calling||!number?'not-allowed':'pointer',opacity:(calling||!number)?0.5:1,fontSize:19}}>⌫</button>
              </div>
            </div>
            <div aria-label="Telephone keypad" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10,maxWidth:380,width:'100%',alignSelf:'center'}}>
              {dialPad.map(([digit,letters])=><button key={digit} type="button" onClick={()=>pressDialDigit(digit)}
                aria-label={calling?'Send tone '+digit:'Dial '+digit} title={calling?'Send DTMF '+digit:'Enter '+digit}
                style={{height:68,borderRadius:12,border:'1px solid rgba(139,92,246,.23)',background:'linear-gradient(145deg,rgba(32,31,56,.96),rgba(18,17,35,.96))',color:'#f8fafc',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',gap:2,transition:'border-color .15s,transform .15s'}}>
                <span style={{fontSize:24,fontWeight:750,lineHeight:1}}>{digit}</span>
                <span style={{fontSize:9,fontWeight:800,color:'#94a3b8',letterSpacing:'.12em',minHeight:11}}>{letters}</span>
              </button>)}
            </div>
            {calling ? <div style={{padding:'13px',background:'rgba(16,185,129,.07)',border:'1px solid rgba(16,185,129,.18)',borderRadius:11}}>
              <div style={{fontSize:12,color:'#e2e8f0',marginBottom:10}}>In call with <strong>{active?.name||active?.phone||number}</strong> <span style={{color:'#a5b4fc',fontVariantNumeric:'tabular-nums'}}>· {Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,'0')}</span></div>
              <div style={{fontSize:11,color:'#94a3b8',marginBottom:11}}>Tap keypad digits to send tones to the person or phone menu.</div>
              <div style={{display:'flex',gap:9,flexWrap:'wrap'}}>
                <button onClick={()=>endCall()} style={{...S.btn('danger'),flex:1,minHeight:42}}>End Call</button>
                <button onClick={cancelCall} style={{...S.btn('ghost'),minHeight:42}}>Cancel</button>
              </div>
            </div> : <button onClick={placeCall} disabled={!canCall} style={{...S.btn('primary'),width:'100%',minHeight:48,fontSize:14,opacity:canCall?1:.5,justifyContent:'center'}}>☎ Call now</button>}
            <div style={{textAlign:'center',fontSize:11,color:'#94a3b8'}}>{calling?'Keypad is active for phone-menu tones':relayStatus==='ready'?'Ready to place a call':'Calling becomes available once the line is ready'}</div>
          </section>

          <aside aria-label="RomyLabs inbound phone menu" style={{...S.card,padding:'clamp(16px,2vw,24px)',borderRadius:16}}>
            <div style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',marginBottom:15}}>
              <div><div style={{fontSize:15,fontWeight:900,color:'#f8fafc'}}>Incoming call menu</div>
                <div style={{fontSize:11,color:'#94a3b8',marginTop:5}}>What callers hear when dialing your main line</div></div>
              <span style={{fontSize:10,fontWeight:800,color:'#c4b5fd',background:'rgba(139,92,246,.1)',padding:'6px 10px',borderRadius:20}}>IVR extensions</span>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,190px),1fr))',gap:10}}>
              {ivrOptions.map(([digit,label])=><div key={digit} style={{padding:'13px 14px',border:'1px solid rgba(139,92,246,.22)',borderRadius:11,background:'rgba(139,92,246,.035)',display:'flex',alignItems:'center',gap:11,minHeight:42}}>
                <span style={{width:34,height:34,flex:'0 0 34px',borderRadius:10,display:'grid',placeItems:'center',background:'rgba(198,255,0,.12)',color:'#C6FF00',fontWeight:900,fontSize:16}}>{digit}</span>
                <span style={{fontSize:13,fontWeight:800,color:'#e2e8f0'}}>{label}</span>
              </div>)}
            </div>
            <div style={{fontSize:11,color:'#94a3b8',marginTop:16,lineHeight:1.6}}>These are inbound routing choices. The dial pad on the left places outbound calls and sends tones during a call.</div>
          </aside>
        </div>

        <section aria-label="RomyLabs recent calls" style={{...S.card,marginTop:18,borderRadius:15,overflow:'hidden'}}>
          <div style={{padding:'10px 14px',borderBottom:'1px solid rgba(139,92,246,.17)',display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
            <div><div style={{fontSize:15,fontWeight:900,color:'#f8fafc'}}>Recent calls</div>
              <div style={{fontSize:11,color:'#94a3b8',marginTop:4}}>Latest calls · select a number to load the dialer</div></div>
            <button onClick={loadRecentCalls} disabled={callsLoading} style={{...S.btn('ghost'),padding:'8px 12px',fontSize:11}}>{callsLoading?'Refreshing…':'↻ Refresh'}</button>
          </div>
          {callsLoading?<Spinner/>:recentCalls.length===0?<div style={{padding:32,textAlign:'center',color:'#94a3b8',fontSize:12}}>No RomyLabs calls to show yet.</div>:recentCalls.slice(0,recentCallsLimit).map((call,i)=><div key={call.id||i} onClick={()=>loadRecentCallIntoDialer(call)} role={call.phone?'button':undefined} tabIndex={call.phone?0:undefined}
            onKeyDown={e=>{if(call.phone&&(e.key==='Enter'||e.key===' ')){e.preventDefault();loadRecentCallIntoDialer(call)}}}
            style={{padding:'7px 14px',display:'flex',alignItems:'center',gap:9,borderBottom:i<Math.min(recentCalls.length,recentCallsLimit)-1?'1px solid rgba(139,92,246,.1)':'none',cursor:call.phone?'pointer':'default',flexWrap:'wrap'}}>
            <div aria-hidden="true" style={{width:28,height:28,flex:'0 0 28px',borderRadius:8,display:'grid',placeItems:'center',background:call.direction==='Inbound'?'rgba(16,185,129,.11)':'rgba(99,102,241,.13)',color:call.direction==='Inbound'?'#34d399':'#a5b4fc',fontSize:14}}>{call.direction==='Inbound'?'↙':'↗'}</div>
            <div style={{flex:'1 1 180px',minWidth:0}}><div style={{fontSize:13,fontWeight:800,color:'#f1f5f9',overflowWrap:'anywhere'}}>{call.name||call.phone||'RomyLabs Call'}</div>
              <div style={{fontSize:11,color:'#94a3b8',marginTop:2,overflowWrap:'anywhere'}}>{call.phone||'—'} · {call.created_at?new Date(call.created_at).toLocaleString():'—'}</div></div>
            <span style={{fontSize:11,fontWeight:800,padding:'3px 8px',borderRadius:999,background:String(call.status).toLowerCase()==='missed'?'rgba(239,68,68,.12)':'rgba(99,102,241,.12)',color:String(call.status).toLowerCase()==='missed'?'#fca5a5':'#c4b5fd'}}>{call.status||'Unknown'}</span>
            {call.phone&&<button disabled={relayStatus!=='ready'||calling} onClick={e=>{e.stopPropagation();callBack(call.phone,call.name)}} style={{...S.btn('ghost'),padding:'6px 10px',fontSize:11,opacity:relayStatus==='ready'&&!calling?1:.5}}>Call Back</button>}
          </div>)}
          {recentCalls.length>5&&<div style={{padding:'9px 14px',borderTop:'1px solid rgba(139,92,246,.17)',display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,flexWrap:'wrap'}}>
            <span style={{fontSize:11,color:'#94a3b8'}}>Showing {Math.min(recentCallsLimit,recentCalls.length)} of {recentCalls.length} recent calls</span>
            <button type="button" aria-expanded={recentCallsExpanded} onClick={()=>setRecentCallsExpanded(v=>!v)} style={{...S.btn('ghost'),padding:'6px 12px',fontSize:11}}>{recentCallsExpanded?'Show fewer':'View all recent calls'}</button>
          </div>}
        </section>
      </>}

      {tab==='ivr'&&<section aria-label="RomyLabs IVR and voicemail configuration" style={{...S.card,padding:'clamp(16px,2vw,24px)',borderRadius:16,maxWidth:1000}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:20}}>
          <div><div style={{fontSize:18,fontWeight:900,color:'#f8fafc'}}>IVR &amp; Voicemail Settings</div>
            <p style={{fontSize:12,color:'#94a3b8',marginTop:6}}>Manage the actual RomyLabs phone menu, greetings and voicemail routing. All hours use America/New_York.</p></div>
          <button type="button" onClick={loadIvrSettings} disabled={ivrLoading||ivrSaving} style={{...S.btn('ghost'),padding:'9px 14px'}}>↻ Reload</button>
        </div>
        {ivrLoading&&!ivrSettings?<Spinner/>:!ivrSettings?<p style={{color:'#fca5a5',fontSize:13}}>{ivrNotice||'Unable to load settings.'}</p>:<>
          <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,250px),1fr))',gap:12,marginBottom:18}}>
            <div style={{padding:15,background:'rgba(99,102,241,.06)',border:'1px solid rgba(139,92,246,.18)',borderRadius:12}}>
              <div style={{fontSize:12,fontWeight:800,color:'#f8fafc',marginBottom:7}}>Business hours · Eastern</div>
              <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
                {[['opening_hour','Opens'],['closing_hour','Closes']].map(([key,label])=><label key={key} style={{fontSize:11,color:'#cbd5e1',flex:'1 1 100px'}}>
                  {label}
                  <select value={ivrSettings[key]} onChange={e=>setIvrSettings(v=>({...v,[key]:Number(e.target.value)}))}
                    style={{display:'block',width:'100%',marginTop:5,padding:'10px',borderRadius:8,background:'#0d0c1a',color:'#fff',border:'1px solid rgba(139,92,246,.3)'}}>
                    {Array.from({length:key==='opening_hour'?24:24},(_,i)=>key==='opening_hour'?i:i+1).map(n=><option key={n} value={n}>{String(n%24).padStart(2,'0')}:00</option>)}
                  </select>
                </label>)}
              </div>
              <div style={{fontSize:11,color:'#94a3b8',marginTop:11,marginBottom:7}}>Open days</div>
              <div style={{display:'flex',gap:5,flexWrap:'wrap'}}>
                {weekdays.map(([label,day])=><button key={day} type="button" aria-pressed={ivrSettings.weekdays.includes(day)} onClick={()=>setIvrSettings(v=>({...v,weekdays:v.weekdays.includes(day)?v.weekdays.filter(x=>x!==day):[...v.weekdays,day].sort()}))}
                  style={{padding:'7px 9px',borderRadius:8,border:'1px solid rgba(139,92,246,.3)',background:ivrSettings.weekdays.includes(day)?'rgba(99,102,241,.25)':'transparent',color:ivrSettings.weekdays.includes(day)?'#e0e7ff':'#94a3b8',cursor:'pointer',fontSize:11,fontWeight:700}}>{label}</button>)}
              </div>
            </div>
            <div style={{padding:15,background:'rgba(99,102,241,.06)',border:'1px solid rgba(139,92,246,.18)',borderRadius:12}}>
              <div style={{fontSize:12,fontWeight:800,color:'#f8fafc',marginBottom:8}}>Voicemail behavior</div>
              {[['no_answer_seconds','Send unanswered calls to voicemail after',15,60,'seconds'],['voicemail_max_seconds','Maximum voicemail recording',30,300,'seconds']].map(([key,label,min,max,unit])=><label key={key} style={{display:'block',fontSize:11,color:'#cbd5e1',marginBottom:12}}>{label}
                <div style={{display:'flex',alignItems:'center',gap:8,marginTop:5}}>
                  <input type="number" min={min} max={max} step="1" value={ivrSettings[key]}
                    onChange={e=>setIvrSettings(v=>({...v,[key]:Number(e.target.value)}))}
                    style={{width:90,padding:'9px',borderRadius:8,background:'#0d0c1a',color:'#fff',border:'1px solid rgba(139,92,246,.3)'}}/>
                  <span style={{fontSize:11,color:'#94a3b8'}}>{unit}</span>
                </div>
              </label>)}
              <p style={{fontSize:11,color:'#94a3b8',lineHeight:1.5}}>Outside business hours, calls go directly to voicemail. During business hours, unanswered department calls route to voicemail after the configured timeout.</p>
            </div>
          </div>
          <div style={{display:'grid',gap:14}}>
            {ivrFields.map(([key,label,hint])=><label key={key} style={{display:'block',fontSize:12,fontWeight:800,color:'#e2e8f0'}}>{label}
              <span style={{display:'block',fontSize:11,fontWeight:400,color:'#94a3b8',margin:'5px 0 8px'}}>{hint}</span>
              <textarea rows={key==='menu_greeting'?4:3} maxLength={1100} value={ivrSettings[key]||''} onChange={e=>setIvrSettings(v=>({...v,[key]:e.target.value}))}
                style={{width:'100%',boxSizing:'border-box',resize:'vertical',padding:'12px 13px',borderRadius:10,background:'#0d0c1a',color:'#fff',border:'1px solid rgba(139,92,246,.3)',fontSize:13,lineHeight:1.55}}/>
            </label>)}
          </div>
          <div style={{marginTop:18,padding:'13px 15px',background:'rgba(99,102,241,.06)',border:'1px solid rgba(139,92,246,.18)',borderRadius:11}}>
            <div style={{fontSize:12,fontWeight:800,color:'#f8fafc',marginBottom:8}}>Current menu routing</div>
            <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{ivrOptions.map(([d,label])=><span key={d} style={{fontSize:11,color:'#cbd5e1',padding:'7px 9px',borderRadius:7,background:'rgba(255,255,255,.04)'}}><b style={{color:'#c6ff00'}}>{d}</b> · {label}</span>)}</div>
            <p style={{fontSize:11,color:'#94a3b8',margin:'10px 0 0'}}>Menu destinations remain on their existing secured RomyLabs routing. This screen changes hours, prompts, and voicemail timing—not phone numbers or tenant ownership.</p>
          </div>
          <div style={{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:10,marginTop:18,flexWrap:'wrap'}}>
            {ivrChanged&&<span style={{fontSize:11,color:'#fbbf24'}}>Unsaved changes</span>}
            <button type="button" onClick={()=>setIvrSettings({...ivrInitial})} disabled={!ivrChanged||ivrSaving} style={S.btn('ghost')}>Discard</button>
            <button type="button" onClick={saveIvrSettings} disabled={!ivrChanged||ivrSaving||ivrLoading} style={{...S.btn('primary'),opacity:ivrChanged&&!ivrSaving?1:.5,minWidth:140}}>{ivrSaving?'Saving…':'Save IVR Settings'}</button>
          </div>
          {ivrNotice&&<p role="status" style={{color:ivrNotice.startsWith('IVR and')?'#34d399':'#fca5a5',fontSize:12,marginTop:12}}>{ivrNotice}</p>}
        </>}
      </section>}

      {tab==='sms' && <div style={{...S.card,overflow:'hidden'}}>
        <div style={{padding:'14px 16px',borderBottom:'1px solid rgba(99,102,241,.12)',display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}>
          <div><div style={{fontSize:14,fontWeight:900,color:'#fff'}}>RomyLabs SMS</div><div style={{fontSize:10,color:'#64748b',marginTop:2}}>Send and receive texts on (561) 420-6999</div></div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap',justifyContent:'flex-end'}}>
            <button onClick={()=>setBulkSmsOpen(v=>!v)} style={{...S.btn('primary'),padding:'6px 10px',fontSize:11}}>Send to multiple</button>
            <button onClick={syncSmsWithProvider} style={{...S.btn('ghost'),padding:'6px 10px',fontSize:11}}>Sync with SignalWire</button>
            <button onClick={()=>loadSms()} style={{...S.btn('ghost'),padding:'6px 10px',fontSize:11}}>Refresh</button>
          </div>
        </div>
        {smsSyncNote&&<div role="status" style={{padding:'8px 16px',fontSize:11,color:'#94a3b8',borderBottom:'1px solid rgba(99,102,241,.12)'}}>{smsSyncNote}</div>}
        {bulkSmsOpen&&<RomyLabsBulkSms onClose={()=>setBulkSmsOpen(false)} onSent={()=>loadSms(true)} />}
        <div className="rl-sms-grid" style={{display:'grid',gridTemplateColumns:'310px minmax(0,1fr)',minHeight:520}}>
          <div style={{borderRight:'1px solid rgba(99,102,241,.12)',background:'rgba(255,255,255,.015)'}}>
            <div style={{padding:10,borderBottom:'1px solid rgba(99,102,241,.08)'}}>
              <button onClick={()=>{setSelectedSmsPhone('');setSmsPhone('');setSmsBody('')}} style={{...S.btn('primary'),width:'100%',fontSize:11}}>+ New Message</button>
            </div>
            {smsLoading?<Spinner/>:smsThreads.length===0?<div style={{padding:24,textAlign:'center',color:'#475569',fontSize:11}}>No RomyLabs text conversations yet.</div>:smsThreads.map(t=><button key={t.key} onClick={()=>selectSmsThread(t)} style={{width:'100%',border:'none',borderBottom:'1px solid rgba(99,102,241,.07)',background:selectedSmsPhone===t.key?'rgba(99,102,241,.10)':'transparent',padding:'12px 13px',textAlign:'left',cursor:'pointer'}}>
              <div style={{display:'flex',alignItems:'center',gap:8}}><div style={{flex:1,minWidth:0}}><div style={{fontSize:12,fontWeight:800,color:'#e2e8f0'}}>{t.name||smsFmt(t.phone)}</div><div style={{fontSize:9,color:'#475569',marginTop:2}}>{smsFmt(t.phone)} · {t.lastAt?new Date(t.lastAt).toLocaleDateString():'—'}</div></div>{t.unread>0&&<span style={{background:'#ef4444',color:'#fff',fontSize:9,fontWeight:800,borderRadius:999,padding:'2px 6px'}}>{t.unread}</span>}</div>
              <div style={{fontSize:10,color:'#64748b',marginTop:6,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{t.lastBody||'Attachment'}</div>
            </button>)}
          </div>
          <div style={{display:'flex',flexDirection:'column',minWidth:0}}>
            <div style={{padding:'12px 14px',borderBottom:'1px solid rgba(99,102,241,.08)',display:'flex',alignItems:'center',gap:8}}>
              <input value={smsPhone} onChange={e=>{setSmsPhone(e.target.value);setSelectedSmsPhone(smsNorm(e.target.value))}} placeholder="Recipient phone number" inputMode="tel" style={{flex:1,minWidth:0,background:'#0d0c1a',color:'#e2e8f0',border:'1px solid rgba(99,102,241,.24)',borderRadius:8,padding:'9px 11px',fontSize:12}}/>
              {smsNorm(smsPhone).length===10&&<button disabled={relayStatus!=='ready'||calling} onClick={()=>callBack(smsPhone,selectedThread?.name||smsPhone)} style={{...S.btn('ghost'),fontSize:10,padding:'7px 10px'}}>📞 Call</button>}
            </div>
            <div style={{flex:1,padding:14,overflowY:'auto',maxHeight:390}}>
              {selectedMessages.length===0?<div style={{height:'100%',display:'grid',placeItems:'center',color:'#475569',fontSize:12}}>Start a new RomyLabs text conversation.</div>:selectedMessages.map(m=><div key={m.id} style={{display:'flex',justifyContent:m.direction==='outbound'?'flex-end':'flex-start',marginBottom:9}}>
                <div style={{maxWidth:'78%',padding:'9px 11px',borderRadius:m.direction==='outbound'?'12px 12px 3px 12px':'12px 12px 12px 3px',background:m.direction==='outbound'?'rgba(99,102,241,.25)':'rgba(255,255,255,.06)',border:'1px solid rgba(99,102,241,.10)'}}>
                  <div style={{fontSize:12,color:'#e2e8f0',whiteSpace:'pre-wrap',lineHeight:1.5}}>{m.body||'(attachment)'}</div>
                  {Array.isArray(m.media)&&m.media.length>0&&<div style={{marginTop:6,fontSize:10,color:'#818cf8'}}>{m.media.length} attachment{m.media.length===1?'':'s'}</div>}
                  <div style={{fontSize:8,color:'#475569',marginTop:5,textAlign:'right'}}>{m.created_at?new Date(m.created_at).toLocaleString():'—'}{m.status?` · ${m.status}`:''}</div>
                </div>
              </div>)}
            </div>
            <div style={{padding:12,borderTop:'1px solid rgba(99,102,241,.08)'}}>
              <textarea value={smsBody} onChange={e=>setSmsBody(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendSms()}}} placeholder="Write a RomyLabs text…  Enter to send, Shift+Enter for a new line" rows={3} style={{width:'100%',boxSizing:'border-box',background:'#0d0c1a',color:'#e2e8f0',border:'1px solid rgba(99,102,241,.24)',borderRadius:9,padding:'10px 12px',fontSize:12,resize:'vertical'}}/>
              <div style={{display:'flex',alignItems:'center',gap:10,marginTop:8}}><div style={{fontSize:10,color:smsToast==='Sent'?'#10b981':'#ef4444',flex:1}}>{smsToast}</div><span style={{fontSize:9,color:'#475569'}}>{smsBody.length}/1600</span><button onClick={sendSms} disabled={smsSending||smsNorm(smsPhone).length!==10||!smsBody.trim()||smsBody.length>1600} style={{...S.btn('primary'),padding:'8px 14px',fontSize:11,opacity:smsSending||smsNorm(smsPhone).length!==10||!smsBody.trim()?0.5:1}}>{smsSending?'Sending…':'Send SMS'}</button></div>
            </div>
          </div>
        </div>
      </div>}

      {tab==='voicemail' && <div style={{...S.card}}>
        <div style={{padding:'14px 16px',borderBottom:'1px solid rgba(99,102,241,.12)',display:'flex',alignItems:'center',justifyContent:'space-between'}}><div><div style={{fontSize:14,fontWeight:900,color:'#fff'}}>Voicemail</div><div style={{fontSize:10,color:'#64748b'}}>RomyLabs messages only</div></div><button onClick={loadVoicemails} style={{...S.btn('ghost'),padding:'6px 10px',fontSize:11}}>Refresh</button></div>
        {vmLoading?<Spinner/>:voicemails.length===0?<div style={{padding:30,textAlign:'center',color:'#475569',fontSize:12}}>No RomyLabs voicemails yet.</div>:voicemails.map((vm,i)=><div key={vm.id} style={{padding:'13px 16px',borderBottom:i<voicemails.length-1?'1px solid rgba(99,102,241,.08)':'none',background:vm.is_read?'transparent':'rgba(99,102,241,.06)'}}>
          <div style={{display:'flex',alignItems:'center',gap:12}}><div style={{width:32,height:32,borderRadius:10,display:'grid',placeItems:'center',background:'rgba(99,102,241,.12)'}}>📵</div><div style={{flex:1}}><div style={{fontSize:13,fontWeight:800,color:'#e2e8f0'}}>{vm.from_number||'Unknown caller'}</div><div style={{fontSize:10,color:'#64748b'}}>{vm.created_at?new Date(vm.created_at).toLocaleString():'—'}{vm.duration_seconds?` · ${vm.duration_seconds}s`:''}</div></div>
          <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{vm.from_number&&<button onClick={()=>callBack(vm.from_number,'Voicemail Callback')} style={{...S.btn('ghost'),fontSize:10,padding:'5px 9px'}}>Call Back</button>}{!vm.is_read&&<button onClick={()=>markVoicemailRead(vm.id)} style={{...S.btn('ghost'),fontSize:10,padding:'5px 9px'}}>Mark read</button>}<button onClick={()=>deleteVoicemail(vm.id)} style={{...S.btn('danger'),fontSize:10,padding:'5px 9px'}}>Delete</button></div></div>
          {vm.recording_url&&<audio controls src={vm.recording_url} onPlay={()=>!vm.is_read&&markVoicemailRead(vm.id)} style={{width:'100%',height:30,marginTop:10}}/>}
          <div style={{marginTop:8,padding:'9px 11px',borderRadius:8,background:'rgba(255,255,255,.025)',fontSize:11,color:vm.transcript?'#94a3b8':'#475569',whiteSpace:'pre-wrap'}}>{vm.transcript||(`Transcription: ${vm.transcription_status||'pending'}`)}</div>
        </div>)}
      </div>}

      {tab==='recordings' && <RomyLabsCallDetails />}

      <div style={{marginTop:16,fontSize:10,color:'#475569',lineHeight:1.6}}>RomyLabs main line: (561) 420-6999 · Business hours Monday–Friday, 9:00 AM–6:00 PM Eastern.</div>
    </div>
  )
}

// ── Overview ─────────────────────────────────────────────────────────────────
function Overview() {
  const [stats, setStats] = useState(null)
  const [initialMetricsPending, setInitialMetricsPending] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [metricsWarnings, setMetricsWarnings] = useState([])
  const [refreshingMetrics, setRefreshingMetrics] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [lastManualRefresh, setLastManualRefresh] = useState(null)
  const [externalMetrics, setExternalMetrics] = useState({ active_staff:0, active_clients:0, active_leads:0, storage_bytes:0 })
  const [sortConfig, setSortConfig] = useState({ key:'portfolio_order', direction:'asc' })
  const [collapsedProducts, setCollapsedProducts] = useState(() => new Set())
  const navigate = useNavigate()
  const { user } = useApp()

  useEffect(() => {
    if (!user) return
    let cancelled=false
    ;(async()=>{
      try {
        const directoryPromise = !platformOfficeRowsCache ? fetchPlatformOfficeDirectory() : null
        if (directoryPromise) {
          const directory = await loadPlatformOfficeRowsFresh({directoryOnly:true,directoryPromise})
          if (cancelled) return
          setStats(directory.rows)
          setMetricsWarnings(directory.warnings)
        }
        const { rows, warnings, externalMetrics: productMetrics } = await loadPlatformOfficeRows(false,directoryPromise)
        if(cancelled) return
        setStats(rows)
        setExternalMetrics(productMetrics)
        setMetricsWarnings(warnings || [])
        // Partial external metrics failures must not present as a fatal Overview error
        // because the central RomyLabs registry remains the office-directory fallback.
        setLoadError('')
      } catch(error) {
        if(cancelled) return
        setStats(current => current || [])
        setMetricsWarnings(current => [...current.filter(w => !w.startsWith('Live CRM metrics are being refreshed')), 'Live CRM metrics unavailable: ' + (error?.message || 'refresh failed')])
        setLoadError(error?.message || 'Unable to load platform offices')
      } finally {
        if (!cancelled) setInitialMetricsPending(false)
      }
    })()
    return()=>{cancelled=true}
  }, [user])

  const refreshAllMetrics = async () => {
    if (refreshingMetrics || initialMetricsPending) return
    setRefreshingMetrics(true)
    setRefreshError('')
    try {
      // Bypass only the in-memory Overview cache; use the existing hub/billing/
      // directory reads and never create an extra background polling process.
      const { rows, warnings, externalMetrics: nextExternalMetrics } = await loadPlatformOfficeRows(true)
      if (warnings?.length) {
        setRefreshError('Some CRM metrics could not be refreshed: ' + warnings.join('; '))
      }
      setStats(rows)
      setExternalMetrics(nextExternalMetrics)
      setMetricsWarnings(warnings || [])
      setLoadError('')
      setLastManualRefresh(new Date())
    } catch (error) {
      // Keep previously displayed figures instead of replacing them with zero.
      setRefreshError(error?.message || 'Refresh failed; previous values retained')
    } finally {
      setRefreshingMetrics(false)
    }
  }

  // Keep TaxRes-family office usage live without rerunning the expensive portfolio
  // loader or writing anything back to Supabase. The already-bounded metrics cache
  // is the realtime bus. Central directory/billing values are read only when the
  // TaxRes aggregate cache changes, at most once per coalesced refresh window.
  useEffect(() => {
    if (!user) return

    const taxResOfficeByProduct = {
      tax_case_review:'Tax Case Review',
      nashville:'Nashville Tax Solutions',
      demo:'Tax Res CRM Demo',
    }
    const finiteOr = (value, fallback) => {
      if (value === null || value === undefined || value === '') return fallback
      const n = Number(value)
      return Number.isFinite(n) ? n : fallback
    }
    let directoryTimer = null
    let directoryRun = 0

    const refreshTaxResDirectory = () => {
      if (directoryTimer) clearTimeout(directoryTimer)
      directoryTimer = setTimeout(async () => {
        const run = ++directoryRun
        const [overviewRes, billingRes] = await Promise.all([
          supabase.rpc('admin_tenant_overview'),
          supabase.rpc('admin_romylabs_billing_totals'),
        ])
        if (run !== directoryRun) return

        const overviewById = new Map(
          (Array.isArray(overviewRes.data) ? overviewRes.data : []).map(row => [String(row.id), row])
        )
        const billingById = new Map(
          (Array.isArray(billingRes.data) ? billingRes.data : [])
            .filter(row => row.product_key === 'taxres_crm' && row.external_tenant_id)
            .map(row => [String(row.external_tenant_id), row])
        )

        setStats(current => Array.isArray(current) ? current.map(item => {
          if ((item.product || 'taxres_crm') !== 'taxres_crm' || item.counts_as_office === false) return item
          const directory = overviewById.get(String(item.id))
          const billing = billingById.get(String(item.id))
          if (!directory && !billing) return item
          const isNashville = String(item.firm_name || '').trim().toLowerCase() === 'nashville tax solutions'
          return {
            ...item,
            status:directory?.status ?? item.status,
            plan_tier:directory?.plan_tier ?? item.plan_tier,
            // Nashville staff comes from its separate live CRM project; never
            // overwrite that authoritative remote count with the central directory.
            employee_count:isNashville
              ? item.employee_count
              : finiteOr(directory?.employee_count, item.employee_count),
            client_count:isNashville
              ? item.client_count
              : finiteOr(directory?.client_count, item.client_count),
            lead_count:isNashville
              ? item.lead_count
              : finiteOr(directory?.lead_count, item.lead_count),
            billing_seats:finiteOr(
              billing?.seat_count ?? directory?.billing_seats,
              item.billing_seats
            ),
            effective_monthly:billing?.monthly_amount_cents == null
              ? item.effective_monthly
              : Number(billing.monthly_amount_cents || 0) / 100,
            total_collected:billing?.collected_cents == null
              ? item.total_collected
              : Number(billing.collected_cents || 0) / 100,
            transaction_count:billing?.payment_count == null
              ? item.transaction_count
              : Number(billing.payment_count || 0),
          }
        }) : current)
      }, 500)
    }

    const metricsChannel = supabase
      .channel('romylabs-overview-taxres-live')
      .on(
        'postgres_changes',
        { event:'*', schema:'public', table:'romylabs_metrics_cache' },
        (change) => {
          const row = change?.new || {}
          const productKey = String(row.product_key || '')
          const payload = row.payload || {}

          if (productKey === 'taxres_crm') {
            refreshTaxResDirectory()
            return
          }

          const officeName = taxResOfficeByProduct[productKey]
          if (!officeName || payload?.ok === false) return
          const metrics = payload.metrics || {}
          const office = Array.isArray(payload.offices) ? (payload.offices[0] || {}) : {}

          setStats(current => Array.isArray(current) ? current.map(item => {
            if (String(item.firm_name || '').trim().toLowerCase() !== officeName.toLowerCase()) return item
            return {
              ...item,
              employee_count:finiteOr(
                office.employee_count ?? office.active_staff ?? office.staff_count ??
                metrics.active_staff ?? metrics.active_users,
                item.employee_count
              ),
              client_count:finiteOr(
                office.client_count ?? office.total_clients ?? office.active_clients ??
                metrics.total_clients ?? metrics.active_clients,
                item.client_count
              ),
              lead_count:finiteOr(
                office.lead_count ?? office.total_leads ?? office.active_leads ??
                metrics.total_leads ?? metrics.active_leads,
                item.lead_count
              ),
              cases_count:finiteOr(
                office.open_jobs ?? office.job_count ?? office.active_cases ??
                metrics.open_jobs ?? metrics.active_cases,
                item.cases_count
              ),
              tasks_count:finiteOr(
                office.pending_tasks ?? metrics.pending_tasks,
                item.tasks_count
              ),
              storage_bytes:finiteOr(
                office.storage_bytes ?? metrics.storage_bytes,
                item.storage_bytes
              ),
              status:office.is_active === false ? 'inactive' : item.status,
              last_activity:
                office.last_activity ??
                metrics.last_activity ??
                payload.recent_activity?.[0]?.at ??
                payload.recent_activity?.[0]?.ts ??
                item.last_activity ??
                null,
            }
          }) : current)
        },
      )
      .subscribe()

    return () => {
      if (directoryTimer) clearTimeout(directoryTimer)
      directoryRun += 1
      supabase.removeChannel(metricsChannel)
    }
  }, [user])

  const operatingStats = (stats||[]).filter(r => r.counts_as_office !== false)
  const totalMRR     = operatingStats.reduce((s,r) => s+Number(r.effective_monthly||0), 0)
  const activeOff    = operatingStats.filter(r => r.status==='active').length
  const effectiveSeatCount = row => {
    const purchased = Number(row?.billing_seats || 0)
    const active = Number(row?.employee_count || 0)
    return purchased > 0 ? purchased : active
  }
  const totalSeats   = operatingStats.reduce((s,r) => s + effectiveSeatCount(r), 0)
  const totalClients = operatingStats.reduce((s,r) => s+Number(r.client_count||0), 0) + externalMetrics.active_clients
  const totalLeads   = operatingStats.reduce((s,r) => s+Number(r.lead_count||0), 0) + externalMetrics.active_leads
  const totalStorage = operatingStats.reduce((s,r) => s+Number(r.storage_bytes||0), 0) + externalMetrics.storage_bytes
  const totalCollected = operatingStats.reduce((s,r) => s+Number(r.total_collected||0), 0)
  const totalTx        = operatingStats.reduce((s,r) => s+Number(r.transaction_count||0), 0)

  const SORT_COLUMNS = [
    { label:'Firm', key:'firm_name', type:'text' },
    { label:'Status', key:'status', type:'text' },
    { label:'Plan', key:'plan_tier', type:'text' },
    { label:'Seats / Staff', key:'seats_staff', type:'number' },
    { label:'Clients', key:'client_count', type:'number' },
    { label:'Cases', key:'cases_count', type:'number' },
    { label:'Transactions', key:'transaction_count', type:'number' },
    { label:'Storage', key:'storage_bytes', type:'number' },
    { label:'Collected', key:'total_collected', type:'number' },
    { label:'MRR', key:'effective_monthly', type:'number' },
    { label:'Last Activity', key:'last_activity', type:'date' },
  ]

  const sortValue = (row, key) => {
    if (key === 'seats_staff') return effectiveSeatCount(row)
    if (key === 'last_activity') return row.last_activity ? new Date(row.last_activity).getTime() : null
    return row[key] ?? null
  }

  const sortedStats = stats ? [...stats].sort((a,b) => {
    const familyOrder =
      Number(a.product_sort ?? 9999) - Number(b.product_sort ?? 9999) ||
      Number(a.row_sort ?? 9) - Number(b.row_sort ?? 9)
    if (familyOrder !== 0) return familyOrder
    if (sortConfig.key === 'portfolio_order') {
      return String(a.firm_name||'').localeCompare(String(b.firm_name||''), undefined, { numeric:true, sensitivity:'base' })
    }
    const av = sortValue(a, sortConfig.key)
    const bv = sortValue(b, sortConfig.key)
    if (av == null && bv == null) return String(a.firm_name||'').localeCompare(String(b.firm_name||''))
    if (av == null) return 1
    if (bv == null) return -1
    const column = SORT_COLUMNS.find(col => col.key === sortConfig.key)
    const comparison = column?.type === 'text'
      ? String(av).localeCompare(String(bv), undefined, { numeric:true, sensitivity:'base' })
      : Number(av) - Number(bv)
    if (comparison === 0) return String(a.firm_name||'').localeCompare(String(b.firm_name||''))
    return sortConfig.direction === 'asc' ? comparison : -comparison
  }) : null

  const toggleProduct = product => {
    setCollapsedProducts(current => {
      const next = new Set(current)
      if (next.has(product)) next.delete(product)
      else next.add(product)
      return next
    })
  }

  const toggleSort = key => {
    setSortConfig(current => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }))
  }

  const openOverviewRow = row => {
    if (row.is_product_main) {
      toggleProduct(row.product)
      return
    }
    navigate(`/crm-admin/offices/${row.id}`)
  }

  const h = new Date().getHours()

  const KPI = [
    { label:'Monthly Recurring', val: `$${totalMRR.toLocaleString('en-US',{maximumFractionDigits:0})}`, sub:'MRR', color:'#10b981' },
    { label:'Active Offices',    val: activeOff, sub:`${operatingStats.length} total`, color:'#6366f1' },
    { label:'Total Seats',       val: initialMetricsPending ? '…' : totalSeats, sub:'across all firms', color:'#f59e0b' },
    { label:'Total Clients',     val: initialMetricsPending ? '…' : totalClients.toLocaleString(), sub:initialMetricsPending ? 'Refreshing CRM metrics' : `${totalLeads} leads`, color:'#0ea5e9' },
    { label:'Storage Used',      val: initialMetricsPending ? '…' : fmtBytes(totalStorage), sub:'documents', color:'#8b5cf6' },
    { label:'Total Collected',    val: `$${totalCollected.toLocaleString('en-US',{maximumFractionDigits:0})}`, sub:`${totalTx.toLocaleString()} transactions`, color:'#10b981' },
  ]

  return (
    <div style={{ padding:'32px 36px', width:'100%', maxWidth:'none', minWidth:0, boxSizing:'border-box' }}>
      <div style={{ marginBottom:28 }}>
        <img src="/romylabs-logo.png" alt="RomyLabs"
          style={{ height:44, objectFit:'contain', display:'block', marginBottom:16 }}
          onError={e=>{e.target.style.display='none'}} />
        <div style={{ fontSize:26, fontWeight:800, color:'#fff', marginBottom:4 }}>
          {h<12?'Good morning':h<17?'Good afternoon':'Good evening'}, Romy 👋
        </div>
        <div style={{ fontSize:14, color:'#475569' }}>RomyLabs Platform — {operatingStats.length} offices</div>
      </div>

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(170px,1fr))', gap:14, marginBottom:32 }}>
        {KPI.map(k => (
          <div key={k.label} style={{ ...S.card, padding:'20px 18px' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, marginBottom:8 }}>
              <div style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em' }}>{k.label}</div>
              {k.label === 'Storage Used' && <button type="button" onClick={refreshAllMetrics} disabled={refreshingMetrics || initialMetricsPending || stats===null} title="Refresh all CRM metrics now" aria-label="Refresh all CRM metrics" style={{ border:'1px solid rgba(139,92,246,.3)', background:'rgba(139,92,246,.08)', color:'#c4b5fd', borderRadius:7, padding:'4px 7px', fontSize:11, cursor:refreshingMetrics?'wait':'pointer', opacity:refreshingMetrics?.6:1 }}>{refreshingMetrics ? 'Refreshing…' : '↻ Refresh'}</button>}
            </div>
            <div style={{ fontSize:28, fontWeight:900, color:k.color, lineHeight:1 }}>{stats===null?'…':k.val}</div>
            <div style={{ fontSize:11, color:'#475569', marginTop:4 }}>{k.sub}</div>
            {k.label === 'Storage Used' && lastManualRefresh && <div style={{ fontSize:10, color:'#64748b', marginTop:4 }}>Refreshed {lastManualRefresh.toLocaleTimeString()}</div>}
            {k.label === 'Storage Used' && refreshError && <div role="status" style={{ fontSize:10, color:'#fbbf24', marginTop:6 }}>{refreshError}</div>}
          </div>
        ))}
      </div>

      {metricsWarnings.length>0 && <div role="status" style={{padding:'12px 15px',marginBottom:14,borderRadius:10,background:'rgba(245,158,11,.075)',border:'1px solid rgba(245,158,11,.22)',color:'#fbbf24',fontSize:12,lineHeight:1.65}}>
        <strong>Some CRM metrics are unavailable.</strong> Unknown counts are not zero. {metricsWarnings.join('; ')}
      </div>}
      {loadError && <div style={{padding:14,borderRadius:10,background:'rgba(239,68,68,.1)',border:'1px solid rgba(239,68,68,.25)',color:'#fca5a5',marginBottom:16}}>Unable to load platform offices: {loadError}</div>}
      <div style={{ fontSize:12, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:12 }}>All Offices</div>
      <div style={{ ...S.card, overflowX:'auto', overflowY:'hidden', WebkitOverflowScrolling:'touch' }}>
        <table style={{ width:'100%', minWidth:1180, borderCollapse:'separate', borderSpacing:0, fontSize:13 }}>
          <thead>
            <tr>
              {SORT_COLUMNS.map(column => {
                const active = sortConfig.key === column.key
                return (
                  <th key={column.key} style={{ ...S.th, whiteSpace:'nowrap' }}>
                    <button
                      type="button"
                      onClick={()=>toggleSort(column.key)}
                      aria-label={`Sort by ${column.label} ${active && sortConfig.direction === 'asc' ? 'descending' : 'ascending'}`}
                      style={{
                        padding:0,border:'none',background:'transparent',color:active?'#cbd5e1':'#475569',
                        font:'inherit',fontWeight:700,textTransform:'inherit',letterSpacing:'inherit',
                        cursor:'pointer',display:'inline-flex',alignItems:'center',gap:5,whiteSpace:'nowrap'
                      }}>
                      {column.label}
                      <span aria-hidden="true" style={{fontSize:9,color:active?'#a5b4fc':'#334155'}}>
                        {active ? (sortConfig.direction === 'asc' ? '▲' : '▼') : '↕'}
                      </span>
                    </button>
                  </th>
                )
              })}
              <th key="actions" style={{
                ...S.th,whiteSpace:'nowrap',position:'sticky',right:0,zIndex:3,
                background:'#171625',boxShadow:'-8px 0 12px rgba(8,7,20,.35)',minWidth:90,
              }} />
            </tr>
          </thead>
          <tbody>
            {!stats ? <tr><td colSpan={12}><Spinner /></td></tr> :
            sortedStats.map(r => (r.is_product_main || !collapsedProducts.has(crmFamilyKey(r.product)) ? (
              <tr key={r.id} style={{ cursor:'pointer', background:r.is_product_main?'rgba(99,102,241,.055)':'transparent' }} onClick={() => { if (!r.is_product_main) openOverviewRow(r) }}>
                <td style={{ ...S.td, color:'#e2e8f0', fontWeight:600 }}>
                  {r.brand_color && <span style={{ display:'inline-block',width:8,height:8,borderRadius:'50%',background:r.brand_color,marginRight:8 }}/>}
                  <span style={{ marginLeft:r.is_product_main?0:14 }}>
                    {r.is_product_main ? <button type="button" aria-expanded={!collapsedProducts.has(r.product)} aria-label={`${collapsedProducts.has(r.product) ? 'Expand' : 'Collapse'} ${r.firm_name} offices`} onClick={() => toggleProduct(r.product)} style={{border:0,background:'transparent',color:'inherit',font:'inherit',fontWeight:'inherit',cursor:'pointer',padding:'6px 0',textAlign:'left'}}><span aria-hidden="true" style={{display:'inline-block',width:16,color:'#94a3b8',fontSize:12}}>{collapsedProducts.has(r.product) ? '▸' : '▾'}</span>{r.firm_name}</button> : `↳ ${r.firm_name}`}
                  </span>
                  {r.metrics_cache_stale && <span title={`Cached usage last synchronized ${new Date(r.metrics_cache_updated_at).toLocaleString()}; verify current CRM reporting`} style={{marginLeft:9,fontSize:10,fontWeight:700,color:'#fbbf24'}}>⚠ Old sync</span>}
                </td>
                <td style={S.td}><span style={S.badge(STATUS_COLOR[r.status]||'#64748b')}>{r.status}</span></td>
                <td style={S.td}><span style={S.badge(TIER_COLOR[r.plan_tier]||'#64748b')}>{r.plan_tier||'—'}</span></td>
                <td style={{ ...S.td, color:'#94a3b8' }}>{(() => {
                  const staff = r.employee_count == null ? null : Number(r.employee_count)
                  const purchased = r.billing_seats == null ? null : Number(r.billing_seats)
                  const seats = purchased ?? staff
                  const coverage = r.is_product_main ? r.metric_coverage?.employee_count : null
                  const partial = coverage && coverage.known < coverage.total
                  return seats == null && staff == null ? '—'
                    : `${seats==null?'—':seats.toLocaleString()} / ${staff == null ? '—' : staff.toLocaleString()}${partial?' (partial)':''}`
                })()}</td>
                <td style={{ ...S.td, color:'#94a3b8' }}>{r.client_count == null ? '—' : `${Number(r.client_count).toLocaleString()}${r.is_product_main && r.metric_coverage?.client_count?.known < r.metric_coverage?.client_count?.total ? ' (partial)' : ''}`}</td>
                <td style={{ ...S.td, color:'#94a3b8' }}>{r.cases_count == null ? '—' : Number(r.cases_count).toLocaleString()}</td>
                <td style={{ ...S.td, color:'#94a3b8' }}>{r.transaction_count == null ? '—' : Number(r.transaction_count).toLocaleString()}</td>
                <td style={{ ...S.td, color:'#94a3b8' }}>{r.storage_bytes == null ? '—' : fmtBytes(r.storage_bytes)}</td>
                <td style={{ ...S.td, color:'#10b981', fontWeight:600 }}>{r.total_collected == null ? '—' : `$${Number(r.total_collected).toLocaleString('en-US',{maximumFractionDigits:0})}`}</td>
                <td style={{ ...S.td, color:'#10b981', fontWeight:700 }}>
                  {r.effective_monthly!=null ? `${Number(r.effective_monthly).toFixed(0)}/mo` : '—'}
                </td>
                <td style={{ ...S.td, color:'#475569' }}>{fmtAgo(r.last_activity)}</td>
                <td style={{
                  ...S.td,
                  position:'sticky', right:0, zIndex:2,
                  background:'#12111f',
                  boxShadow:'-8px 0 12px rgba(8,7,20,.35)',
                  whiteSpace:'nowrap',
                }}>
                  <button onClick={e=>{e.stopPropagation();openOverviewRow(r)}}
                    style={{ ...S.btn('ghost'), padding:'5px 12px', fontSize:11 }}>View →</button>
                </td>
              </tr>
            ) : null))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ArcvenaOfficePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const officeId = String(id || '').replace(/^arcvena:/, '')
  const [office,setOffice] = useState(null)
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')

  useEffect(() => {
    let cancelled=false
    ;(async()=>{
      setLoading(true); setError('')
      const {data,error:invokeError}=await supabase.functions.invoke('hub-proxy',{body:{product:'arcvena'}})
      if(cancelled) return
      if(invokeError || data?.ok===false){
        setError(invokeError?.message || data?.error || 'Unable to load Arcvena office')
        setLoading(false)
        return
      }
      const match=(data?.offices||[]).find(o=>String(o.id)===officeId)
      if(!match){ setError('Arcvena office not found'); setLoading(false); return }
      setOffice(match); setLoading(false)
    })()
    return()=>{cancelled=true}
  },[officeId])

  if(loading) return <Spinner/>
  if(error) return <div style={{padding:32}}><button onClick={()=>navigate('/crm-admin/offices')} style={S.btn('ghost')}>← Offices</button><div style={{marginTop:18,color:'#fca5a5'}}>{error}</div></div>

  const kv=[['Product','Arcvena'],['Status',office.status||'active'],['Office ID',office.id],['Created',office.since?fmtDate(office.since):'—']]
  return (
    <div style={{padding:'28px 36px',maxWidth:1100}}>
      <button onClick={()=>navigate('/crm-admin/offices')} style={{...S.btn('ghost'),marginBottom:18}}>← All Offices</button>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:16,marginBottom:22}}>
        <div>
          <div style={{fontSize:11,color:'#8b5cf6',fontWeight:800,textTransform:'uppercase',letterSpacing:'.08em',marginBottom:5}}>Arcvena Office</div>
          <div style={{fontSize:28,fontWeight:900,color:'#fff'}}>{office.name||'Arcvena Office'}</div>
          <div style={{fontSize:13,color:'#64748b',marginTop:4}}>You are inside this office only.</div>
        </div>
        <button onClick={()=>window.open('https://app.arcvena.com/','_blank','noopener,noreferrer')} style={S.btn('primary')}>Open Arcvena CRM ↗</button>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginBottom:22}}>
        {kv.map(([label,value])=><div key={label} style={{...S.card,padding:'16px 18px'}}><div style={{fontSize:10,fontWeight:800,color:'#475569',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:6}}>{label}</div><div style={{fontSize:14,fontWeight:700,color:'#e2e8f0',wordBreak:'break-word'}}>{String(value??'—')}</div></div>)}
      </div>
      <UniversalOfficeESign
        supabase={supabase}
        productKey="arcvena"
        externalOfficeId={office.id}
        firmName={office.name||'Arcvena Office'}
        contactName=""
        contactEmail=""
        seats={null}
        monthlyAmount={null}
      />
    </div>
  )
}

function ExternalProductOfficePage({ productKey }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const officeId = String(id || '').replace(new RegExp(`^${productKey}:`), '')
  const [cfg,setCfg] = useState(
    EXTERNAL_OFFICE_PRODUCTS[productKey] || {
      label:productKey,
      color:'#6366f1',
      appUrl:null,
    }
  )
  const [office,setOffice] = useState(null)
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const [tab,setTab] = useState('Overview')
  const [billing,setBilling] = useState(null)
  const [metrics,setMetrics] = useState({})

  useEffect(() => {
    let cancelled=false
    supabase.from('romylabs_products')
      .select('product_id,name,accent_color,app_url')
      .eq('product_id', productKey)
      .limit(1)
      .maybeSingle()
      .then(({data}) => {
        if(cancelled || !data) return
        setCfg({
          label:data.name || productKey,
          color:data.accent_color || '#6366f1',
          appUrl:data.app_url || EXTERNAL_OFFICE_PRODUCTS[productKey]?.appUrl || null,
        })
      })
    return()=>{cancelled=true}
  },[productKey])

  useEffect(() => {
    let cancelled=false
    ;(async()=>{
      setLoading(true); setError('')
      // Resolve both sources independently. The product metrics feed owns current
      // operational status/counts; the central registry stores signed-sale and
      // office contact details. A successful metrics call can still omit those
      // fields, so never return early before enriching the matching office.
      const [metricsResult, registryResult, billingResult] = await Promise.all([
        supabase.functions.invoke('hub-proxy',{body:{product:productKey}}),
        supabase.rpc('admin_romylabs_office_registry'),
        supabase.rpc('admin_romylabs_billing_totals'),
      ])
      if(cancelled) return
      const {data,error:invokeError}=metricsResult
      const {data:registryRows,error:registryError}=registryResult
      const {data:billingRows}=billingResult
      setMetrics(data?.metrics || {})
      const account=(Array.isArray(billingRows)?billingRows:[]).find(b=>String(b.external_tenant_id)===officeId && (b.product_key===productKey || (productKey==='nashville'&&b.product_key==='taxres_crm')))
      setBilling(account||null)
      const offices=Array.isArray(data?.offices)?data.offices:[]
      const liveMatch=offices.find(o=>String(o.id)===officeId)
      // Nashville is isolated in its own database, but some historical
      // central office registry entries use the 'taxres_crm' product key.
      const registryMatch=(Array.isArray(registryRows)?registryRows:[]).find(r=>
        String(r.external_office_id)===officeId &&
        (r.product_key===productKey || (productKey==='nashville' && r.product_key==='taxres_crm'))
      )
      if(liveMatch || registryMatch){
        const registered=registryMatch ? {
          id:registryMatch.external_office_id,
          name:registryMatch.firm_name,
          status:registryMatch.status,
          is_active:!['inactive','suspended','cancelled'].includes(String(registryMatch.status||'').toLowerCase()),
          since:registryMatch.created_at,
          tenant_code:registryMatch.metadata?.tenant_code || null,
          primary_contact_name:registryMatch.primary_contact_name || null,
          primary_contact_email:registryMatch.primary_contact_email || null,
          phone:registryMatch.primary_contact_phone || null,
          mrr:registryMatch.monthly_amount,
          seats:registryMatch.seats,
        } : {}
        // Live fields override only when supplied. An absent metric never
        // deletes a known contact/contract field from the office registry.
        const merged={...registered}
        if(liveMatch) for(const [key,value] of Object.entries(liveMatch)){
          if(value!==null && value!==undefined && value!=='')merged[key]=value
        }
        // Live status is authoritative. Do not let an old cancelled registry
        // value silently override an active Nashville CRM.
        if(liveMatch && typeof liveMatch.is_active==='boolean'){
          merged.status=liveMatch.is_active?'active':'inactive'
          merged.is_active=liveMatch.is_active
        }
        setOffice(merged)
        setLoading(false)
        return
      }

      setError(
        invokeError?.message ||
        registryError?.message ||
        data?.error ||
        `${cfg.label} office not found`
      )
      setLoading(false)
    })()
    return()=>{cancelled=true}
  },[officeId,productKey,cfg.label])

  if(loading) return <Spinner/>
  if(error) return <div style={{padding:32}}><button onClick={()=>navigate('/crm-admin/offices')} style={S.btn('ghost')}>← Offices</button><div style={{marginTop:18,color:'#fca5a5'}}>{error}</div></div>


  // Keep the same visual structure as the native TaxRes office details, even
  // when operational metrics come from a separate Supabase project.
  const n=(...values)=>{const v=values.find(x=>x!==null&&x!==undefined&&Number.isFinite(Number(x)));return v===undefined?'—':Number(v).toLocaleString()}
  const taxresFamily=productKey==='nashville'||productKey==='taxres_crm'
  const labelColor={Employees:'#6366f1',Clients:'#0ea5e9',Leads:'#f59e0b',Storage:'#8b5cf6',Collected:'#10b981',Transactions:'#6366f1','Last Activity':'#10b981',MRR:'#10b981'}
  const amount=(cents)=>cents==null?'—':'$'+(Number(cents)/100).toLocaleString('en-US',{maximumFractionDigits:0})
  const mrr=billing?.monthly_amount_cents!=null?amount(billing.monthly_amount_cents)+'/mo':office.mrr!=null?'$'+Number(office.mrr).toLocaleString()+'/mo':'—'
  const kpis=[
    ['Employees',n(office.employee_count,office.active_staff,metrics.active_staff,metrics.active_users)],
    ['Clients',n(office.client_count,office.active_clients,metrics.total_clients,metrics.active_clients)],
    ['Leads',n(office.lead_count,office.active_leads,metrics.total_leads,metrics.active_leads)],
    ['Storage',office.storage_bytes!=null||metrics.storage_bytes!=null?fmtBytes(office.storage_bytes??metrics.storage_bytes):'—'],
    ['Collected',amount(billing?.collected_cents??office.collected_cents??metrics.collected_cents)],
    ['Transactions',n(office.transaction_count,billing?.payment_count,metrics.transaction_count)],
    ['Last Activity',office.last_activity||metrics.last_activity?fmtAgo(office.last_activity||metrics.last_activity):'—'],
    ['MRR',mrr],
  ]
  const tabs=['overview','employees','billing','actions','documents','notes']
  const detailRows=[
    ['Firm Name',office.name||cfg.label],
    ['Tenant Code',office.tenant_code||office.code||'—'],
    ['Plan',office.plan_tier||office.plan||'—'],
    ['Status',office.status||(office.is_active===false?'inactive':'active')],
    ['Contact',office.primary_contact_name||office.contact_name||'—'],
    ['Email',office.primary_contact_email||office.email||'—'],
    ['Phone',office.firm_phone||office.phone||'—'],
    ['Address',office.firm_address||office.address||'—'],
    ['Contract Start',office.contract_start_date?fmtDate(office.contract_start_date):'—'],
    ['Contract End',office.contract_end_date?fmtDate(office.contract_end_date):'—'],
    ['Notes',office.notes||'—'],
  ]
  const recentActions=Array.isArray(office.recent_actions)?office.recent_actions:[]
  const employees=Array.isArray(office.employees)?office.employees:[]
  return (
    <div style={{padding:'clamp(16px,3vw,32px)',maxWidth:1180,margin:'0 auto'}}>
      <div style={{display:'flex',alignItems:'center',gap:16,marginBottom:28}}>
        <button onClick={()=>navigate('/crm-admin/offices')} style={{...S.btn('ghost'),padding:'6px 12px',fontSize:12}}>← Back</button>
        <div style={{width:14,height:14,borderRadius:'50%',background:cfg.color||'#6366f1'}}/>
        <div style={{flex:1}}>
          <div style={{fontSize:22,fontWeight:800,color:'#fff'}}>{office.name||cfg.label}</div>
          <div style={{fontSize:12,color:'#475569'}}>{office.tenant_code||office.code||'—'} · Since {office.since?fmtDate(office.since):'—'} · {office.primary_contact_email||office.email||'—'}</div>
        </div>
        <span style={S.badge(STATUS_COLOR[office.status]||'#64748b')}>{office.status||'active'}</span>
        {cfg.appUrl&&<button onClick={()=>window.open(cfg.appUrl,'_blank','noopener,noreferrer')} style={{...S.btn('primary'),display:'flex',alignItems:'center',gap:6}}>🚀 Jump In</button>}
      </div>
      <div style={{display:'flex',gap:12,marginBottom:24,flexWrap:'wrap'}}>
        {kpis.map(([label,val])=><div key={label} style={{...S.card,padding:'12px 16px',flex:1,minWidth:110}}>
          <div style={{fontSize:9,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.06em'}}>{label}</div>
          <div style={{fontSize:18,fontWeight:800,color:labelColor[label],marginTop:2}}>{val}</div>
        </div>)}
      </div>
      <div style={{display:'flex',gap:2,marginBottom:20,borderBottom:'1px solid rgba(99,102,241,.15)'}}>
        {tabs.map(tb=><button key={tb} onClick={()=>setTab(tb)} style={{padding:'8px 18px',borderRadius:'8px 8px 0 0',border:'none',cursor:'pointer',fontSize:13,fontWeight:tab.toLowerCase()===tb?700:400,marginBottom:-1,background:tab.toLowerCase()===tb?'rgba(99,102,241,.15)':'transparent',color:tab.toLowerCase()===tb?'#a5b4fc':'#475569',borderBottom:tab.toLowerCase()===tb?'2px solid #6366f1':'2px solid transparent'}}>{tb.charAt(0).toUpperCase()+tb.slice(1)}</button>)}
      </div>
      {tab.toLowerCase()==='overview'&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,340px),1fr))',gap:16}}>
        <div style={{...S.card,padding:18}}>
          <div style={{fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:12}}>Firm Details</div>
          {detailRows.map(([k,v])=><div key={k} style={{display:'flex',gap:8,padding:'5px 0',borderBottom:'1px solid rgba(99,102,241,.07)',fontSize:13}}>
            <span style={{color:'#94a3b8',width:124,flexShrink:0}}>{k}</span><span style={{color:'#e2e8f0'}}>{v}</span>
          </div>)}
        </div>
        <div><div style={{...S.card,padding:18,marginBottom:16}}>
          <div style={{fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:12}}>Admin Actions</div>
          {recentActions.length===0?<div style={{color:'#94a3b8',fontSize:13,lineHeight:1.5}}>No recorded admin actions for this office.</div>:recentActions.slice(0,8).map((action,i)=><div key={action.id||i} style={{padding:'6px 0',borderBottom:'1px solid rgba(99,102,241,.07)',fontSize:12}}>
            <span style={{color:'#6366f1',fontWeight:600}}>{action.action||action.type}</span><span style={{color:'#475569'}}> · {action.created_at?fmtAgo(action.created_at):'—'}</span>
          </div>)}
        </div></div>
      </div>}
      {tab.toLowerCase()==='employees'&&<div style={S.card}>
        <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}><thead><tr>{['Name','Email','Role','Last Activity'].map(h=><th key={h} style={S.th}>{h}</th>)}</tr></thead>
        <tbody>{employees.map((e,i)=><tr key={e.id||i}><td style={{...S.td,color:'#e2e8f0',fontWeight:600}}>{e.name||'—'}</td><td style={S.td}>{e.email||'—'}</td><td style={S.td}>{e.role||e.access||'—'}</td><td style={S.td}>{e.last_activity?fmtAgo(e.last_activity):'—'}</td></tr>)}</tbody></table>
        {!employees.length&&<div style={{padding:20,fontSize:12,color:'#64748b'}}>Employee details are not provided by this office's metrics feed. {kpis[0][1]} employees reported.</div>}
      </div>}
      {tab.toLowerCase()==='billing'&&<div style={{maxWidth:480}}><div style={{...S.card,padding:20}}>
        <div style={{fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',marginBottom:16}}>Billing Settings</div>
        {[['Plan',office.plan_tier||office.plan||'—'],['Seats',n(billing?.seat_count)],['Monthly Rate',mrr],['Collected',amount(billing?.collected_cents)],['Payments',n(billing?.payment_count)]].map(([k,v])=><div key={k} style={{padding:'9px 0',borderBottom:'1px solid rgba(99,102,241,.07)',fontSize:13,color:'#e2e8f0'}}>{k}: {v}</div>)}
      </div></div>}
      {tab.toLowerCase()==='actions'&&<div style={{...S.card,padding:20}}>
        <div style={{fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',marginBottom:12}}>Admin Actions</div>
        {recentActions.length?recentActions.map((action,i)=><div key={action.id||i} style={{padding:8,color:'#94a3b8'}}>{action.action||action.type} · {action.created_at?fmtAgo(action.created_at):'—'}</div>):<div style={{color:'#64748b'}}>No admin action history available from the office feed.</div>}
      </div>}
      {tab.toLowerCase()==='documents'&&<UniversalOfficeESign supabase={supabase} productKey={taxresFamily?'taxres_crm':productKey} externalOfficeId={office.id} firmName={office.name||cfg.label} contactName={office.primary_contact_name||''} contactEmail={office.primary_contact_email||''} seats={billing?.seat_count??null} monthlyAmount={billing?.monthly_amount_cents!=null?Number(billing.monthly_amount_cents)/100:(office.mrr??null)}/>}
      {tab.toLowerCase()==='notes'&&<div style={{...S.card,padding:20,color:'#64748b',fontSize:13}}>No notes returned by this office's connected data feed. Existing office records have not been changed.</div>}
    </div>
  )
}

function OfficePageRouter(){
  const {id}=useParams()
  const raw=String(id||'')
  if(raw.startsWith('arcvena:')) return <ArcvenaOfficePage/>
  const separator=raw.indexOf(':')
  if(separator>0){
    const productKey=raw.slice(0,separator)
    if(productKey && productKey!=='taxres_crm') return <ExternalProductOfficePage productKey={productKey}/>
  }
  return <OfficePage/>
}

// ── Per-Office Deep Dive ─────────────────────────────────────────────────────
function OfficePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [tab, setTab] = useState('overview')
  const [toast, setToast] = useState(null)
  const [billing, setBilling] = useState({ per_seat_rate:'', monthly_rate:'', plan_tier:'', status:'', primary_contact_name:'', primary_contact_email:'', contract_start_date:'', contract_end_date:'', notes:'' })
  const [officePayments, setOfficePayments] = useState([])
  const [chargeAmount, setChargeAmount] = useState('')
  const [chargeNote, setChargeNote] = useState('')
  const [charging, setCharging] = useState(false)
  const [mercuryConfigured, setMercuryConfigured] = useState(false)
  const [impersonating, setImpersonating] = useState(false)
  const [offDocs, setOffDocs]     = useState([])
  const [docUploading, setDocUploading] = useState(false)
  const [officeNotes, setOfficeNotes] = useState([])
  const [noteType, setNoteType] = useState('General')
  const [noteText, setNoteText] = useState('')
  const [noteActivityAt, setNoteActivityAt] = useState(()=>new Date().toISOString().slice(0,16))
  const [noteFollowUpAt, setNoteFollowUpAt] = useState('')
  const [noteSaving, setNoteSaving] = useState(false)

  const toast_ = (msg, type='ok') => { setToast({msg,type}); setTimeout(()=>setToast(null),3500) }

  useEffect(() => {
    setLoadError(null)
    supabase.rpc('get_office_full', { p_tenant_id: id })
      .then(({ data:d, error }) => {
        if (error) { setLoadError(error.message); toast_(error.message,'error'); return }
        if (!d?.tenant) { setLoadError('Office data was not returned by get_office_full.'); return }
        setData(d)
        setBilling({
          per_seat_rate:        d.tenant.per_seat_rate||'',
          monthly_rate:         d.tenant.monthly_rate||'',
          plan_tier:            d.tenant.plan_tier||'',
          status:               d.tenant.status||'active',
          primary_contact_name: d.tenant.primary_contact_name||'',
          primary_contact_email:d.tenant.primary_contact_email||'',
          contract_start_date:  d.tenant.contract_start_date?.slice(0,10)||'',
          contract_end_date:    d.tenant.contract_end_date?.slice(0,10)||'',
          notes:                d.tenant.notes||'',
        })
        // Load office documents
        supabase.from('office_documents').select('*').eq('tenant_id', id).order('created_at', { ascending: false })
          .then(({ data: docs }) => setOffDocs(docs || []))
        supabase.from('romylabs_office_notes').select('*').eq('tenant_id', id).order('activity_at', { ascending: false }).order('created_at', { ascending: false })
          .then(({ data: notes, error: notesError }) => {
            if (notesError) console.error('Could not load office notes:', notesError)
            setOfficeNotes(notes || [])
          })
      })
  }, [id])

  async function handleImpersonate() {
    setImpersonating(true)
    const { data: token, error } = await supabase.rpc('create_impersonation_token', { p_tenant_id: id })
    setImpersonating(false)
    if (error) { toast_(error.message,'error'); return }
    // Open the CRM in a new tab with the impersonation token in the URL
    // The CRM reads this token on load and sets the tenant context
    const url = `${window.location.origin}/impersonate?admin_token=${token}`
    window.open(url, '_blank')
    toast_(`✅ Jumping into ${data?.tenant?.firm_name} — token valid 15 min`)
  }

  async function saveBilling() {
    // Save billing fields via RPC
    const { error } = await supabase.rpc('update_office_billing', {
      p_tenant_id:    id,
      p_per_seat_rate: billing.per_seat_rate ? Number(billing.per_seat_rate) : null,
      p_monthly_rate:  billing.monthly_rate  ? Number(billing.monthly_rate)  : null,
      p_plan_tier:     billing.plan_tier  || null,
      p_status:        billing.status     || null,
    })
    // Save contact/contract fields directly
    await supabase.from('tenants').update({
      primary_contact_name:  billing.primary_contact_name  || null,
      primary_contact_email: billing.primary_contact_email || null,
      contract_start_date:   billing.contract_start_date   || null,
      contract_end_date:     billing.contract_end_date     || null,
      notes:                 billing.notes                 || null,
    }).eq('id', id)
    if (error) { toast_(error.message,'error') } else {
      const status = billing.status
      if (status === 'suspended') toast_('✅ Billing updated — account suspended. Staff will be blocked on next login.')
      else if (status === 'cancelled') toast_('✅ Billing updated — account cancelled. Staff will be blocked on next login.')
      else toast_('✅ Billing updated')
    }
  }

  async function loadOfficePayments(tenantId) {
    const { data } = await supabase.from('office_billing_payments').select('*').eq('tenant_id', tenantId).order('charged_at', { ascending: false }).limit(20)
    setOfficePayments(data || [])
    const { data: s } = await supabase.from('settings').select('mercury_api_key').eq('tenant_id', '61a89aef-0e7e-4ea2-b222-44ab2024655a').maybeSingle()
    setMercuryConfigured(!!s?.mercury_api_key)
  }

  async function chargeOffice() {
    if (!chargeAmount || Number(chargeAmount) <= 0) { toast_('Enter a valid amount'); return }
    setCharging(true)
    const { data, error } = await supabase.functions.invoke('mercury-charge', { body: { tenant_id: id, amount: Number(chargeAmount), description: chargeNote || null } })
    setCharging(false)
    if (error) { toast_('❌ ' + error.message, 'error'); return }
    if (data?.pending) { toast_('⏳ Saved as pending — configure Mercury API key in Settings to process') }
    else if (data?.ok) { toast_('✅ Payment processed via Mercury'); setChargeAmount(''); setChargeNote('') }
    else { toast_('❌ ' + (data?.error || 'Unknown error'), 'error') }
    loadOfficePayments(id)
  }

  async function saveOfficeNote() {
    const text = noteText.trim()
    if (!text) { toast_('Enter a note first', 'error'); return }
    setNoteSaving(true)
    const { data: userData } = await supabase.auth.getUser()
    const activity = noteActivityAt ? new Date(noteActivityAt).toISOString() : new Date().toISOString()
    const { data: row, error } = await supabase.from('romylabs_office_notes').insert([{
      tenant_id: id,
      note_type: noteType,
      note_text: text,
      activity_at: activity,
      follow_up_at: noteFollowUpAt ? new Date(noteFollowUpAt).toISOString() : null,
      created_by: userData?.user?.email || 'RomyLabs Admin',
    }]).select('*').single()
    setNoteSaving(false)
    if (error) { toast_('❌ ' + error.message, 'error'); return }
    setOfficeNotes(prev => [row, ...prev].sort((a,b)=>new Date(b.activity_at||b.created_at)-new Date(a.activity_at||a.created_at)))
    setNoteText('')
    setNoteType('General')
    setNoteActivityAt(new Date().toISOString().slice(0,16))
    setNoteFollowUpAt('')
    toast_('✅ Internal note added')
  }


  async function completeOfficeFollowUp(noteId) {
    const completedAt = new Date().toISOString()
    const { error } = await supabase.from('romylabs_office_notes').update({ completed_at: completedAt }).eq('id', noteId).eq('tenant_id', id)
    if (error) { toast_('❌ ' + error.message, 'error'); return }
    setOfficeNotes(prev => prev.map(n => n.id===noteId ? {...n, completed_at:completedAt} : n))
    toast_('✅ Follow-up marked complete')
  }


  function resetDemo() {
    toast_('Demo reset is disabled until a secured server-side reset endpoint is deployed.', 'error')
  }

  useEffect(() => {
    if (tab === 'billing' && id) loadOfficePayments(id)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, id])

  if (loadError) return (
    <div style={{ padding:40, maxWidth:760 }}>
      <div style={{ ...S.card, padding:24, border:'1px solid rgba(239,68,68,.35)' }}>
        <div style={{ color:'#ef4444', fontWeight:800, marginBottom:8 }}>Unable to load office</div>
        <div style={{ color:'#94a3b8', fontSize:13, lineHeight:1.6 }}>{loadError}</div>
        <button onClick={()=>navigate('/crm-admin/offices')} style={{ ...S.btn('ghost'), marginTop:16 }}>← Back to Offices</button>
      </div>
    </div>
  )
  if (!data) return <Spinner />

  const t = data.tenant
  const employees = data.employees || []
  const TABS = ['overview','employees','billing','actions','documents','notes']

  return (
    <div style={{ padding:'28px 36px', maxWidth:1050 }}>
      {toast && <Toast msg={toast.msg} type={toast.type} />}

      {/* Header */}
      <div style={{ display:'flex', alignItems:'center', gap:16, marginBottom:28 }}>
        <button onClick={()=>navigate('/crm-admin/offices')} style={{ ...S.btn('ghost'), padding:'6px 12px', fontSize:12 }}>← Back</button>
        {t.brand_color && <div style={{ width:14,height:14,borderRadius:'50%',background:t.brand_color }}/>}
        <div style={{ flex:1 }}>
          <div style={{ fontSize:22,fontWeight:800,color:'#fff' }}>{t.firm_name}</div>
          <div style={{ fontSize:12,color:'#475569' }}>
            {t.tenant_code} · Since {fmtDate(t.created_at)} · {t.primary_contact_email||'—'}
          </div>
        </div>
        <span style={S.badge(STATUS_COLOR[t.status]||'#64748b')}>{t.status}</span>
        <button onClick={handleImpersonate} disabled={impersonating}
          style={{ ...S.btn('primary'), display:'flex', alignItems:'center', gap:6 }}>
          {impersonating ? '⏳' : '🚀'} {impersonating ? 'Opening…' : 'Jump In'}
        </button>
      </div>

      {/* KPI strip */}
      <div style={{ display:'flex', gap:12, marginBottom:24, flexWrap:'wrap' }}>
        {[
          { label:'Employees', val:employees.length, color:'#6366f1' },
          { label:'Clients', val:data.client_count, color:'#0ea5e9' },
          { label:'Leads', val:data.lead_count, color:'#f59e0b' },
          { label:'Storage', val:fmtBytes(data.storage_bytes), color:'#8b5cf6' },
          { label:'Collected', val:data.total_collected ? `$${Number(data.total_collected).toLocaleString('en-US',{maximumFractionDigits:0})}` : '$0', color:'#10b981' },
          { label:'Transactions', val:(data.transaction_count||0).toLocaleString(), color:'#6366f1' },
          { label:'Last Activity', val:fmtAgo(data.last_activity), color:'#10b981' },
          { label:'MRR', val: t.monthly_rate ? `$${t.monthly_rate}/mo` : t.per_seat_rate ? `$${(t.per_seat_rate*employees.length).toFixed(0)}/mo` : '—', color:'#10b981' },
        ].map(k => (
          <div key={k.label} style={{ ...S.card, padding:'12px 16px', flex:1, minWidth:110 }}>
            <div style={{ fontSize:9,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.06em' }}>{k.label}</div>
            <div style={{ fontSize:18,fontWeight:800,color:k.color,marginTop:2 }}>{k.val}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display:'flex', gap:2, marginBottom:20, borderBottom:'1px solid rgba(99,102,241,.15)', paddingBottom:0 }}>
        {TABS.map(tb => (
          <button key={tb} onClick={()=>setTab(tb)}
            style={{ padding:'8px 18px', borderRadius:'8px 8px 0 0', border:'none', cursor:'pointer',
              fontSize:13, fontWeight:tab===tb?700:400, marginBottom:-1,
              background: tab===tb ? 'rgba(99,102,241,.15)' : 'transparent',
              color: tab===tb ? '#a5b4fc' : '#475569',
              borderBottom: tab===tb ? '2px solid #6366f1' : '2px solid transparent' }}>
            {tb.charAt(0).toUpperCase()+tb.slice(1)}
          </button>
        ))}
      </div>

      {/* Overview tab */}
      {tab==='overview' && (
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16 }}>
          <div style={{ ...S.card, padding:18 }}>
            <div style={{ fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:12 }}>Firm Details</div>
            {[
              ['Firm Name', t.firm_name],
              ['Tenant Code', t.tenant_code],
              ['Plan', t.plan_tier||'—'],
              ['Status', t.status],
              ['Contact', t.primary_contact_name||'—'],
              ['Email', t.primary_contact_email||'—'],
              ['Phone', t.firm_phone||'—'],
              ['Address', t.firm_address||'—'],
              ['Contract Start', fmtDate(t.contract_start_date)],
              ['Contract End', fmtDate(t.contract_end_date)],
              ['Notes', t.notes||'—'],
            ].map(([k,v]) => (
              <div key={k} style={{ display:'flex', gap:8, padding:'5px 0', borderBottom:'1px solid rgba(99,102,241,.07)', fontSize:13 }}>
                <span style={{ color:'#475569', width:120, flexShrink:0 }}>{k}</span>
                <span style={{ color:'#e2e8f0' }}>{v}</span>
              </div>
            ))}
          </div>
          <div>
            <div style={{ ...S.card, padding:18, marginBottom:16 }}>
              <div style={{ fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:12 }}>Admin Actions</div>
              {(data.recent_actions||[]).length===0 ? (
                <div style={{ color:'#475569',fontSize:13 }}>No admin actions yet.</div>
              ) : (data.recent_actions||[]).slice(0,8).map(a => (
                <div key={a.created_at} style={{ padding:'6px 0', borderBottom:'1px solid rgba(99,102,241,.07)', fontSize:12 }}>
                  <span style={{ color:'#6366f1', fontWeight:600 }}>{a.action}</span>
                  <span style={{ color:'#475569' }}> · {fmtAgo(a.created_at)}</span>
                </div>
              ))}
            </div>
            {t.id === DEMO_DIRECTORY_TENANT && (
              <div style={{ ...S.card, padding:18, border:'1px solid rgba(251,146,60,.3)' }}>
                <div style={{ fontSize:12,fontWeight:700,color:'#f97316',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:10 }}>🎭 Demo Controls</div>
                <div style={{ fontSize:12,color:'#475569',marginBottom:12 }}>Reset this tenant to a clean demo state before showing to a prospect.</div>
                <button onClick={resetDemo} disabled title="Requires secured server-side reset endpoint" style={{ ...S.btn('danger'), fontSize:12, opacity:.45, cursor:'not-allowed' }}>🔒 Demo Reset Unavailable</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Employees tab */}
      {tab==='employees' && (
        <div style={S.card}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13 }}>
            <thead><tr>
              {['Name','Email','Role','Last Activity'].map(h=><th key={h} style={S.th}>{h}</th>)}
            </tr></thead>
            <tbody>
              {employees.map(e => (
                <tr key={e.id}>
                  <td style={{ ...S.td, color:'#e2e8f0', fontWeight:600 }}>
                    {e.avatar_url && <img src={e.avatar_url} style={{ width:24,height:24,borderRadius:'50%',marginRight:8,verticalAlign:'middle' }} onError={ev=>ev.target.style.display='none'}/>}
                    {e.name}
                  </td>
                  <td style={{ ...S.td, color:'#94a3b8' }}>{e.email}</td>
                  <td style={S.td}><span style={S.badge('#6366f1')}>{e.role||e.access}</span></td>
                  <td style={{ ...S.td, color:'#475569' }}>{fmtAgo(e.last_activity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Billing tab */}
      {tab==='billing' && (
        <div style={{ maxWidth:480 }}>
          <div style={{ ...S.card, padding:20 }}>
            <div style={{ fontSize:12,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:16 }}>Billing Settings</div>
            {[
              ['Per-Seat Rate ($/month)', 'per_seat_rate', 'number', '65'],
              ['Flat Monthly Rate ($)', 'monthly_rate', 'number', 'Leave blank if using per-seat'],
            ].map(([label,key,type,ph]) => (
              <div key={key} style={{ marginBottom:14 }}>
                <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>{label}</label>
                <input value={billing[key]} onChange={e=>setBilling(b=>({...b,[key]:e.target.value}))} type={type} placeholder={ph}
                  style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)',
                    background:'rgba(255,255,255,.04)', color:'#e2e8f0', fontSize:14, boxSizing:'border-box' }}/>
              </div>
            ))}
            <div style={{ marginBottom:14 }}>
              <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Plan Tier</label>
              <select value={billing.plan_tier} onChange={e=>setBilling(b=>({...b,plan_tier:e.target.value}))}
                style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'#1a1830', color:'#e2e8f0', fontSize:14 }}>
                <option value="">— Select —</option>
                <option value="starter">Starter</option>
                <option value="growth">Growth</option>
                <option value="pro">Pro</option>
              </select>
            </div>
            <div style={{ marginBottom:20 }}>
              <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Status</label>
              <select value={billing.status} onChange={e=>setBilling(b=>({...b,status:e.target.value}))}
                style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'#1a1830', color:'#e2e8f0', fontSize:14 }}>
                {['active','trial','past_due','cancelled','suspended'].map(s=><option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div style={{ fontSize:13, color:'#475569', marginBottom:16, padding:'10px 14px', background:'rgba(99,102,241,.06)', borderRadius:8 }}>
              Estimated MRR: <strong style={{ color:'#10b981' }}>
                ${Number(billing.monthly_rate) > 0 ? Number(billing.monthly_rate).toFixed(0)
                  : Number(billing.per_seat_rate) > 0 ? (Number(billing.per_seat_rate)*employees.length).toFixed(0)
                  : '0'}/mo
              </strong> · {employees.length} seat{employees.length!==1?'s':''}
            </div>
            <div style={{ borderTop:'1px solid rgba(99,102,241,.15)', paddingTop:16, marginTop:4 }}>
              <div style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:12 }}>Contract & Contact</div>
              {[
                ['Primary Contact Name', 'primary_contact_name', 'text', 'e.g. Chris Bennett'],
                ['Primary Contact Email', 'primary_contact_email', 'email', 'e.g. chris@firm.com'],
              ].map(([label,key,type,ph]) => (
                <div key={key} style={{ marginBottom:14 }}>
                  <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>{label}</label>
                  <input value={billing[key]} onChange={e=>setBilling(b=>({...b,[key]:e.target.value}))} type={type} placeholder={ph}
                    style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'rgba(255,255,255,.04)', color:'#e2e8f0', fontSize:14, boxSizing:'border-box' }}/>
                </div>
              ))}
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12, marginBottom:14 }}>
                {[['Contract Start', 'contract_start_date'],['Contract End', 'contract_end_date']].map(([label,key]) => (
                  <div key={key}>
                    <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>{label}</label>
                    <input value={billing[key]} onChange={e=>setBilling(b=>({...b,[key]:e.target.value}))} type="date"
                      style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'#1a1830', color:'#e2e8f0', fontSize:14, boxSizing:'border-box' }}/>
                  </div>
                ))}
              </div>
              <div style={{ marginBottom:14 }}>
                <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Notes</label>
                <textarea value={billing.notes} onChange={e=>setBilling(b=>({...b,notes:e.target.value}))} rows={3} placeholder="Internal notes about this office..."
                  style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'rgba(255,255,255,.04)', color:'#e2e8f0', fontSize:14, boxSizing:'border-box', resize:'vertical', fontFamily:'inherit' }}/>
              </div>
            </div>
            <button onClick={saveBilling} style={{ ...S.btn('primary'), width:'100%', justifyContent:'center' }}>
              💾 Save Billing & Contact
            </button>
          </div>
        </div>
      )}

      {/* Actions tab — support tickets */}
      {tab==='documents' && (
        <div>
          <div style={{marginBottom:18}}>
            <UniversalOfficeESign
              supabase={supabase}
              productKey="taxres_crm"
              externalOfficeId={t.id}
              firmName={t.firm_name||'Office'}
              contactName={t.primary_contact_name||''}
              contactEmail={t.primary_contact_email||''}
              contactPhone={t.firm_phone||''}
              seats={t.billing_seats||employees.length||null}
              monthlyAmount={t.monthly_rate||null}
            />
          </div>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
            <div style={{ fontSize:12, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.05em' }}>Firm Documents</div>
            <label style={{ ...S.btn('primary'), fontSize:12, padding:'7px 14px', cursor:'pointer', display:'flex', alignItems:'center', gap:6 }}>
              📎 Upload Document
              <input type="file" style={{ display:'none' }} onChange={async e => {
                const file = e.target.files?.[0]
                if (!file) return
                setDocUploading(true)
                toast_('Uploading…')
                const path = `office-docs/${id}/${Date.now()}-${file.name}`
                const { error: upErr } = await supabase.storage.from('firm-assets').upload(path, file, { upsert: false })
                if (upErr) { toast_(upErr.message, 'error'); setDocUploading(false); return }
                const { data: urlData } = supabase.storage.from('firm-assets').getPublicUrl(path)
                const { error: dbErr } = await supabase.from('office_documents').insert([{
                  tenant_id: id,
                  name: file.name,
                  file_url: urlData.publicUrl,
                  file_size: file.size,
                  uploaded_by: 'romy@taxrescrm.net',
                  created_at: new Date().toISOString(),
                }])
                if (dbErr) { toast_(dbErr.message, 'error') }
                else {
                  toast_('✅ Document uploaded')
                  setOffDocs(prev => [...prev, { name: file.name, file_url: urlData.publicUrl, file_size: file.size, created_at: new Date().toISOString() }])
                }
                setDocUploading(false)
                e.target.value = ''
              }} />
            </label>
          </div>
          <div style={S.card}>
            {offDocs.length === 0 ? (
              <div style={{ padding:'24px 20px', color:'#475569', fontSize:13, textAlign:'center' }}>
                <div style={{ fontSize:28, marginBottom:8 }}>📄</div>
                No documents uploaded yet. Upload the signed agreement, contract, or any firm-level document.
              </div>
            ) : offDocs.map((doc, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:12, padding:'12px 18px', borderBottom: i < offDocs.length-1 ? '1px solid rgba(99,102,241,.08)' : 'none' }}>
                <span style={{ fontSize:20 }}>📄</span>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:13, fontWeight:600, color:'#e2e8f0', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{doc.name}</div>
                  <div style={{ fontSize:11, color:'#475569', marginTop:2 }}>{fmtDate(doc.created_at)} · {doc.file_size ? (doc.file_size/1024).toFixed(0)+' KB' : ''}</div>
                </div>
                <a href={doc.file_url} target="_blank" rel="noreferrer"
                  style={{ ...S.btn('ghost'), fontSize:11, padding:'5px 12px', textDecoration:'none' }}>
                  Download ↗
                </a>
              </div>
            ))}
          </div>
          {docUploading && <div style={{ fontSize:12, color:'#6366f1', marginTop:8, textAlign:'center' }}>Uploading…</div>}
        </div>
      )}

      {tab==='notes' && (
        <div style={{ display:'grid', gridTemplateColumns:'minmax(300px, 380px) 1fr', gap:16, alignItems:'start' }}>
          <div style={{ ...S.card, padding:20 }}>
            <div style={{ fontSize:12,fontWeight:800,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em',marginBottom:14 }}>Add Internal Note</div>
            <div style={{ fontSize:12,color:'#64748b',lineHeight:1.5,marginBottom:14 }}>
              Keep outreach, meetings, follow-ups, and internal office history here. These notes are for RomyLabs admins only.
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1.2fr 1.2fr', gap:10, marginBottom:12 }}>
              <div>
                <label style={{ fontSize:10,fontWeight:800,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Type</label>
                <select value={noteType} onChange={e=>setNoteType(e.target.value)}
                  style={{ width:'100%',padding:'9px 10px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',background:'#1a1830',color:'#e2e8f0',fontSize:12 }}>
                  {['General','Outreach','Meeting','Follow-up'].map(x=><option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize:10,fontWeight:800,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Activity Date</label>
                <input type="datetime-local" value={noteActivityAt} onChange={e=>setNoteActivityAt(e.target.value)}
                  style={{ width:'100%',padding:'9px 10px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',background:'#1a1830',color:'#e2e8f0',fontSize:12,boxSizing:'border-box' }}/>
              </div>
              <div>
                <label style={{ fontSize:10,fontWeight:800,color:'#6366f1',textTransform:'uppercase',letterSpacing:'.05em',display:'block',marginBottom:6 }}>Follow-up</label>
                <input type="datetime-local" value={noteFollowUpAt} onChange={e=>setNoteFollowUpAt(e.target.value)}
                  style={{ width:'100%',padding:'9px 10px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',background:'#1a1830',color:'#e2e8f0',fontSize:12,boxSizing:'border-box' }}/>
              </div>
            </div>
            <textarea value={noteText} onChange={e=>setNoteText(e.target.value)} rows={7}
              placeholder="Example: Spoke with owner after demo. Interested in 12 seats. Follow up Friday about onboarding timeline."
              style={{ width:'100%',padding:'11px 12px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',color:'#e2e8f0',fontSize:13,lineHeight:1.5,boxSizing:'border-box',resize:'vertical',fontFamily:'inherit' }}/>
            <button onClick={saveOfficeNote} disabled={noteSaving||!noteText.trim()}
              style={{ ...S.btn('primary'),width:'100%',justifyContent:'center',marginTop:12,opacity: noteSaving || !noteText.trim() ? .5 : 1 }}>
              {noteSaving ? 'Saving…' : '＋ Add Note'}
            </button>
          </div>
          <div style={S.card}>
            <div style={{ padding:'14px 18px',borderBottom:'1px solid rgba(99,102,241,.12)',fontSize:12,fontWeight:800,color:'#475569',textTransform:'uppercase',letterSpacing:'.05em' }}>Internal Notes History</div>
            {officeNotes.length===0 ? (
              <div style={{padding:'30px 20px',textAlign:'center',color:'#475569',fontSize:13}}>No internal notes yet.</div>
            ) : officeNotes.map(n=>(
              <div key={n.id} style={{padding:'14px 18px',borderBottom:'1px solid rgba(99,102,241,.08)'}}>
                <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:7,flexWrap:'wrap'}}>
                  <span style={{fontSize:10,fontWeight:800,padding:'3px 8px',borderRadius:999,background:'rgba(99,102,241,.12)',color:'#a5b4fc'}}>{n.note_type||'General'}</span>
                  <span style={{fontSize:11,color:'#64748b'}}>{new Date(n.activity_at||n.created_at).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}</span>
                  <span style={{fontSize:11,color:'#475569'}}>· {n.created_by||'RomyLabs Admin'}</span>
                  {n.follow_up_at && <span style={{fontSize:10,fontWeight:800,padding:'3px 8px',borderRadius:999,background:n.completed_at?'rgba(16,185,129,.12)':'rgba(245,158,11,.12)',color:n.completed_at?'#6ee7b7':'#fbbf24'}}>Follow-up {n.completed_at?'done':new Date(n.follow_up_at).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</span>}
                </div>
                <div style={{fontSize:13,color:'#e2e8f0',lineHeight:1.6,whiteSpace:'pre-wrap'}}>{n.note_text}</div>
                {n.follow_up_at && !n.completed_at && <button onClick={()=>completeOfficeFollowUp(n.id)} style={{...S.btn('ghost'),fontSize:10,padding:'5px 9px',marginTop:9}}>✓ Mark Follow-up Done</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab==='actions' && (
        <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
          <div style={{ ...S.card, padding:20 }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
              <div style={{ fontSize:12, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.05em' }}>💳 Charge Office</div>
              <div style={{ fontSize:11, padding:'3px 10px', borderRadius:20, fontWeight:700, background: mercuryConfigured ? 'rgba(16,185,129,.15)' : 'rgba(245,158,11,.15)', color: mercuryConfigured ? '#10b981' : '#f59e0b' }}>
                {mercuryConfigured ? '● Mercury Connected' : '⚠ Mercury Not Configured'}
              </div>
            </div>
            {!mercuryConfigured && <div style={{ fontSize:12, color:'#64748b', marginBottom:14, padding:'10px 14px', background:'rgba(245,158,11,.08)', borderRadius:8, border:'1px solid rgba(245,158,11,.2)' }}>Add your Mercury API key in Settings to enable live payments. Charges saved as pending until then.</div>}
            <div style={{ display:'grid', gridTemplateColumns:'1fr 2fr', gap:10, marginBottom:12 }}>
              <div>
                <label style={{ fontSize:11, fontWeight:700, color:'#6366f1', textTransform:'uppercase', letterSpacing:'.05em', display:'block', marginBottom:6 }}>Amount ($)</label>
                <input type="number" value={chargeAmount} onChange={e=>setChargeAmount(e.target.value)} placeholder={Number(billing.per_seat_rate)>0 ? String((Number(billing.per_seat_rate)*employees.length).toFixed(0)) : '0.00'} style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'rgba(255,255,255,.04)', color:'#e2e8f0', fontSize:14, boxSizing:'border-box' }}/>
              </div>
              <div>
                <label style={{ fontSize:11, fontWeight:700, color:'#6366f1', textTransform:'uppercase', letterSpacing:'.05em', display:'block', marginBottom:6 }}>Note (optional)</label>
                <input value={chargeNote} onChange={e=>setChargeNote(e.target.value)} placeholder="e.g. August 2026 subscription" style={{ width:'100%', padding:'10px 14px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)', background:'rgba(255,255,255,.04)', color:'#e2e8f0', fontSize:14, boxSizing:'border-box' }}/>
              </div>
            </div>
            <button onClick={chargeOffice} disabled={charging||!chargeAmount} style={{ ...S.btn('primary'), width:'100%', justifyContent:'center', opacity: charging||!chargeAmount?.5:1 }}>
              {charging ? '⏳ Processing…' : mercuryConfigured ? '💳 Charge via Mercury' : '💾 Save as Pending'}
            </button>
            {officePayments.length > 0 && <div style={{ marginTop:18 }}><div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.05em', marginBottom:10 }}>Payment History</div><div style={{ display:'flex', flexDirection:'column', gap:6 }}>{officePayments.map(p => <div key={p.id} style={{ display:'flex', alignItems:'center', gap:10, padding:'9px 12px', background:'rgba(255,255,255,.03)', border:'1px solid rgba(255,255,255,.06)', borderRadius:8 }}><div style={{ flex:1 }}><div style={{ fontSize:13, fontWeight:700, color:'#e2e8f0' }}>${Number(p.amount).toFixed(2)}{p.description && <span style={{ fontWeight:400, color:'#94a3b8', marginLeft:8 }}>{p.description}</span>}</div><div style={{ fontSize:11, color:'#64748b', marginTop:2 }}>{new Date(p.charged_at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})} · {p.charged_by}</div></div><span style={{ fontSize:11, fontWeight:700, padding:'3px 10px', borderRadius:20, background: p.status==='completed'?'rgba(16,185,129,.15)':p.status==='failed'?'rgba(239,68,68,.15)':'rgba(245,158,11,.15)', color: p.status==='completed'?'#10b981':p.status==='failed'?'#ef4444':'#f59e0b' }}>{p.status}</span></div>)}</div></div>}
          </div>
          <div style={S.card}>
          <div style={{ padding:16, fontSize:12, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.05em' }}>Support Tickets</div>
          {(data.support_tickets||[]).length===0 ? (
            <div style={{ padding:'16px 20px', color:'#475569', fontSize:13 }}>No support tickets for this office.</div>
          ) : (data.support_tickets||[]).map(t => (
            <div key={t.id} style={{ padding:'12px 20px', borderTop:'1px solid rgba(99,102,241,.1)', fontSize:13, color:'#e2e8f0' }}>
              <div style={{ fontWeight:600 }}>{t.subject||t.title||'Support request'}</div>
              <div style={{ fontSize:11, color:'#475569', marginTop:3 }}>{fmtAgo(t.created_at)} · {t.status}</div>
            </div>
          ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Offices List ─────────────────────────────────────────────────────────────
function OfficesList() {
  const [rows, setRows] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('all')
  const [refreshKey,setRefreshKey] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled=false
    ;(async()=>{
      try {
        const directoryPromise = refreshKey > 0 || !platformOfficeRowsCache || Date.now() - platformOfficeRowsCacheAt >= PLATFORM_OFFICE_CACHE_MS ? fetchPlatformOfficeDirectory() : null
        if (!platformOfficeRowsCache) {
          const directory = await loadPlatformOfficeRowsFresh({directoryOnly:true,directoryPromise})
          if(cancelled) return
          setRows(directory.rows)
        } else if (!cancelled) setRows(platformOfficeRowsCache.rows)
        const { rows: allRows } = await loadPlatformOfficeRows(refreshKey > 0,directoryPromise)
        if(cancelled) return
        setRows(allRows)
        setLoadError('')
      } catch(error) {
        if(cancelled) return
        setRows(current => current || [])
        setLoadError(error?.message || 'Unable to load offices')
      }
    })()
    return()=>{cancelled=true}
  }, [refreshKey])

  function openOffice(row) {
    if (row.is_product_main) {
      if (row.app_url) window.open(row.app_url, '_blank', 'noopener,noreferrer')
      return
    }
    navigate(`/crm-admin/offices/${row.id}`)
  }

  const normalizedQuery=query.trim().toLowerCase()
  const visibleRows=(rows||[]).filter(r=>{
    if(scope==='main' && !r.is_product_main) return false
    if(scope==='offices' && (r.is_product_main || r.is_demo)) return false
    if(scope==='demo' && !r.is_demo) return false
    if(!normalizedQuery) return true
    return [r.firm_name,r.product,r.plan_tier,r.status].some(v=>String(v||'').toLowerCase().includes(normalizedQuery))
  })
  const groups=[]
  for(const row of visibleRows){
    // CRM family grouping is independent of the project's routing key.
    const key=crmFamilyKey(row.product)
    let group=groups.find(g=>g.key===key)
    if(!group){group={key,label:key,rows:[]};groups.push(group)}
    group.rows.push(row)
    const main=group.rows.find(x=>x.is_product_main)
    if(main) group.label=main.firm_name
    else if(key==='taxres_crm') group.label='TaxRes CRM'
    else if(row.product_label) group.label=row.product_label
  }

  return (
    <div style={{ padding:'clamp(16px,3vw,32px)', width:'100%', maxWidth:1360, margin:'0 auto', boxSizing:'border-box' }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:16, marginBottom:24, flexWrap:'wrap' }}>
        <div>
          <div style={{ fontSize:23, fontWeight:800, color:'#f8fafc' }}>All Offices</div>
          <div style={{fontSize:12,color:'#94a3b8',marginTop:6}}>Manage CRM products, demo environments, and customer offices in one place.</div>
        </div>
        <div style={{display:'flex',alignItems:'center',gap:9}}>
          <button type="button" onClick={()=>{setRows(null);setRefreshKey(k=>k+1)}} disabled={!rows} style={{...S.btn('ghost'),fontSize:12,padding:'9px 13px'}} aria-label="Refresh office directory">↻ Refresh</button>
          <button onClick={()=>navigate('/crm-admin/provision')} style={{...S.btn('primary'),fontSize:12,padding:'9px 16px'}}>＋ New Office</button>
        </div>
      </div>

      <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',marginBottom:18,padding:'12px',borderRadius:12,background:'rgba(255,255,255,.025)',border:'1px solid rgba(99,102,241,.12)'}}>
        <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search office, product, plan, or status…"
          style={{flex:'1 1 280px',minWidth:220,padding:'9px 12px',borderRadius:8,border:'1px solid rgba(99,102,241,.25)',background:'#0f0e1a',color:'#e2e8f0',outline:'none'}}/>
        {[['all','All'],['main','Main CRMs'],['offices','Customer Offices'],['demo','Demos']].map(([key,label])=>(
          <button key={key} onClick={()=>setScope(key)} style={{...S.btn(scope===key?'primary':'ghost'),fontSize:12,padding:'8px 12px'}}>{label}</button>
        ))}
      </div>

      {loadError && <div style={{padding:14,borderRadius:10,background:'rgba(239,68,68,.1)',border:'1px solid rgba(239,68,68,.25)',color:'#fca5a5',marginBottom:16}}>Unable to load offices: {loadError}</div>}
      {!rows ? <Spinner /> : groups.length===0 && !loadError ? <div style={{color:'#64748b',fontSize:13}}>No matching offices.</div> : (
        <div style={{display:'flex',flexDirection:'column',gap:26}}>
          {groups.map(group=>(
            <section key={group.key}>
              <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:8}}>
                <div style={{fontSize:12,fontWeight:800,color:'#c4b5fd',textTransform:'uppercase',letterSpacing:'.08em'}}>{group.label}</div>
                <div style={{fontSize:11,color:'#94a3b8'}}>{group.rows.length} {group.rows.length===1?'row':'rows'}</div>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(min(100%,310px),1fr))', gap:12 }}>
                {group.rows.map(r=>{
                  const activeStaff=r.employee_count==null?null:Number(r.employee_count)
                  const seats=Number(r.billing_seats||0)>0?Number(r.billing_seats):activeStaff
                  return <div key={r.id} data-romylabs-product={r.product}
                    role="button" tabIndex={0}
                    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openOffice(r)}}}
                    onClick={()=>openOffice(r)}
                    style={{...S.card,padding:18,minWidth:0,cursor:'pointer',display:'flex',flexDirection:'column',justifyContent:'space-between',gap:18,
                      borderRadius:13,borderColor:r.is_product_main?'rgba(99,102,241,.4)':'rgba(148,163,184,.19)',
                      background:r.is_product_main?'rgba(99,102,241,.055)':undefined}}>
                    <div style={{display:'flex',alignItems:'flex-start',gap:12,minWidth:0}}>
                      <div aria-hidden="true" style={{width:40,height:40,borderRadius:11,flex:'0 0 40px',
                        background:r.brand_color?r.brand_color+'24':'rgba(99,102,241,.12)',
                        border:`1px solid ${r.brand_color||'#6366f1'}66`,
                        display:'flex',alignItems:'center',justifyContent:'center',
                        fontSize:16,fontWeight:800,color:r.brand_color||'#a5b4fc'}}>{(r.firm_name||'?')[0]}</div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:14,fontWeight:750,lineHeight:1.4,color:'#f8fafc',overflowWrap:'anywhere'}}>{r.firm_name}</div>
                        <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap',marginTop:6}}>
                          {r.is_product_main&&<span style={S.badge('#64748b')}>Main CRM</span>}
                          {r.is_demo&&<span style={S.badge('#f59e0b')}>Demo</span>}
                        </div>
                      </div>
                      <span style={{...S.badge(STATUS_COLOR[r.status]||'#64748b'),flexShrink:0}}>{r.status}</span>
                    </div>
                    <div style={{display:'flex',alignItems:'flex-end',justifyContent:'space-between',gap:12,borderTop:'1px solid rgba(148,163,184,.12)',paddingTop:12}}>
                      <div style={{fontSize:11,lineHeight:1.6,color:'#94a3b8',minWidth:0,overflowWrap:'anywhere'}}>
                        {r.is_product_main
                          ? <span>{r.app_url||'Product workspace'}</span>
                          : <><span>{seats==null?'—':seats.toLocaleString()} seats · {activeStaff==null?'—':activeStaff.toLocaleString()} staff</span>
                            <div>{r.client_count==null?'Client count unavailable':Number(r.client_count).toLocaleString()+' clients'}</div></>}
                      </div>
                      <span style={{color:'#a5b4fc',fontSize:12,fontWeight:700,whiteSpace:'nowrap',flexShrink:0}}>{r.is_product_main?'Open App ↗':'View Office →'}</span>
                    </div>
                  </div>
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Billing Overview ─────────────────────────────────────────────────────────
function Billing() {
  const [rows, setRows] = useState(null)
  const navigate = useNavigate()
  useEffect(() => { supabase.rpc('admin_tenant_overview').then(({data})=>setRows(data||[])) }, [])
  const totalMRR = (rows||[]).reduce((s,r)=>s+Number(r.effective_monthly||0),0)
  return (
    <div style={{ padding:'28px 36px', maxWidth:900 }}>
      <div style={{ fontSize:22,fontWeight:800,color:'#fff',marginBottom:6 }}>💳 Billing</div>
      <div style={{ fontSize:14,color:'#475569',marginBottom:24 }}>
        Total MRR: <span style={{ color:'#10b981',fontWeight:800,fontSize:18 }}>${totalMRR.toLocaleString('en-US',{maximumFractionDigits:0})}/mo</span>
      </div>
      {!rows ? <Spinner /> : (
        <div style={S.card}>
          <table style={{ width:'100%',borderCollapse:'collapse',fontSize:13 }}>
            <thead><tr>{['Firm','Status','Plan','Seats','Per Seat','Flat Rate','MRR','Actions'].map(h=><th key={h} style={S.th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map(r=>(
                <tr key={r.id} onClick={()=>navigate(`/crm-admin/offices/${r.id}`)}
                  style={{ cursor:'pointer' }}
                  onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,.06)'}
                  onMouseLeave={e=>e.currentTarget.style.background=''}>
                  <td style={{ ...S.td,color:'#e2e8f0',fontWeight:600 }}>{r.firm_name}</td>
                  <td style={S.td}><span style={S.badge(STATUS_COLOR[r.status]||'#64748b')}>{r.status}</span></td>
                  <td style={S.td}><span style={S.badge(TIER_COLOR[r.plan_tier]||'#64748b',undefined)}>{r.plan_tier||'—'}</span></td>
                  <td style={{ ...S.td,color:'#94a3b8' }}>{r.employee_count}</td>
                  <td style={{ ...S.td,color:'#94a3b8' }}>{r.per_seat_rate ? `$${r.per_seat_rate}` : '—'}</td>
                  <td style={{ ...S.td,color:'#94a3b8' }}>{r.monthly_rate ? `$${r.monthly_rate}` : '—'}</td>
                  <td style={{ ...S.td,color:'#10b981',fontWeight:700 }}>
                    {r.effective_monthly!=null ? `$${Number(r.effective_monthly).toFixed(0)}/mo` : '—'}
                  </td>
                  <td style={S.td} onClick={e=>e.stopPropagation()}>
                    <button onClick={()=>navigate(`/crm-admin/offices/${r.id}?tab=billing`)}
                      style={{ ...S.btn('ghost'),padding:'4px 12px',fontSize:11 }}>Edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Demo Management ──────────────────────────────────────────────────────────
function DemoMgmt() {
  const [rows, setRows] = useState(null)
  const [toast, setToast] = useState(null)
  const [launching, setLaunching] = useState(null)
  const [query, setQuery] = useState('')
  const toast_ = (msg,type='ok')=>{ setToast({msg,type}); setTimeout(()=>setToast(null),3500) }

  useEffect(()=>{
    let cancelled=false
    ;(async()=>{
      try {
        const {rows:allRows}=await loadPlatformOfficeRows()
        if(!cancelled) setRows(allRows)
      } catch(e) {
        if(!cancelled){setRows([]);toast_(e?.message||'Could not load demo workspaces','error')}
      }
    })()
    return()=>{cancelled=true}
  },[])

  async function jumpIn(row) {
    if (row.is_product_main || row.product !== 'taxres_crm') {
      const main=(rows||[]).find(r=>r.product===row.product && r.is_product_main)
      const url=row.app_url || main?.app_url || EXTERNAL_OFFICE_PRODUCTS[row.product]?.appUrl
      if(!url){toast_('No app URL is registered for this product','error');return}
      window.open(url,'_blank','noopener,noreferrer')
      return
    }
    setLaunching(row.id)
    const { data:token, error } = await supabase.rpc('create_impersonation_token',{ p_tenant_id:row.id })
    setLaunching(null)
    if (error || !token) { toast_(error?.message || 'Could not create admin session','error'); return }
    window.open(`${window.location.origin}/impersonate?admin_token=${encodeURIComponent(token)}`,'_blank','noopener,noreferrer')
    toast_(`Opened ${row.firm_name}`)
  }

  const q=query.trim().toLowerCase()
  const demoRows=(rows||[]).filter(r=>r.is_demo)
  const visible=demoRows.filter(r=>!q || [r.firm_name,r.product,r.plan_tier].some(v=>String(v||'').toLowerCase().includes(q)))
  const groups=[]
  for(const row of visible){
    const key=crmFamilyKey(row.product)
    let g=groups.find(x=>x.key===key)
    if(!g){
      const cfg=EXTERNAL_OFFICE_PRODUCTS[key]
      g={key,label:key==='taxres_crm'?'TaxRes CRM':(row.product_label||cfg?.label||key),rows:[]}
      groups.push(g)
    }
    g.rows.push(row)
  }

  return (
    <div style={{ padding:'28px 36px', width:'100%', maxWidth:1100, boxSizing:'border-box' }}>
      {toast && <Toast msg={toast.msg} type={toast.type} />}
      <div style={{ fontSize:22,fontWeight:800,color:'#fff',marginBottom:6 }}>🎭 Demo Management</div>
      <div style={{ fontSize:14,color:'#475569',marginBottom:18 }}>
        One demo workspace per live CRM family. TaxRes uses secure admin jump-in; separate product CRMs open their registered demo/app workspace.
      </div>
      <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product or office…"
        style={{width:'100%',maxWidth:520,padding:'9px 12px',borderRadius:8,border:'1px solid rgba(99,102,241,.25)',background:'#0f0e1a',color:'#e2e8f0',outline:'none',marginBottom:20}}/>

      {!rows ? <Spinner /> : groups.length===0 ? <div style={{color:'#64748b',fontSize:13}}>No matching demo workspaces.</div> : (
        <div style={{display:'flex',flexDirection:'column',gap:20}}>
          {groups.map(group=>(
            <section key={group.key}>
              <div style={{fontSize:11,fontWeight:800,color:'#a5b4fc',textTransform:'uppercase',letterSpacing:'.08em',marginBottom:8}}>{group.label}</div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(300px,1fr))',gap:10}}>
                {group.rows.map(r=>{
                  const staff=r.employee_count==null?null:Number(r.employee_count)
                  const seats=Number(r.billing_seats||0)>0?Number(r.billing_seats):staff
                  const isExternal=r.product!=='taxres_crm'
                  return <div key={r.id} style={{...S.card,padding:'15px 16px',display:'flex',alignItems:'center',gap:12,
                    borderColor:r.is_demo?'rgba(245,158,11,.35)':r.is_product_main?'rgba(99,102,241,.35)':undefined}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{display:'flex',alignItems:'center',gap:6,flexWrap:'wrap'}}>
                        <div style={{fontSize:14,fontWeight:800,color:'#fff'}}>{r.firm_name}</div>
                        {r.is_product_main&&<span style={S.badge('#64748b')}>Main CRM</span>}
                        {r.is_demo&&<span style={S.badge('#f59e0b')}>Demo</span>}
                      </div>
                      <div style={{fontSize:10,color:'#475569',marginTop:3}}>
                        {r.is_product_main ? (r.app_url||'Product workspace')
                          : `Seats / Staff: ${seats==null?'—':seats} / ${staff==null?'—':staff} · ${r.client_count==null?'—':Number(r.client_count).toLocaleString()} clients`}
                      </div>
                    </div>
                    <button onClick={()=>jumpIn(r)} disabled={launching===r.id}
                      style={{...S.btn(r.is_demo?'primary':'ghost'),fontSize:10,padding:'6px 10px',whiteSpace:'nowrap'}}>
                      {launching===r.id?'⏳':(isExternal||r.is_product_main?'Open ↗':'🚀 Jump In')}
                    </button>
                  </div>
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

// ── System Health ────────────────────────────────────────────────────────────
function SystemHealth() {
  const [health, setHealth] = useState(null)
  const [lastRefresh, setLastRefresh] = useState(null)
  const [loading, setLoading] = useState(false)

  async function loadHealth() {
    setLoading(true)
    try {
      // 1. Platform overview via RPC
      let overview = []
      try { const r = await supabase.rpc('admin_tenant_overview'); overview = r.data || [] } catch(_) {}
      const offices      = (overview||[]).length
      const totalSeats   = (overview||[]).reduce((s,r)=>s+Number(r.employee_count||0),0)
      const totalClients = (overview||[]).reduce((s,r)=>s+Number(r.client_count||0),0)
      const activeOff    = (overview||[]).filter(r=>r.status==='active').length

      // 2. Database ping via Supabase client
      const dbStart = Date.now()
      const { error: dbErr } = await supabase.from('tenants').select('id').limit(1)
      const dbMs = Date.now() - dbStart
      const dbOk = !dbErr

      // 3. Auth session
      const { data: sess } = await supabase.auth.getSession().catch(()=>({data:null}))
      const authOk = !!sess?.session?.user

      // 4. Edge function — use supabase.functions.invoke (avoids CORS issues)
      const fnStart = Date.now()
      let fnOk = false, fnMs = 0
      try {
        const { error: fnErr } = await supabase.functions.invoke('send-email', { body: { ping: true } })
        fnMs = Date.now() - fnStart
        fnOk = !fnErr || fnErr.message !== 'FunctionsFetchError'
      } catch(_) { fnMs = Date.now() - fnStart; fnOk = false }

      // 5. Webmail — no-cors fetch, success = reachable
      let mailOk = false
      try {
        await fetch('https://webmail.taxrescrm.net:7443', { mode:'no-cors', signal: AbortSignal.timeout(5000) })
        mailOk = true
      } catch(_) { mailOk = false }

      // 6. ICS watcher — last ics_auto insert
      let icsRows = []
      try { const r = await supabase.from('calevents').select('created_at').eq('source','ics_auto').order('created_at',{ascending:false}).limit(1); icsRows = r.data || [] } catch(_) {}

      setLastRefresh(new Date())
      setHealth({ offices, activeOff, totalSeats, totalClients, dbOk, dbMs, authOk, fnOk, fnMs, mailOk, icsRow: (icsRows||[])[0]||null })
    } catch(e) {
      console.error('SystemHealth load error:', e)
      setHealth({ offices:0, activeOff:0, totalSeats:0, totalClients:0, dbOk:false, dbMs:0, authOk:false, fnOk:false, fnMs:0, mailOk:false, icsRow:null, loadError: String(e) })
    } finally {
      setLoading(false)
    }
  }

  useEffect(()=>{ loadHealth() },[])

  const checks = health ? [
    { label:'Database (Supabase)',  ok:health.dbOk,   note: health.dbOk ? `Responding — ${health.dbMs}ms` : 'Not reachable' },
    { label:'Auth Session',         ok:health.authOk, note: health.authOk ? 'Admin session valid' : 'Session expired — re-login' },
    { label:'Edge Functions',       ok:health.fnOk,   note: health.fnOk ? `Deployed & responding — ${health.fnMs}ms` : 'send-email unreachable' },
    { label:'Webmail (SnappyMail)', ok:health.mailOk, note: health.mailOk ? 'webmail.taxrescrm.net:7443 reachable' : 'Not reachable — check OCI server' },
    { label:'ICS Watcher',          ok:true,           note: health.icsRow ? `Last auto-import: ${fmtAgo(health.icsRow.created_at)}` : 'Running — no imports yet' },
    { label:'Cloudflare Pages',      ok:true,           note: 'taxrescrm.app live (Cloudflare)' },
  ] : []

  return (
    <div style={{ padding:'28px 36px', maxWidth:900 }}>
      <div style={{ display:'flex',alignItems:'center',gap:12,marginBottom:24 }}>
        <div style={{ fontSize:22,fontWeight:800,color:'#fff' }}>💚 System Health</div>
        {lastRefresh && <span style={{ fontSize:11,color:'#475569',marginLeft:'auto' }}>Last checked {fmtAgo(lastRefresh.toISOString())} ET</span>}
        <button onClick={loadHealth} disabled={loading} style={{ ...S.btn('ghost'),fontSize:11,padding:'4px 12px' }}>{loading?'Checking…':'↻ Refresh'}</button>
      </div>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))', gap:14, marginBottom:28 }}>
        {[
          { label:'Active Offices',  val:health?.activeOff??'…', color:'#10b981' },
          { label:'Total Offices',   val:health?.offices??'…',   color:'#6366f1' },
          { label:'Total Seats',     val:health?.totalSeats??'…',color:'#f59e0b' },
          { label:'Total Clients',   val:health?.totalClients??'…',color:'#0ea5e9' },
        ].map(k=>(
          <div key={k.label} style={{ ...S.card,padding:'16px 18px' }}>
            <div style={{ fontSize:9,fontWeight:700,color:'#475569',textTransform:'uppercase',letterSpacing:'.06em' }}>{k.label}</div>
            <div style={{ fontSize:22,fontWeight:800,color:k.color,marginTop:4 }}>{loading && k.val==='…' ? '…' : k.val}</div>
          </div>
        ))}
      </div>
      <div style={{ ...S.card,padding:20 }}>
        {loading && !health ? <Spinner /> : checks.map(c=>(
          <div key={c.label} style={{ display:'flex',alignItems:'center',gap:12,padding:'10px 0',borderBottom:'1px solid rgba(99,102,241,.1)' }}>
            <span style={{ fontSize:16 }}>{c.ok ? '✅' : '❌'}</span>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:13,fontWeight:600,color:c.ok?'#e2e8f0':'#ef4444' }}>{c.label}</div>
              <div style={{ fontSize:11,color:'#475569' }}>{c.note}</div>
            </div>
            <span style={S.badge(c.ok?'#10b981':'#ef4444')}>{c.ok?'OK':'ERROR'}</span>
          </div>
        ))}
        {health?.loadError && <div style={{color:'#ef4444',fontSize:12,marginTop:8}}>Load error: {health.loadError}</div>}
      </div>
    </div>
  )
}

// ── Employee Lookup + Edit ───────────────────────────────────────────────────
const ACCESS_LEVELS = ['Super Admin','Admin','Manager','Tax Advisor','Tax Associate','Associate','Para','Sales Rep','Staff','Read Only','View Only']

function EmployeeEditModal({ emp, onClose, onSaved }) {
  const [form, setForm] = useState({
    name:   emp.name   || '',
    access: emp.access || emp.role || 'Tax Associate',
    role:   emp.role   || emp.access || 'Tax Associate',
    phone:  emp.phone  || '',
  })
  const [saving, setSaving]     = useState(false)
  const [resetting, setResetting] = useState(false)
  const [toast, setToast]       = useState(null)
  const toast_ = (msg,type='ok')=>{ setToast({msg,type}); setTimeout(()=>setToast(null),3500) }
  const fld = (k,v) => setForm(f=>({...f,[k]:v}))

  async function save() {
    setSaving(true)
    const { data, error } = await supabase.rpc('admin_update_employee_profile', {
      p_employee_id: emp.id,
      p_name: form.name,
      p_access: form.access,
      p_role: form.role,
      p_phone: form.phone,
    })
    setSaving(false)
    if (error || !data?.ok) { toast_(error?.message || 'Could not update employee','error'); return }
    toast_('✅ Employee updated')
    setTimeout(()=>{ onSaved(); onClose() }, 800)
  }

  async function resetPassword() {
    if (!confirm(`Send password reset email to ${emp.email}?`)) return
    setResetting(true)
    const { data, error } = await supabase.functions.invoke('taxres-family-password-reset', { body:{ email:emp.email, office:emp.tenant_code==='TRC-002'?'nashville':'' } })
    setResetting(false)
    if (error || data?.error) { toast_(data?.error || error?.message || 'Could not send password reset','error') }
    else { toast_(data?.message || `✅ Reset email requested for ${emp.email}`) }
  }

  return (
    <div style={{ position:'fixed',inset:0,background:'rgba(0,0,0,.75)',zIndex:9999,
      display:'flex',alignItems:'center',justifyContent:'center',padding:20 }}
      onClick={e=>e.target===e.currentTarget&&onClose()}>
      <div style={{ background:'#1a1830',border:'1px solid rgba(99,102,241,.35)',
        borderRadius:16,padding:28,width:480,maxWidth:'100%',position:'relative' }}>
        {toast && <Toast msg={toast.msg} type={toast.type} />}
        <div style={{ display:'flex',alignItems:'flex-start',justifyContent:'space-between',marginBottom:20 }}>
          <div>
            <div style={{ fontSize:18,fontWeight:800,color:'#fff' }}>{emp.name}</div>
            <div style={{ fontSize:12,color:'#6366f1',marginTop:2 }}>{emp.tenant_name||'—'}</div>
            <div style={{ fontSize:11,color:'#475569',marginTop:1 }}>Joined {fmtDate(emp.created_at)}</div>
          </div>
          <button onClick={onClose} style={{ background:'none',border:'none',color:'#64748b',
            fontSize:22,cursor:'pointer',lineHeight:1 }}>✕</button>
        </div>
        <div style={{ display:'flex',flexDirection:'column',gap:14 }}>
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:5 }}>Full Name</label>
            <input value={form.name} onChange={e=>fld('name',e.target.value)}
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',
                background:'rgba(255,255,255,.04)',color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:5 }}>Phone</label>
            <input value={form.phone} onChange={e=>fld('phone',e.target.value)} type="tel"
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',
                background:'rgba(255,255,255,.04)',color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:5 }}>Email</label>
            <input value={emp.email} disabled
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid rgba(99,102,241,.15)',
                background:'rgba(255,255,255,.02)',color:'#475569',fontSize:14,boxSizing:'border-box',cursor:'not-allowed' }}/>
            <div style={{ fontSize:11,color:'#334155',marginTop:3 }}>Email changes require Supabase Auth — use Reset Password below</div>
          </div>
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#6366f1',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:5 }}>Access Level</label>
            <select value={form.access} onChange={e=>{ fld('access',e.target.value); fld('role',e.target.value) }}
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,border:'1px solid rgba(99,102,241,.3)',
                background:'#1a1830',color:'#e2e8f0',fontSize:14 }}>
              {ACCESS_LEVELS.map(a=><option key={a} value={a}>{a}</option>)}
            </select>
            <div style={{ fontSize:11,color:'#334155',marginTop:4,lineHeight:1.5 }}>
              <strong style={{color:'#10b981'}}>Super Admin</strong> — full access including settings<br/>
              <strong style={{color:'#6366f1'}}>Admin</strong> — all client/lead/billing features<br/>
              <strong style={{color:'#0ea5e9'}}>Tax Associate</strong> — clients, leads, tasks, documents<br/>
              <strong style={{color:'#64748b'}}>Read Only</strong> — view only, no edits
            </div>
          </div>
        </div>
        <div style={{ marginTop:20,paddingTop:16,borderTop:'1px solid rgba(99,102,241,.15)',display:'flex',gap:10 }}>
          <button onClick={save} disabled={saving}
            style={{ ...S.btn('primary'),flex:1,justifyContent:'center',padding:'10px 0' }}>
            {saving?'Saving…':'💾 Save Changes'}
          </button>
          <button onClick={resetPassword} disabled={resetting}
            style={{ ...S.btn('ghost'),padding:'10px 16px',fontSize:12 }}>
            {resetting?'⏳':'🔑'} Reset Password
          </button>
        </div>
      </div>
    </div>
  )
}

function EmployeeLookup() {
  const [q,setQ]             = useState('')
  const [results,setResults] = useState(null)
  const [busy,setBusy]       = useState(false)
  const [selected,setSelected] = useState(null)
  const [error,setError]       = useState('')

  async function search() {
    if (!q.trim()) return
    setBusy(true)
    setError('')
    try {
      const { data, error } = await supabase.rpc('admin_search_employees', { p_query:q.trim(), p_limit:50 })
      if (error) throw error
      setResults(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err?.message || 'Employee lookup could not be completed.')
      setResults(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ padding:'28px 36px',maxWidth:900 }}>
      {selected && <EmployeeEditModal emp={selected} onClose={()=>setSelected(null)} onSaved={search} />}
      <div style={{ fontSize:22,fontWeight:800,color:'#fff',marginBottom:6 }}>👥 Employee Lookup</div>
      <div style={{ fontSize:14,color:'#475569',marginBottom:20 }}>
        Find any employee across every office. Click any row to view full profile, edit details, or reset password.
      </div>
      <div style={{ display:'flex',gap:10,marginBottom:20 }}>
        <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()}
          placeholder="Name or email…" autoFocus
          style={{ flex:1,padding:'11px 16px',borderRadius:10,border:'1px solid rgba(99,102,241,.3)',
            background:'rgba(255,255,255,.04)',color:'#e2e8f0',fontSize:14,outline:'none' }}/>
        <button onClick={search} disabled={busy||!q.trim()} style={{ ...S.btn('primary'),padding:'11px 24px' }}>
          {busy?'…':'Search'}
        </button>
      </div>
      {error && <div style={{marginBottom:14,padding:'10px 12px',borderRadius:8,background:'rgba(239,68,68,.08)',border:'1px solid rgba(239,68,68,.25)',color:'#fca5a5',fontSize:12}}>Employee lookup failed: {error}</div>}
      {results!==null && (results.length===0 ? (
        <div style={{ color:'#475569',fontSize:14 }}>No employees found.</div>
      ) : (
        <div style={S.card}>
          <table style={{ width:'100%',borderCollapse:'collapse',fontSize:13 }}>
            <thead><tr>{['Name','Email','Access Level','Office','Joined',''].map(h=>(
              <th key={h} style={S.th}>{h}</th>
            ))}</tr></thead>
            <tbody>
              {results.map(e=>(
                <tr key={e.id} style={{ cursor:'pointer' }} onClick={()=>setSelected(e)}>
                  <td style={{ ...S.td,color:'#e2e8f0',fontWeight:600 }}>
                    {e.avatar_url&&<img src={e.avatar_url} style={{ width:22,height:22,borderRadius:'50%',
                      marginRight:8,verticalAlign:'middle' }} onError={ev=>ev.target.style.display='none'}/>}
                    {e.name}
                  </td>
                  <td style={{ ...S.td,color:'#94a3b8' }}>{e.email}</td>
                  <td style={S.td}>
                    <span style={S.badge(
                      e.access==='Super Admin'?'#10b981':
                      e.access==='Admin'?'#6366f1':
                      e.access==='Tax Associate'?'#0ea5e9':'#64748b'
                    )}>{e.access||e.role}</span>
                  </td>
                  <td style={{ ...S.td,color:'#6366f1',fontWeight:600 }}>{e.tenant_name||'—'}</td>
                  <td style={{ ...S.td,color:'#475569' }}>{fmtDate(e.created_at)}</td>
                  <td style={S.td}>
                    <button onClick={ev=>{ev.stopPropagation();setSelected(e)}}
                      style={{ ...S.btn('ghost'),padding:'4px 12px',fontSize:11 }}>Edit →</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

// ── Platform Audit Log — recent, redacted and paginated ──────────────────────
function AuditLog() {
  const [rows,setRows] = useState([])
  const [total,setTotal] = useState(0)
  const [filter,setFilter] = useState('operations')
  const [page,setPage] = useState(0)
  const [refreshTick,setRefreshTick] = useState(0)
  const [loading,setLoading] = useState(true)
  const [loadError,setLoadError] = useState('')
  const pageSize = 50

  useEffect(()=>{
    let cancelled = false
    setLoading(true)
    setLoadError('')
    supabase.rpc('admin_get_audit_log_v2',{
      p_filter: filter, p_limit: pageSize, p_offset: page*pageSize,
    }).then(({data,error})=>{
      if (cancelled) return
      if (error || !Array.isArray(data?.items)) {
        setRows([])
        setTotal(0)
        setLoadError(error?.message || 'The platform audit response was incomplete.')
      } else {
        setRows(data.items)
        setTotal(Number(data.total || 0))
      }
    }).catch(error=>{
      if (!cancelled) { setRows([]); setTotal(0); setLoadError(String(error?.message || error)) }
    }).finally(()=>{ if (!cancelled) setLoading(false) })
    return ()=>{ cancelled=true }
  },[filter,page,refreshTick])

  const easternTime = date => {
    if (!date) return '—'
    const value = new Date(date)
    return Number.isNaN(value.getTime()) ? '—' : value.toLocaleString('en-US',{
      timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',
      hour:'numeric',minute:'2-digit',timeZoneName:'short',
    })
  }

  return (
    <div style={{ padding:'28px 36px', maxWidth:1240 }}>
      <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:12,marginBottom:12 }}>
        <h1 style={{ fontSize:22,fontWeight:800,color:'#fff',margin:0 }}>📋 Platform Audit Log</h1>
        <button onClick={()=>setRefreshTick(t=>t+1)} disabled={loading}
          style={{...S.btn('ghost'),fontSize:12}}>{loading?'Refreshing…':'Refresh events'}</button>
      </div>
      <p style={{fontSize:12,color:'#94a3b8',lineHeight:1.65,marginBottom:18}}>
        Immutable event history from administration, credentials, contracts, billing and booking workflows.
        Impersonation sessions are preserved separately so they do not bury operational activity.
        Sensitive tokens and credentials are removed by the server before results reach your browser.
      </p>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBottom:16}}>
        {[
          {key:'operations',label:'Operational events'},
          {key:'impersonation',label:'Impersonation history'},
          {key:'all',label:'All events'},
        ].map(option=><button key={option.key} onClick={()=>{setFilter(option.key);setPage(0)}}
          aria-pressed={filter===option.key}
          style={{...S.btn(filter===option.key?'primary':'ghost'),fontSize:11,padding:'7px 12px'}}>
          {option.label}
        </button>)}
        <span style={{fontSize:11,color:'#94a3b8',marginLeft:'auto'}}>
          {total.toLocaleString()} events · {page*pageSize+1}–{Math.min(total,(page+1)*pageSize)} shown
        </span>
      </div>
      {loadError && <div role="alert" style={{color:'#fca5a5',marginBottom:14}}>
        Audit history unavailable: {loadError}
      </div>}
      {loading ? <Spinner /> : rows.length===0 ? (
        <div style={{...S.card,padding:24,color:'#94a3b8'}}>
          No {filter==='impersonation'?'impersonation':'operational'} events match this view.
          {filter==='operations'?' Older sign-in sessions remain available under Impersonation history.':''}
        </div>
      ) : (
        <div style={{...S.card,overflowX:'auto'}}>
          <table style={{width:'100%',minWidth:800,borderCollapse:'collapse',fontSize:12}}>
            <thead><tr>{['When (Eastern)','Category','Action','Actor','Office / Subject','Details'].map(h=>
              <th key={h} style={S.th}>{h}</th>)}</tr></thead>
            <tbody>{rows.map(event=>(
              <tr key={event.id} style={{borderBottom:'1px solid rgba(99,102,241,.10)'}}>
                <td style={{...S.td,color:'#cbd5e1',whiteSpace:'nowrap'}}>{easternTime(event.created_at)}</td>
                <td style={{...S.td,color:'#a5b4fc'}}>{event.category || 'Admin'}</td>
                <td style={{...S.td,color:'#e2e8f0',fontWeight:700}}>{String(event.action||'').replace(/[_.]/g,' ')}</td>
                <td style={{...S.td,color:'#cbd5e1',overflowWrap:'anywhere'}}>{event.admin_email||'System'}</td>
                <td style={{...S.td,color:'#cbd5e1'}}>{event.target_name||'—'}</td>
                <td style={{...S.td,color:'#94a3b8',fontSize:11,overflowWrap:'anywhere'}}>
                  {event.detail && Object.keys(event.detail).length
                    ? Object.entries(event.detail).map(([key,value])=>`${key}: ${String(value)}`).join(' · ')
                    : '—'}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:16,gap:10}}>
        <button disabled={loading||page===0} onClick={()=>setPage(p=>Math.max(0,p-1))}
          style={{...S.btn('ghost'),fontSize:12}}>Previous</button>
        <span style={{color:'#94a3b8',fontSize:12}}>Page {page+1} of {Math.max(1,Math.ceil(total/pageSize))}</span>
        <button disabled={loading||(page+1)*pageSize>=total} onClick={()=>setPage(p=>p+1)}
          style={{...S.btn('ghost'),fontSize:12}}>Next</button>
      </div>
    </div>
  )
}

// ── Search ───────────────────────────────────────────────────────────────────
function Search() {
  const [q,setQ]=useState('')
  const [results,setResults]=useState(null)
  const [busy,setBusy]=useState(false)
  async function search(){
    if(!q.trim())return
    setBusy(true)
    const{data,error}=await supabase.rpc('admin_search_all',{p_query:q.trim()})
    setBusy(false)
    if(error){setResults([]);return}
    setResults(data||[])
  }
  return(
    <div style={{padding:'28px 36px',maxWidth:820}}>
      <div style={{fontSize:22,fontWeight:800,color:'#fff',marginBottom:6}}>🔍 Search All Offices</div>
      <div style={{fontSize:14,color:'#475569',marginBottom:20}}>Find any client or lead across every office by name, email, or phone.</div>
      <div style={{display:'flex',gap:10,marginBottom:20}}>
        <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()}
          placeholder="Name, email, or phone…" autoFocus
          style={{flex:1,padding:'11px 16px',borderRadius:10,border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',color:'#e2e8f0',fontSize:14,outline:'none'}}/>
        <button onClick={search} disabled={busy||!q.trim()} style={{...S.btn('primary'),padding:'11px 24px'}}>
          {busy?'…':'Search'}
        </button>
      </div>
      {results!==null&&(results.length===0?<div style={{color:'#475569',fontSize:14}}>No matches.</div>:(
        <div style={{display:'flex',flexDirection:'column',gap:8}}>
          {results.map(r=>(
            <div key={r.id} style={{...S.card,padding:'12px 16px',display:'flex',alignItems:'center',gap:12}}>
              <span style={S.badge(r.record_type==='client'?'#10b981':'#f59e0b')}>{r.record_type}</span>
              <div style={{flex:1}}>
                <div style={{fontWeight:700,color:'#e2e8f0'}}>{r.name}</div>
                <div style={{fontSize:12,color:'#64748b'}}>{[r.email,r.phone].filter(Boolean).join(' · ')||'—'}</div>
              </div>
              <div style={{fontSize:12,color:'#6366f1',fontWeight:600}}>{r.tenant_name}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

// ── Email (SnappyMail embed) ─────────────────────────────────────────────────
const WEBMAIL_URL = 'https://webmail.taxrescrm.net:7443'

function Email(){return(
  <div style={{display:'flex',flexDirection:'column',height:'100vh'}}>
    <div style={{padding:'16px 28px 10px',borderBottom:'1px solid #1e293b',display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
      <span style={{fontSize:18,fontWeight:800,color:'#fff'}}>📧 Email</span>
      <span style={{fontSize:13,color:'#475569'}}>romy@taxrescrm.net — powered by Stalwart</span>
      <a href={WEBMAIL_URL} target="_blank" rel="noreferrer"
        style={{marginLeft:'auto',fontSize:12,color:'#6366f1',textDecoration:'none'}}>Open in new tab ↗</a>
    </div>
    <iframe src={WEBMAIL_URL} title="SnappyMail"
      style={{flex:1,border:'none',width:'100%',background:'#0f172a'}}
      allow="clipboard-read; clipboard-write" />
  </div>
)}

// ── Training (screen-share training, admin context) ──────────────────────────
// Stamps FIRM with RomyLabs platform branding — never loads TCR practice tenant.
// Restores RomyLabs favicon on unmount so navigating away leaves no trace.
function AdminTraining(){
  const ss = useScreenShare()

  useEffect(()=>{
    // Set FIRM to RomyLabs platform identity — no DB call needed
    FIRM.name     = 'RomyLabs'
    FIRM.logoUrl  = '/romylabs-logo.png'
    FIRM.email    = 'romy@taxrescrm.net'
    FIRM.tenantId = 'a0000000-0000-0000-0000-000000000001'
    FIRM.loaded   = true
    document.title = 'RomyLabs — Command Center'
    return ()=>{
      // Restore RomyLabs favicon on unmount
      try {
        document.querySelectorAll("link[rel*='icon']").forEach(el => {
          el.href = '/romylabs-favicon.png'
        })
        document.title = 'RomyLabs — Command Center'
      } catch(_) {}
    }
  },[])

  return <TrainingPage/>
}

// ── Calendar (real CRM Calendar component, contained in the admin shell) ──────
// Must override to TCR tenant before rendering — romy@taxrescrm.net's own
// current_tenant_id() resolves TCR automatically, but if a demo impersonation
// was active in the same session this ensures the DB context is correct.
function AdminCalendar(){
  const [ready, setReady] = useState(false)

  useEffect(()=>{
    const prev = sessionStorage.getItem('admin_impersonation')
    sessionStorage.removeItem('admin_impersonation')
    // No override — current_tenant_id() resolves naturally from Romy's login (TCR)
    setReady(true)
    return ()=>{
      if (prev) sessionStorage.setItem('admin_impersonation', prev)
    }
  },[])
  if (!ready) return null
  // Wrap in a div with className="page-content" so Calendar's useEffect
  // escape hatch can find it and set overflow:hidden + padding:0.
  // Pre-set those values so there's no flash before the effect runs.
  // key="taxrescrm" forces a fresh mount so CalendarPage queries after the
  // tenant override is set — STABLE fn caching can otherwise return stale results.
  return (
    <div
      key="taxrescrm-calendar"
      className="page-content admin-calendar-scroll-viewport"
      style={{
        position: 'relative', overflowX: 'hidden', overflowY: 'auto',
        overscrollBehaviorY: 'contain', WebkitOverflowScrolling: 'touch',
        scrollbarWidth: 'none', msOverflowStyle: 'none',
        padding: 0, height: '100%', minHeight: 0, flex: 1,
      }}
    >
      <CalendarPage />
    </div>
  )
}

// ── Live Demo Launcher ───────────────────────────────────────────────────────
function LiveDemo() {
  return <DemoMgmt />
}

// ── Demo Setup Wizard ────────────────────────────────────────────────────────
// Lets Romy skin the demo tenant as either the generic TaxRes CRM demo
// or a custom prospect-specific version (their logo, name, color) in seconds.
// Only touches the settings row of the Nashville demo tenant — nothing else.

const GENERIC_DEFAULTS = {
  firm_name:   'Nashville Tax Solutions',
  logo_url:    '/assets/taxrescrm-logo.png',
  brand_color: '#6366f1',
  phone:       '(888) 334-5052',
  email:       'demo@taxrescrm.net',
  address:     '123 Demo Street, Nashville, TN 37201',
}

function DemoSetup() {
  const [current, setCurrent]     = useState(null)
  const [form, setForm]           = useState(GENERIC_DEFAULTS)
  const [saving, setSaving]       = useState(false)
  const [resetting, setResetting] = useState(false)
  const [toast, setToast]         = useState(null)
  const [logoFile, setLogoFile]   = useState(null)
  const [logoPreview, setLogoPreview] = useState(null)
  const navigate = useNavigate()

  const toast_ = (msg, type='ok') => { setToast({msg,type}); setTimeout(()=>setToast(null),4000) }
  const fld = (k,v) => setForm(f=>({...f,[k]:v}))

  useEffect(() => { loadCurrent() }, [])

  async function loadCurrent() {
    const { data } = await supabase.from('settings')
      .select('name,logourl,phone,email,address')
      .eq('tenant_id', DEMO_TENANT)
      .maybeSingle()
    if (data) {
      setCurrent(data)
      setForm(f => ({
        ...f,
        firm_name:  data.name  || f.firm_name,
        logo_url:   data.logourl || f.logo_url,
        phone:      data.phone || f.phone,
        email:      data.email || f.email,
        address:    data.address || f.address,
      }))
      setLogoPreview(data.logourl || null)
    }
  }

  function handleLogoFile(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setLogoFile(file)
    const reader = new FileReader()
    reader.onload = ev => setLogoPreview(ev.target.result)
    reader.readAsDataURL(file)
  }

  async function uploadLogo(file) {
    // Upload logo to Supabase storage — accessible from the browser
    const ext = file.name.split('.').pop() || 'png'
    const path = `demo-logos/prospect-logo-${Date.now()}.${ext}`
    const { data, error } = await supabase.storage
      .from('firm-assets')
      .upload(path, file, { upsert: true, contentType: file.type })
    if (error) throw new Error(error.message)
    const { data: urlData } = supabase.storage.from('firm-assets').getPublicUrl(path)
    return urlData.publicUrl
  }

  async function applyToDemo() {
    setSaving(true)
    try {
      let logoUrl = form.logo_url

      // Upload logo if a file was selected
      if (logoFile) {
        toast_('Uploading logo…', 'ok')
        logoUrl = await uploadLogo(logoFile)
        // Add cache buster so browser loads the new logo
        logoUrl = logoUrl + '?v=' + Date.now()
      }

      // Update the demo tenant settings
      const { error } = await supabase.from('settings').update({
        name:    form.firm_name,
        logourl: logoUrl,
        phone:   form.phone,
        email:   form.email,
        address: form.address,
      }).eq('tenant_id', DEMO_TENANT)

      if (error) throw error

      // Log the action
      await supabase.rpc('log_admin_action', {
        p_action: 'demo_customized',
        p_tenant_id: DEMO_TENANT,
        p_tenant_name: form.firm_name,
        p_detail: { firm_name: form.firm_name, logo_applied: !!logoFile }
      })

      toast_(`✅ Demo is now set up for ${form.firm_name}`)
      loadCurrent()
    } catch (e) {
      toast_(e.message, 'error')
    }
    setSaving(false)
  }

  async function resetToGeneric() {
    setResetting(true)
    try {
      const { error } = await supabase.from('settings').update({
        name:    'Nashville Tax Solutions',
        logourl: '/assets/taxrescrm-logo.png',
        phone:   '(888) 334-5052',
        email:   'demo@taxrescrm.net',
        address: '123 Demo Street, Nashville, TN 37201',
      }).eq('tenant_id', DEMO_TENANT)
      if (error) throw error
      setLogoFile(null)
      setLogoPreview('/assets/taxrescrm-logo.png')
      setForm(GENERIC_DEFAULTS)
      toast_('✅ Demo reset to generic TaxRes CRM defaults')
      loadCurrent()
    } catch (e) {
      toast_(e.message, 'error')
    }
    setResetting(false)
  }

  return (
    <div style={{ padding:'28px 36px', maxWidth:720 }}>
      {toast && <Toast msg={toast.msg} type={toast.type} />}

      <div style={{ marginBottom:28 }}>
        <div style={{ fontSize:22,fontWeight:800,color:'#fff',marginBottom:4 }}>🎨 Demo Setup</div>
        <div style={{ fontSize:14,color:'#64748b' }}>
          Customize the demo tenant for a specific prospect, or reset to generic TaxRes CRM defaults.
        </div>
      </div>

      {/* Mode toggle */}
      <div style={{ display:'flex',gap:12,marginBottom:28 }}>
        <div style={{ ...S.card,flex:1,padding:'18px 20px',cursor:'pointer',
          border: form.firm_name===GENERIC_DEFAULTS.firm_name
            ? '1px solid rgba(99,102,241,.5)' : '1px solid rgba(99,102,241,.2)' }}
          onClick={()=>{ setForm(GENERIC_DEFAULTS); setLogoFile(null); setLogoPreview(GENERIC_DEFAULTS.logo_url) }}>
          <div style={{ fontSize:24,marginBottom:6 }}>🎭</div>
          <div style={{ fontSize:13,fontWeight:700,color:'#fff' }}>Generic Demo</div>
          <div style={{ fontSize:11,color:'#475569',marginTop:2 }}>TaxRes CRM logo · Dummy Nashville data</div>
        </div>
        <div style={{ ...S.card,flex:1,padding:'18px 20px',
          border:'1px solid rgba(251,146,60,.3)',background:'rgba(251,146,60,.04)' }}>
          <div style={{ fontSize:24,marginBottom:6 }}>🏢</div>
          <div style={{ fontSize:13,fontWeight:700,color:'#fff' }}>Prospect Demo</div>
          <div style={{ fontSize:11,color:'#475569',marginTop:2 }}>Their logo · Their name · Their colors</div>
        </div>
      </div>

      {/* Form */}
      <div style={{ ...S.card,padding:24,marginBottom:20 }}>
        <div style={{ fontSize:12,fontWeight:700,color:'#6366f1',textTransform:'uppercase',
          letterSpacing:'.05em',marginBottom:18 }}>Demo Configuration</div>

        <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:16 }}>
          {/* Firm name */}
          <div style={{ gridColumn:'1/-1' }}>
            <label style={{ fontSize:11,fontWeight:700,color:'#94a3b8',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:6 }}>Firm Name *</label>
            <input value={form.firm_name} onChange={e=>fld('firm_name',e.target.value)}
              placeholder="e.g. Bennett Tax Resolution"
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,
                border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',
                color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>

          {/* Logo */}
          <div style={{ gridColumn:'1/-1' }}>
            <label style={{ fontSize:11,fontWeight:700,color:'#94a3b8',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:6 }}>Logo</label>
            <div style={{ display:'flex',gap:12,alignItems:'flex-start' }}>
              {/* Preview */}
              <div style={{ width:80,height:56,borderRadius:8,border:'1px solid rgba(99,102,241,.3)',
                background:'rgba(255,255,255,.06)',display:'flex',alignItems:'center',
                justifyContent:'center',flexShrink:0,overflow:'hidden',padding:6 }}>
                {logoPreview ? (
                  <img src={logoPreview} alt="Logo preview"
                    style={{ maxWidth:'100%',maxHeight:'100%',objectFit:'contain' }}
                    onError={e=>{e.target.style.display='none'}} />
                ) : (
                  <span style={{ fontSize:24 }}>🏢</span>
                )}
              </div>
              <div style={{ flex:1 }}>
                <label style={{ display:'inline-block',padding:'9px 16px',borderRadius:8,
                  border:'1px solid rgba(99,102,241,.35)',background:'rgba(99,102,241,.1)',
                  color:'#a5b4fc',fontSize:13,fontWeight:600,cursor:'pointer',marginBottom:8 }}>
                  📁 Upload Logo
                  <input type="file" accept="image/*" onChange={handleLogoFile}
                    style={{ display:'none' }} />
                </label>
                <div style={{ fontSize:11,color:'#475569' }}>
                  PNG, JPG, SVG · Recommended: transparent background, landscape format
                </div>
                <div style={{ marginTop:8 }}>
                  <input value={form.logo_url} onChange={e=>{fld('logo_url',e.target.value);setLogoPreview(e.target.value)}}
                    placeholder="Or paste a logo URL…"
                    style={{ width:'100%',padding:'8px 12px',borderRadius:6,
                      border:'1px solid rgba(99,102,241,.2)',background:'rgba(255,255,255,.03)',
                      color:'#94a3b8',fontSize:12,boxSizing:'border-box' }}/>
                </div>
              </div>
            </div>
          </div>

          {/* Phone */}
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#94a3b8',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:6 }}>Phone</label>
            <input value={form.phone} onChange={e=>fld('phone',e.target.value)}
              placeholder="(615) 555-0100"
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,
                border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',
                color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>

          {/* Email */}
          <div>
            <label style={{ fontSize:11,fontWeight:700,color:'#94a3b8',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:6 }}>Email</label>
            <input value={form.email} onChange={e=>fld('email',e.target.value)}
              placeholder="info@theirfirm.com"
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,
                border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',
                color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>

          {/* Address */}
          <div style={{ gridColumn:'1/-1' }}>
            <label style={{ fontSize:11,fontWeight:700,color:'#94a3b8',textTransform:'uppercase',
              letterSpacing:'.05em',display:'block',marginBottom:6 }}>Address</label>
            <input value={form.address} onChange={e=>fld('address',e.target.value)}
              placeholder="123 Main St, Nashville, TN 37201"
              style={{ width:'100%',padding:'10px 14px',borderRadius:8,
                border:'1px solid rgba(99,102,241,.3)',background:'rgba(255,255,255,.04)',
                color:'#e2e8f0',fontSize:14,boxSizing:'border-box' }}/>
          </div>
        </div>
      </div>

      {/* Preview */}
      <div style={{ ...S.card,padding:20,marginBottom:20,border:'1px solid rgba(99,102,241,.15)' }}>
        <div style={{ fontSize:11,fontWeight:700,color:'#475569',textTransform:'uppercase',
          letterSpacing:'.05em',marginBottom:12 }}>Preview — What the demo will show</div>
        <div style={{ display:'flex',alignItems:'center',gap:14 }}>
          {logoPreview && (
            <img src={logoPreview} alt="preview" style={{ height:40,objectFit:'contain' }}
              onError={e=>{e.target.style.display='none'}} />
          )}
          <div>
            <div style={{ fontSize:16,fontWeight:800,color:'#fff' }}>{form.firm_name||'—'}</div>
            <div style={{ fontSize:12,color:'#475569' }}>{form.phone} · {form.email}</div>
            <div style={{ fontSize:12,color:'#475569' }}>{form.address}</div>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div style={{ display:'flex',gap:12 }}>
        <button onClick={applyToDemo} disabled={saving||resetting}
          style={{ ...S.btn('primary'),flex:1,justifyContent:'center',padding:'12px 0',fontSize:14 }}>
          {saving ? '⏳ Applying…' : '✅ Apply to Demo'}
        </button>
        <button onClick={()=>navigate('/crm-admin/demo')} disabled={saving||resetting}
          style={{ ...S.btn('ghost'),padding:'12px 20px',fontSize:13 }}>
          🚀 Launch Demo
        </button>
        <button onClick={resetToGeneric} disabled={saving||resetting}
          style={{ ...S.btn('danger'),padding:'12px 20px',fontSize:13 }}>
          {resetting ? '⏳' : '↺'} Reset to Generic
        </button>
      </div>

      <div style={{ marginTop:14,fontSize:11,color:'#334155',lineHeight:1.6 }}>
        Changes apply immediately to the demo tenant. Click <strong style={{color:'#a5b4fc'}}>Launch Demo</strong> to open the live CRM.
        Use <strong style={{color:'#94a3b8'}}>Reset to Generic</strong> after the call to restore TaxRes CRM defaults.
      </div>
    </div>
  )
}

// ── Main Shell ───────────────────────────────────────────────────────────────
// ── Command Center primitives (module scope — must NOT be inside CommandCenter) ─
const CC = {
  card: (extra={}) => ({
    background:'rgba(255,255,255,.04)',
    border:'1px solid rgba(99,102,241,.18)',
    borderRadius:14,
    overflow:'hidden',
    ...extra,
  }),
  sectionLabel: { fontSize:10, fontWeight:800, color:'#475569', textTransform:'uppercase', letterSpacing:'.1em', marginBottom:12 },
  kpiCard: (color) => ({
    background:`linear-gradient(135deg, ${color}18, ${color}08)`,
    border:`1px solid ${color}30`,
    borderRadius:12,
    padding:'18px 20px',
    cursor:'pointer',
    transition:'transform .15s, box-shadow .15s',
  }),
}

function KPICard({ label, value, sub, color, icon, to, tabKey, onNav, onTab }) {
  const [hover, setHover] = useState(false)
  function handleClick() {
    if (tabKey && onTab) onTab(tabKey)
    else if (to && onNav) onNav(to)
  }
  return (
    <div
      onClick={handleClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        ...CC.kpiCard(color),
        transform: hover ? 'translateY(-3px)' : 'none',
        boxShadow: hover ? `0 8px 32px ${color}30` : 'none',
      }}
    >
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
        <div style={{ fontSize:10, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.07em' }}>{label}</div>
        <div style={{ fontSize:18, opacity:.5 }}>{icon}</div>
      </div>
      <div style={{ fontSize:30, fontWeight:900, color, lineHeight:1, marginTop:10 }}>{value ?? '—'}</div>
      {sub && <div style={{ fontSize:11, color:'#475569', marginTop:5 }}>{sub}</div>}
    </div>
  )
}

function MiniBar({ pct, color }) {
  return (
    <div style={{ height:6, background:'rgba(255,255,255,.06)', borderRadius:3, overflow:'hidden', flex:1 }}>
      <div style={{ height:'100%', width:`${Math.min(100,pct)}%`, background:color, borderRadius:3,
        transition:'width .6s ease', boxShadow:`0 0 8px ${color}60` }} />
    </div>
  )
}

function GoalBar({ label, current, target, unit, color }) {
  const available = current !== null && current !== undefined && Number.isFinite(Number(current))
  const pct = available ? Math.min(100, Math.round((Number(current)/target)*100)) : 0
  const fmt = (v) => v == null ? '—' : unit==='$' ? `$${Number(v).toLocaleString('en-US',{maximumFractionDigits:0})}` : `${Number(v).toLocaleString()}${unit!=='$'&&unit!=='demos'&&unit!=='firms'&&unit!=='visitors'&&unit!=='sessions'?' '+unit:''}`
  return (
    <div style={{ marginBottom:18 }}>
      <div style={{ display:'flex', justifyContent:'space-between', marginBottom:5 }}>
        <div style={{ fontSize:12, fontWeight:600, color:'#e2e8f0' }}>{label}</div>
        <div style={{ fontSize:11, color:'#64748b' }}>{fmt(current)} / {fmt(target)} · <span style={{ color }}>{available ? pct+'%' : 'Unavailable'}</span></div>
      </div>
      <MiniBar pct={pct} color={color} />
    </div>
  )
}

function StatusDot({ ok }) {
  if (ok === null) return <span style={{ fontSize:10, color:'#475569', fontWeight:600 }}>—</span>
  return <span style={{ display:'inline-block', width:8, height:8, borderRadius:'50%',
    background: ok ? '#10b981' : '#ef4444',
    boxShadow: ok ? '0 0 6px #10b98160' : '0 0 6px #ef444460' }} />
}



function ProductReportingSelector({ value, onChange, channel, gscConnected, activeGscProduct, registryProducts, marketingConnectedProducts=[], marketingConfiguredProducts=[], marketingBlockedProducts=[], seoConnectedProducts=[], clarityConnectedProducts=[], clarityConfiguredProducts=[] }) {
  // Derives entirely from romylabs_products registry — no hardcoded product list.
  // Integration status starts as 'pending' (setup needed) for all products.
  // Live GSC connection overrides the SEO badge when gscConnected===true for the active product.
  // Adding a new product to romylabs_products automatically makes it appear here — no frontend edit needed.
  if (!registryProducts || registryProducts.length === 0) {
    return <div style={{ fontSize:12, color:'#475569', marginBottom:22 }}>Loading products…</div>
  }
  const corporateReporting = ['seo','marketing'].includes(channel) ? [{
    key:       'romylabs',
    label:     'RomyLabs Corporate',
    icon:      '◆',
    color:     '#C6FF00',
    seo:       'implemented',
    marketing: 'implemented',
  }] : []
  const mapped = [...corporateReporting, ...registryProducts.map(r => ({
    key:       r.product_id,
    label:     r.name,
    icon:      r.icon_ref || '📦',
    color:     r.accent_color || '#6366f1',
    seo:       'pending',
    marketing: 'pending',
  }))]
  return (
    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(145px,1fr))', gap:8, marginBottom:18 }}>
      {mapped.map(p => {
        const status = p[channel]
        // Live GSC connection overrides static label for the active product on the SEO channel
        const isGscLive = channel === 'seo' && (seoConnectedProducts.includes(p.key) || (gscConnected && p.key === activeGscProduct))
        const isMarketingLive = channel === 'marketing' && (marketingConnectedProducts.includes(p.key) || marketingConfiguredProducts.includes(p.key))
        const isMarketingBlocked = channel === 'marketing' && marketingBlockedProducts.includes(p.key)
        const isClarityLive = channel === 'seo' && clarityConnectedProducts.includes(p.key)
        const isClarityConfigured = channel === 'seo' && clarityConfiguredProducts.includes(p.key)
        const statusLabel = isMarketingLive
          ? 'GA4 Connected'
          : isMarketingBlocked
          ? 'GA4 Needs Access'
          : isGscLive && isClarityLive
          ? 'GSC + Clarity'
          : isGscLive
          ? 'GSC Connected'
          : isClarityLive
          ? 'Clarity Connected'
          : isClarityConfigured
          ? (isGscLive ? 'GSC + Clarity Installed' : 'Clarity Tracking Installed')
          : status === 'connected' ? 'Connected'
          : status === 'implemented' ? `${channel === 'seo' ? 'SEO' : 'Analytics'} implemented · reporting pending`
          : 'Setup needed'
        const statusColor = isMarketingBlocked ? '#ef4444'
          : (status === 'connected' || isGscLive || isMarketingLive || isClarityLive) ? '#10b981'
          : isClarityConfigured ? '#fbbf24'
          : status === 'implemented' ? '#a78bfa'
          : '#f59e0b'
        return (
          <button key={p.key} onClick={() => onChange(p.key)} style={{
            minWidth:0, textAlign:'left', padding:'9px 10px', borderRadius:9, cursor:'pointer',
            background:value===p.key ? p.color+'20' : 'rgba(255,255,255,.025)',
            border:value===p.key ? `1px solid ${p.color}` : '1px solid rgba(255,255,255,.08)',
            color:'#fff'
          }}>
            <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3, minWidth:0 }}>
              <span style={{ fontSize:12, flex:'0 0 auto' }}>{p.icon}</span>
              <span style={{ fontSize:12, fontWeight:800, lineHeight:1.15, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{p.label}</span>
            </div>
            <div style={{ fontSize:9, lineHeight:1.2, color:statusColor, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>● {statusLabel}</div>

          </button>
        )
      })}
    </div>
  )
}

function ProductReportingSetup({ productKey, channel, registryProduct }) {
  // Registry-driven: no hardcoded REPORTING_PRODUCTS lookup.
  const label = registryProduct?.name || productKey
  const icon  = registryProduct?.icon_ref || '📦'
  const title = channel === 'marketing' ? 'Google Analytics 4 reporting' : 'SEO reporting'
  const details = `${label} does not have a dedicated ${channel === 'marketing' ? 'GA4 Data API connection' : 'Search Console data connection'} in the RomyLabs reporting hub yet.`
  return (
    <div style={{ ...CC.card(), padding:'30px', maxWidth:780 }}>
      <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:12 }}>
        <span style={{ fontSize:26 }}>{icon}</span>
        <div>
          <div style={{ fontSize:16, fontWeight:900, color:'#fff' }}>{label} — {title}</div>
        </div>
        <span style={{ marginLeft:'auto', fontSize:10, fontWeight:800, color:'#f59e0b', background:'rgba(245,158,11,.12)', padding:'4px 9px', borderRadius:12 }}>Reporting setup needed</span>
      </div>
      <div style={{ fontSize:13, lineHeight:1.7, color:'#94a3b8', marginBottom:18 }}>{details}</div>
      <div style={{ fontSize:11, color:'#475569', borderTop:'1px solid rgba(255,255,255,.07)', paddingTop:14 }}>
        No TaxRes data is shown here. This panel stays separate until {label}'s own connection is verified.
      </div>
    </div>
  )
}

// ── Products Tab ──────────────────────────────────────────────────────────────
// Shows cross-product metrics from platform_metrics table.
// Products tab — hub for all CRMs. Each card opens a live dashboard panel.
const PRODUCT_REGISTRY = [
  // ── ARCHITECTURE NOTE ────────────────────────────────────────────────────
  // PRODUCTS: TaxRes CRM (platform), Camvella, Arcvena, BocaSync, GroundIVO, Oculivo, Restore Relay, + planned verticals
  // ACTIVE TAXRES FAMILY: TaxRes, TCR, Nashville, Centurion. CloudCPA retired after merger.
  // connection: 'connected' | 'partial' | 'not_connected' — Command Center CRM platform-metrics feed only
  // lifecycleStage: 'live' | 'available' | 'building' | 'research' | 'internal'
  // brandStatus: 'branded' | 'working_name' | 'unnamed'
  // publicOnRomyLabs: bool — whether it appears on romylabs.com
  // commerciallyAvailable: bool

  // ── LIVE PRODUCTS ────────────────────────────────────────────────────────
  {
    key:        'taxres_crm',
    label:      'Tax Res CRM',
    icon:       '📊',
    color:      '#2563EB',
    industry:   'Tax Resolution',
    url:        'https://taxrescrm.app',
    appUrl:     'https://taxrescrm.app',
    websiteUrl: 'https://taxrescrm.net',
    lifecycleStage: 'live',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'Multi-tenant SaaS CRM for tax resolution firms',
    metricsUrl: 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=saas',
  },
  {
    key:        'camvella',
    label:      'Camvella',
    icon:       '🏘️',
    color:      '#0F766E',
    industry:   'HOA / Property Management',
    url:        'https://app.camvella.com',
    appUrl:     'https://app.camvella.com',
    websiteUrl: 'https://www.camvella.com',
    lifecycleStage: 'available',
    connection:     'connected',  // platform-metrics deployed 2026-08-23
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'HOA & community association management CRM',
    metricsUrl: 'https://fjqywulzsyfyzitneazb.supabase.co/functions/v1/platform-metrics',
  },
  {
    key:        'arcvena',
    label:      'Arcvena',
    icon:       '⚡',
    color:      '#00C2FF',
    industry:   'Electrical Contractors',
    url:        'https://app.arcvena.com',
    appUrl:     'https://app.arcvena.com',
    websiteUrl: 'https://www.arcvena.com',
    lifecycleStage: 'available', // product and public site are active; final reporting connection remains
    connection:     'connected', // live Arcvena platform metrics deployed and session-authenticated
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'Asset intelligence & job management for electrical contractors',
    metricsUrl: 'https://wzalqfxovxxszojfbnis.supabase.co/functions/v1/platform-metrics',
    nextMilestone: 'Verify Arcvena live metrics, GA4 Data API, and Search Console reporting'
  },
  {
    key:       'bocasync',
    label:     'BocaSync',
    icon:      '🦷',
    color:     '#1596A6',
    industry:  'Dental Practice Management',
    url:       'https://app.bocasync.com',
    appUrl:    'https://app.bocasync.com',
    websiteUrl: 'https://bocasync.com',
    lifecycleStage: 'available',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'Dental practice management CRM — scheduling, patient records, billing, and team management.',
    metricsUrl: 'https://zmejbkttzvaqzzbmjclz.supabase.co/functions/v1/platform-metrics',
    nextMilestone: 'Live platform metrics connected and verified',
  },
  {
    key:        'groundivo',
    label:      'GroundIVO',
    icon:       '🌿',
    color:      '#16a34a',
    industry:   'Landscaping & Field Service',
    url:        'https://app.groundivo.com',
    appUrl:     'https://app.groundivo.com',
    websiteUrl: 'https://groundivo.com',
    lifecycleStage: 'available',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'Field service CRM built for landscaping, lawn care, and pest control businesses.',
    metricsUrl: 'https://azclhgzfmppcgldmxmuu.supabase.co/functions/v1/platform-metrics',
    nextMilestone: 'Live platform metrics connected and verified',
  },

  {
    key:        'oculivo',
    label:      'Oculivo',
    icon:       '👁️',
    color:      '#7C3AED',
    industry:   'Eye Care',
    url:        'https://app.oculivo.com',
    appUrl:     'https://app.oculivo.com',
    websiteUrl: 'https://oculivo.com',
    lifecycleStage: 'available',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    desc:      'Eye-care CRM and practice operating system for optometry, ophthalmology, optical retail, and multi-location groups.',
    metricsUrl: 'https://czejdbdwaumbdepiswcu.supabase.co/functions/v1/platform-metrics',
    nextMilestone: 'Live platform metrics connected and verified',
    priorityRank:   1,
  },
  {
    key:        'restore_relay',
    label:      'Restore Relay',
    icon:       '🏚️',
    color:      '#C2410C',
    industry:   'Restoration & Roofing',
    url:        'https://restorerelay.com',
    appUrl:     'https://restorerelay.com/login',
    websiteUrl: 'https://restorerelay.com',
    lifecycleStage: 'available',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: true,
    commerciallyAvailable: true,
    nextToFinish:   false,
    priorityRank:   2,
    repo:            'taxresolutioncrm/restore-relay-crm',
    desc:      'Restoration and roofing CRM for claims, projects, customers, crews, documents, estimates, and field operations.',
    metricsUrl: 'https://yuwxzuybzuqnnldvdenx.supabase.co/functions/v1/platform-metrics',
    nextMilestone: 'Live platform metrics connected and verified',
  },
  {
    key:        'pool_crm',
    label:      'PoolVerge',
    icon:       '🏊',
    color:      '#0EA5E9',
    industry:   'Pool Service & Field Service',
    url:        null,
    appUrl:     null,
    websiteUrl: 'https://poolverge.com',
    lifecycleStage: 'live',
    connection:     'not_connected',
    brandStatus:    'approved',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Mobile-first CRM for pool service companies — customers, routes, scheduling, field work, billing, communications, and team operations.',
    metricsUrl: null,
    nextMilestone: 'Connect and verify production CRM metrics feed',
    priorityRank:   3,
  },
  {
    key:       'health_insurance',
    label:     'Health Insurance Agency CRM',
    icon:      '🏥',
    color:     '#14B8A6',
    industry:  'Health Insurance · ACA & Medicare',
    url:       null,
    lifecycleStage: 'building',
    connection:     'not_connected',
    brandStatus:    'working_name',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'ACA and Medicare CRM for sales, enrollment, compliance, client management, follow-up, communications, and agent workflows.',
    metricsUrl: null,
    nextMilestone: 'Finish product build, connect Supabase, then enable live platform metrics',
    priorityRank:   4,
  },
  {
    key:        'barbers_salons',
    label:      'ChairStyle',
    icon:       '✂️',
    color:      '#EC4899',
    industry:   'Barbers & Salons',
    url:        null,
    appUrl:     null,
    websiteUrl: 'https://romylabs.com/solutions/barber-salon-crm/',
    lifecycleStage: 'building',
    connection:     'not_connected',
    brandStatus:    'branded',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'ChairStyle (chairstyle.net) is in development for barbers, salons, stylists and multi-location beauty teams. Product website not launched.',
    metricsUrl: null,
    nextMilestone: 'Finish product build, connect Supabase, then enable live platform metrics',
    priorityRank:   5,
  },
  // ── TENANTS (not products — operational data, not product counts) ─────────
  {
    key:       'tax_case_review',
    label:     'Tax Case Review',
    icon:      '⚖️',
    color:     '#10b981',
    industry:  'Tax Resolution',
    isTenant:  true,  // customer/tenant — not a product
    url:       null,
    lifecycleStage: 'live',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      "Romy's own tax practice — origin CRM (TRC-001)",
    metricsUrl: 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=tcr',
    tenantId:  '61a89aef-0e7e-4ea2-b222-44ab2024655a',
  },
  {
    key:       'nashville',
    label:     'Nashville Tax Solutions',
    icon:      '🎸',
    color:     '#14b8a6',
    industry:  'Tax Resolution',
    isTenant:  true,
    url:       'https://nashville.taxrescrm.app',
    lifecycleStage: 'live',
    connection:     'connected',
    brandStatus:    'branded',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'TRC-002 — Nashville tenant on its own Supabase project',
    metricsUrl: 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=nash',
  },

  // ── PLANNED / RESEARCH CRM INITIATIVES ────────────────────────────────────
  {
    key:       'hvac_plumbing',
    label:     'HVAC / Plumbing CRM',
    icon:      '🔧',
    color:     '#64748b',
    industry:  'HVAC & Plumbing',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Field service CRM for HVAC and plumbing contractors',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'auto_repair',
    label:     'Auto Repair CRM',
    icon:      '🚗',
    color:     '#64748b',
    industry:  'Automotive / Auto Repair',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Shop management CRM for auto repair businesses',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'legal',
    label:     'Legal Practice CRM',
    icon:      '⚖️',
    color:     '#64748b',
    industry:  'Legal / Law Firm',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Client & case management for law firms and solo practitioners',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'real_estate',
    label:     'Real Estate CRM',
    icon:      '🏠',
    color:     '#64748b',
    industry:  'Real Estate',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Lead and transaction management for real estate agents and brokers',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'cleaning',
    label:     'Cleaning / Janitorial CRM',
    icon:      '🧹',
    color:     '#64748b',
    industry:  'Cleaning & Janitorial Services',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Scheduling and client management for cleaning businesses',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'med_spa',
    label:     'Med Spa CRM',
    icon:      '💆',
    color:     '#64748b',
    industry:  'Medical Spa / Aesthetics',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Appointment, treatment, and client management for med spas',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'home_care',
    label:     'Home Care CRM',
    icon:      '🏡',
    color:     '#64748b',
    industry:  'Home Care / Senior Care',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Caregiver scheduling and client management for home care agencies',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },
  {
    key:       'veterinary',
    label:     'Veterinary Practice CRM',
    icon:      '🐾',
    color:     '#64748b',
    industry:  'Veterinary / Animal Health',
    url:       null,
    lifecycleStage: 'research',
    connection:     'not_connected',
    brandStatus:    'unnamed',
    publicOnRomyLabs: false,
    commerciallyAvailable: false,
    desc:      'Patient records and appointment management for veterinary practices',
    metricsUrl: null,
    nextMilestone: 'Define product architecture / brand / build phase',
  },

]

function fmt$(n) { return n ? `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '—' }
function fmtN(n) { return n != null ? Number(n).toLocaleString() : '—' }
function ArcvenaOfficeOnboarding({ supabase, onCreated }) {
  const [form, setForm] = useState({
    company_name: '',
    owner_name: '',
    owner_email: '',
    timezone: 'America/New_York',
    subscription_status: 'TRIALING',
    trial_days: 14,
    monthly_rate_dollars: 0,
  })
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const field = (key, value) => setForm(current => ({ ...current, [key]: value }))

  async function createOffice(e) {
    e.preventDefault()
    const submitAction = e.nativeEvent?.submitter?.value
    const action = submitAction === 'stage' ? 'stage' : submitAction === 'prepare' ? 'prepare' : submitAction === 'send_access' ? 'send_access' : submitAction === 'prepare_platform_admin' ? 'prepare_platform_admin' : 'invite'
    setSaving(true)
    setError('')
    setResult(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.access_token) throw new Error('Admin session expired')
      const response = await fetch('https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/hub-proxy', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + session.access_token,
          'Content-Type': 'application/json',
          'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1weGd4ZnFkYnF1emtydnZlamtoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MTkwMDE4OTIsImV4cCI6MjAzNDU3Nzg5Mn0.zr0F_sV9-TJxO1wOST3VHr_n-5jPTpLY_AzEfKR1hSo',
        },
        body: JSON.stringify({
          action: 'onboard_arcvena',
          payload: { ...form, action, monthly_rate_cents: Math.round(Number(form.monthly_rate_dollars || 0) * 100) },
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Unable to create office')
      setResult(data)
      setForm(current => ({ ...current, company_name: '', owner_name: '', owner_email: '' }))
      onCreated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setSaving(false)
  }

  const inputStyle = {
    width:'100%', boxSizing:'border-box', background:'rgba(2,6,23,.72)',
    border:'1px solid rgba(139,92,246,.25)', color:'#e2e8f0',
    borderRadius:8, padding:'9px 11px', fontSize:12, outline:'none',
  }

  return (
    <div style={{ background:'rgba(139,92,246,.06)', border:'1px solid rgba(139,92,246,.25)',
      borderRadius:12, padding:'16px 18px', marginBottom:20 }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
        <div>
          <div style={{ fontSize:13, fontWeight:900, color:'#fff' }}>⚡ Create New Arcvena Office</div>
          <div style={{ fontSize:10, color:'#64748b', marginTop:3 }}>
            Save a shell draft, fully provision without email, or provision and send the Owner invitation.
          </div>
        </div>
        <span style={{ fontSize:9, color:'#10b981', background:'rgba(16,185,129,.1)', padding:'4px 8px', borderRadius:10 }}>
          PLATFORM ADMIN ONLY
        </span>
      </div>
      <form onSubmit={createOffice}>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
          <input required value={form.company_name} onChange={e=>field('company_name',e.target.value)}
            placeholder="Company legal name" style={inputStyle} />
          <input value={form.owner_name} onChange={e=>field('owner_name',e.target.value)}
            placeholder="Owner full name (required to invite)" style={inputStyle} />
          <input type="email" value={form.owner_email} onChange={e=>field('owner_email',e.target.value)}
            placeholder="Owner business email (required to invite)" style={inputStyle} />
          <select value={form.timezone} onChange={e=>field('timezone',e.target.value)} style={inputStyle}>
            <option value="America/New_York">Eastern Time</option>
            <option value="America/Chicago">Central Time</option>
            <option value="America/Denver">Mountain Time</option>
            <option value="America/Phoenix">Arizona Time</option>
            <option value="America/Los_Angeles">Pacific Time</option>
            <option value="America/Anchorage">Alaska Time</option>
            <option value="Pacific/Honolulu">Hawaii Time</option>
          </select>
          <select value={form.subscription_status} onChange={e=>field('subscription_status',e.target.value)} style={inputStyle}>
            <option value="TRIALING">Trial</option>
            <option value="ACTIVE">Active / approved pilot</option>
          </select>
          <input type="number" min="0" max="90" value={form.trial_days}
            disabled={form.subscription_status === 'ACTIVE'}
            onChange={e=>field('trial_days',Number(e.target.value))} placeholder="Trial days" style={inputStyle} />
          <input type="number" min="0" step="0.01" value={form.monthly_rate_dollars}
            onChange={e=>field('monthly_rate_dollars',Number(e.target.value))}
            placeholder="Monthly price ($)" style={inputStyle} />
        </div>
        {error && <div style={{ color:'#f87171', fontSize:11, marginTop:10 }}>{error}</div>}
        {result && (
          <div style={{ color:'#34d399', fontSize:11, marginTop:10 }}>
            {result.access_email_sent
              ? `Arcvena platform administrator access sent to ${result.platform_admin_email}.`
              : result.prepared_owner_access_sent
                ? `Prepared Owner access email sent to ${result.owner_email}. Tenant: ${result.tenant_id}`
              : result.invitation_sent
                ? `Office active. Owner invitation sent to ${result.owner_email}. Tenant: ${result.tenant_id}`
                : result.owner_account_prepared
                ? `Office fully provisioned. Owner account prepared without sending email. Tenant: ${result.tenant_id}`
                : `Draft saved. No email sent and no trial started. Tenant: ${result.tenant_id}`}
          </div>
        )}
        <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginTop:12 }}>
          <button type="submit" value="stage" disabled={saving}
            style={{ background:'rgba(139,92,246,.12)', color:'#c4b5fd', border:'1px solid rgba(139,92,246,.35)', borderRadius:8,
              padding:'9px 16px', fontSize:12, fontWeight:800, cursor:saving?'wait':'pointer', opacity:saving ? .65 : 1 }}>
            {saving ? 'Working…' : 'Save as Draft — No Email'}
          </button>
          <button type="submit" value="prepare" disabled={saving || !form.owner_name.trim() || !form.owner_email.trim()}
            style={{ background:'rgba(16,185,129,.12)', color:'#6ee7b7', border:'1px solid rgba(16,185,129,.35)', borderRadius:8,
              padding:'9px 16px', fontSize:12, fontWeight:800, cursor:saving?'wait':'pointer', opacity:(saving || !form.owner_name.trim() || !form.owner_email.trim()) ? .65 : 1 }}>
            {saving ? 'Working…' : 'Fully Provision — Send Email Later'}
          </button>
          <button type="submit" value="prepare_platform_admin" disabled={saving || !form.owner_name.trim() || !form.owner_email.trim()}
            style={{ background:'rgba(245,158,11,.12)', color:'#fcd34d', border:'1px solid rgba(245,158,11,.35)', borderRadius:8,
              padding:'9px 16px', fontSize:12, fontWeight:800, cursor:saving?'wait':'pointer', opacity:(saving || !form.owner_name.trim() || !form.owner_email.trim()) ? .65 : 1 }}>
            {saving ? 'Working…' : 'Set Up Platform Admin Login'}
          </button>
          <button type="submit" value="send_access" disabled={saving || !form.company_name.trim() || !form.owner_email.trim()}
            style={{ background:'rgba(14,165,233,.12)', color:'#7dd3fc', border:'1px solid rgba(14,165,233,.35)', borderRadius:8,
              padding:'9px 16px', fontSize:12, fontWeight:800, cursor:saving?'wait':'pointer', opacity:(saving || !form.company_name.trim() || !form.owner_email.trim()) ? .65 : 1 }}>
            {saving ? 'Working…' : 'Send Prepared Owner Access'}
          </button>
          <button type="submit" value="invite" disabled={saving || !form.owner_name.trim() || !form.owner_email.trim()}
            style={{ background:'#8b5cf6', color:'#fff', border:'none', borderRadius:8,
              padding:'9px 16px', fontSize:12, fontWeight:800, cursor:saving?'wait':'pointer', opacity:(saving || !form.owner_name.trim() || !form.owner_email.trim()) ? .65 : 1 }}>
            {saving ? 'Working…' : 'Create Office & Send Owner Invite'}
          </button>
        </div>
      </form>
    </div>
  )
}

function mergeProductRegistry(rows = []) {
  const staticProducts = PRODUCT_REGISTRY.filter(p => !p.isTenant)
  const byKey = new Map(staticProducts.map(p => [p.key, p]))
  for (const row of rows || []) {
    if (!row?.product_id || row.product_id === 'romylabs' || String(row.lifecycle || '').toLowerCase() === 'internal') continue
    const existing = byKey.get(row.product_id) || {}
    const supabaseUrl = String(row.supabase_url || '').replace(/\/$/, '')
    byKey.set(row.product_id, {
      key: row.product_id,
      label: row.name || existing.label || row.product_id,
      icon: row.icon_ref || existing.icon || '🧩',
      color: row.accent_color || existing.color || '#6366f1',
      industry: row.industry || existing.industry || 'Business Operations',
      url: row.app_url || row.marketing_url || existing.url || null,
      appUrl: row.app_url || existing.appUrl || null,
      websiteUrl: row.marketing_url || existing.websiteUrl || null,
      lifecycleStage: String(row.lifecycle || existing.lifecycleStage || 'building').toLowerCase(),
      connection: supabaseUrl ? 'connected' : (existing.connection || 'not_connected'),
      brandStatus: existing.brandStatus || 'branded',
      publicOnRomyLabs: row.public ?? existing.publicOnRomyLabs ?? false,
      commerciallyAvailable: ['live','available'].includes(String(row.lifecycle || '').toLowerCase()),
      desc: row.short_desc || row.description || existing.desc || '',
      metricsUrl: supabaseUrl ? `${supabaseUrl}/functions/v1/platform-metrics` : (existing.metricsUrl || null),
      nextMilestone: existing.nextMilestone,
      priorityRank: existing.priorityRank,
      registrySortOrder: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : null,
    })
  }
  return [...byKey.values()]
}

function ProductsTab({ supabase, taxresActivity = [] }) {
  const [productParams] = useSearchParams()
  const portfolioFilter = productParams.get('portfolio') || ''
  const [selected, setSelected]     = useState(null)
  const [liveData, setLiveData]     = useState({})
  const [loading, setLoading]       = useState({})
  const [filter, setFilter]         = useState('all') // 'all' | 'products' | 'tenants' | 'planned'
  const [taxresOps, setTaxresOps]   = useState(null)
  const [taxresLoading, setTaxresLoading] = useState(false)
  const [registryTenants, setRegistryTenants] = useState([])
  const [registryProducts, setRegistryProducts] = useState([])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [{ data, error }, { data: productRows, error: productError }] = await Promise.all([
        supabase.rpc('admin_romylabs_office_registry'),
        supabase.from('romylabs_products')
          .select('product_id,name,accent_color,icon_ref,industry,app_url,marketing_url,lifecycle,public,short_desc,description,supabase_url,active,sort_order')
          .eq('active', true),
      ])
      if (cancelled) return
      setRegistryProducts(productError ? [] : (productRows || []))
      if (error || !Array.isArray(data)) {
        setRegistryTenants([])
        return
      }
      const rows = data
        .filter(r => r?.product_key && r.product_key !== 'taxres_crm' && r.external_office_id)
        .map(r => {
          const cfg = EXTERNAL_OFFICE_PRODUCTS[r.product_key] || {
            label: r.product_key,
            color: '#6366f1',
            appUrl: null,
          }
          return {
            key: `${r.product_key}:${r.external_office_id}`,
            label: r.firm_name || `${cfg.label} Office`,
            icon: r.product_key === 'arcvena' ? '⚡' : '🏢',
            color: cfg.color,
            industry: `${cfg.label} Office`,
            isTenant: true,
            url: cfg.appUrl,
            appUrl: cfg.appUrl,
            lifecycleStage: 'live',
            connection: 'connected',
            brandStatus: 'branded',
            publicOnRomyLabs: false,
            commerciallyAvailable: false,
            desc: `${cfg.label} office · ${r.status || 'active'}`,
            metricsUrl: null,
            externalOfficeId: r.external_office_id,
          }
        })
      setRegistryTenants(rows)
    })()
    return () => { cancelled = true }
  }, [supabase])

  async function fetchMetrics(product) {
    if (!product.metricsUrl) return          // only fetch products with a connected endpoint
    if (loading[product.key]) return
    setLoading(l => ({ ...l, [product.key]: true }))
    try {
      // Route through hub-proxy — HUB_METRICS_SECRET never reaches the browser.
      // Browser sends its Supabase JWT; hub-proxy verifies platform_admin server-side.
      const session = (await supabase.auth.getSession())?.data?.session || (await supabase.auth.refreshSession())?.data?.session
      if (!session?.access_token) throw new Error('Not authenticated')
      const HUB_PROXY = 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/hub-proxy'
      let res = await fetch(HUB_PROXY, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ product: product.key }),
      })
      if (res.status === 401) {
        const retrySession = (await supabase.auth.refreshSession())?.data?.session
        if (retrySession?.access_token) {
          res = await fetch(HUB_PROXY, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${retrySession.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ product: product.key }),
          })
        }
      }
      const data = await res.json()
      setLiveData(d => ({ ...d, [product.key]: data }))
    } catch (e) {
      setLiveData(d => ({ ...d, [product.key]: { ok: false, error: String(e) } }))
    }
    setLoading(l => ({ ...l, [product.key]: false }))
  }

  async function loadTaxResOps() {
    if (taxresLoading || taxresOps) return
    setTaxresLoading(true)
    try {
      const [statsRes, tenantsRes] = await Promise.all([
        supabase.rpc('admin_command_center_stats'),
        supabase.rpc('admin_tenant_overview'),
      ])
      const stats   = statsRes.data || {}
      const tenants = tenantsRes.data || []
      setTaxresOps({ stats, tenants })
    } catch(e) { console.error('TaxRes ops load:', e) }
    setTaxresLoading(false)
  }

  function selectProduct(p) {
    setSelected(p)
    if (p.metricsUrl && !liveData[p.key]) fetchMetrics(p)
    if (p.key === 'taxres_crm') loadTaxResOps()
  }

  const CC = { card: (s={}) => ({ background: 'rgba(255,255,255,.04)', border: '1px solid rgba(99,102,241,.15)', borderRadius: 12, ...s }) }

  // ── Status helpers ──────────────────────────────────────────────────────
  const LIFECYCLE_LABEL = {
    live:      { label: '✅ Live',         color: '#10b981' },
    available: { label: '🟢 Available',    color: '#10b981' },
    coming:    { label: '🔜 Coming Soon',  color: '#8b5cf6' },
    building:  { label: '🔨 Building',     color: '#f59e0b' },
    research:  { label: '🔬 Research',     color: '#64748b' },
    internal:  { label: '🔒 Internal',     color: '#475569' },
  }
  const CONN_LABEL = {
    connected:     { label: 'Connected',     color: '#10b981', dot: '🟢' },
    partial:       { label: 'Partial',       color: '#f59e0b', dot: '🟡' },
    not_connected: { label: 'Not Connected', color: '#64748b', dot: '⚪' },
  }
  const BRAND_LABEL = {
    branded:      'Branded',
    working_name: 'Working Name',
    unnamed:      'Not Selected',
  }

  function getLifecycle(p) { return LIFECYCLE_LABEL[p.lifecycleStage] || { label: p.lifecycleStage, color: '#64748b' } }
  function connectionFor(p) {
    const snapshot = liveData[p.key]
    if (snapshot) return snapshot.ok === false ? 'partial' : 'connected'
    return p.connection || 'not_connected'
  }
  function getConn(p) {
    const status = connectionFor(p)
    return CONN_LABEL[status] || { label: status, color: '#64748b', dot: '⚪' }
  }

  // ── Portfolio counts and live connection health ─────────────────────────
  const products = mergeProductRegistry(registryProducts)
  const productMetricsKey = products
    .filter(p => p.metricsUrl && ['live','available'].includes(p.lifecycleStage) && p.key !== 'romylabs')
    .map(p => p.key).sort().join('|')

  useEffect(() => {
    if (!productMetricsKey) return
    let cancelled = false
    ;(async () => {
      try {
        const session = (await supabase.auth.getSession())?.data?.session || (await supabase.auth.refreshSession())?.data?.session
        if (!session?.access_token) throw new Error('Not authenticated')
        const keys = productMetricsKey.split('|').filter(Boolean)
        const res = await fetch('https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/hub-proxy', {
          method:'POST',
          headers:{Authorization:`Bearer ${session.access_token}`,'Content-Type':'application/json'},
          body:JSON.stringify({action:'metrics_batch',products:keys}),
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || body?.ok === false) throw new Error(body?.error || `Metrics batch failed (${res.status})`)
        const snapshots = {}
        for (const key of keys) {
          const item = body?.results?.[key]
          snapshots[key] = item && !item.error && Number(item.status||0)>=200 && Number(item.status||0)<300 && item.data?.ok !== false
            ? item.data
            : { ok:false, error:item?.error || item?.data?.error || 'Live metrics endpoint unavailable' }
        }
        if (!cancelled) setLiveData(prev => ({...prev,...snapshots}))
      } catch (e) {
        if (!cancelled) {
          const keys = productMetricsKey.split('|').filter(Boolean)
          setLiveData(prev => ({...prev,...Object.fromEntries(keys.map(key => [key,{ok:false,error:String(e?.message||e)}]))}))
        }
      }
    })()
    return () => { cancelled = true }
  }, [productMetricsKey, supabase])
  const staticTenants = PRODUCT_REGISTRY.filter(p => p.isTenant)
  const tenantKeys = new Set(staticTenants.map(p => p.key))
  const tenants = [...staticTenants, ...registryTenants.filter(p => !tenantKeys.has(p.key))]
  const liveCount     = products.filter(p => p.lifecycleStage === 'live' || p.lifecycleStage === 'available').length
  const comingCount   = products.filter(p => p.lifecycleStage === 'coming').length
  const buildingCount = products.filter(p => p.lifecycleStage === 'building').length
  const researchCount = products.filter(p => p.lifecycleStage === 'research').length
  const internalCount = products.filter(p => p.lifecycleStage === 'internal').length
  const connectedCount= products.filter(p => connectionFor(p) === 'connected').length
  const partialCount  = products.filter(p => connectionFor(p) === 'partial').length

  // ── Filtered list ───────────────────────────────────────────────────────
  const lifecycleOrder = { live:0, available:1, coming:2, internal:3, building:4, research:5 }
  const sortByLifecycle = (a, b) => {
    const lifecycleDiff = (lifecycleOrder[a.lifecycleStage] ?? 9) - (lifecycleOrder[b.lifecycleStage] ?? 9)
    if (lifecycleDiff !== 0) return lifecycleDiff
    if (a.lifecycleStage === 'building' && b.lifecycleStage === 'building' && a.registrySortOrder != null && b.registrySortOrder != null) {
      const registryDiff = a.registrySortOrder - b.registrySortOrder
      if (registryDiff !== 0) return registryDiff
    }
    if ((a.priorityRank ?? 999) !== (b.priorityRank ?? 999)) return (a.priorityRank ?? 999) - (b.priorityRank ?? 999)
    return 0
  }

  const portfolioFiltered = portfolioFilter === 'total' ? products
    : portfolioFilter === 'live' ? products.filter(p => ['live','available'].includes(p.lifecycleStage))
    : portfolioFilter === 'coming' ? products.filter(p => p.lifecycleStage === 'coming')
    : portfolioFilter === 'building' ? products.filter(p => p.lifecycleStage === 'building')
    : portfolioFilter === 'research' ? products.filter(p => p.lifecycleStage === 'research')
    : portfolioFilter === 'internal' ? products.filter(p => p.lifecycleStage === 'internal')
    : portfolioFilter === 'attention' ? products.filter(p => connectionFor(p) === 'partial' || (p.lifecycleStage === 'coming' && !p.metricsUrl))
    : portfolioFilter === 'connected' ? products.filter(p => connectionFor(p) === 'connected')
    : portfolioFilter === 'partial' ? products.filter(p => connectionFor(p) === 'partial')
    : portfolioFilter === 'not_connected' ? products.filter(p => connectionFor(p) === 'not_connected')
    : null

  const movePartialProductsDirectlyUnderRestore = (items) => {
    const list = [...items]
    const restoreIndex = list.findIndex(p => p.key === 'restore_relay')
    if (restoreIndex < 0) return list
    const trailingPartial = list
      .slice(restoreIndex + 1)
      .filter(p => !p.isTenant && connectionFor(p) === 'partial')
    if (!trailingPartial.length) return list
    const movingKeys = new Set(trailingPartial.map(p => p.key))
    const withoutMoving = list.filter(p => !movingKeys.has(p.key))
    const nextRestoreIndex = withoutMoving.findIndex(p => p.key === 'restore_relay')
    withoutMoving.splice(nextRestoreIndex + 1, 0, ...trailingPartial)
    return withoutMoving
  }

  const filteredBase = portfolioFiltered ? [...portfolioFiltered].sort(sortByLifecycle)
                     : filter === 'tenants' ? [...tenants].sort(sortByLifecycle)
                     : filter === 'planned'  ? products.filter(p => p.lifecycleStage === 'research')
                     : filter === 'products' ? products.filter(p => p.lifecycleStage !== 'research').sort(sortByLifecycle)
                     : [...products, ...tenants].sort(sortByLifecycle)
  // Run this last: registry order alone cannot protect Building entries from
  // the secondary connection-health rearrangement in the Products table.
  const filtered = placeBuildingCRMsAfterHealth(
    filter === 'tenants' || filter === 'planned'
      ? filteredBase
      : movePartialProductsDirectlyUnderRestore(filteredBase)
  )

  const BADGE = (txt, color) => (
    <span style={{ fontSize:9, fontWeight:700, padding:'2px 7px', borderRadius:20,
      background:`${color}15`, color, border:`1px solid ${color}30`, whiteSpace:'nowrap' }}>
      {txt}
    </span>
  )

  return (
    <div>
      {/* ── Portfolio summary bar ────────────────────────────────────────── */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(6,1fr)', gap:10, marginBottom:20 }}>
        {[
          { label:'Total Products',  val:products.length,  color:'#6366f1' },
          { label:'Live / Available',val:liveCount,        color:'#10b981' },
          { label:'Coming Soon',     val:comingCount,      color:'#8b5cf6' },
          { label:'Building',        val:buildingCount,    color:'#f59e0b' },
          { label:'Research',        val:researchCount,    color:'#64748b' },
          { label:'Tenants',         val:tenants.length,   color:'#14b8a6' },
        ].map(k => (
          <div key={k.label} style={{ background:`${k.color}10`, border:`1px solid ${k.color}20`,
            borderRadius:10, padding:'10px 14px', textAlign:'center' }}>
            <div style={{ fontSize:9, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:4 }}>{k.label}</div>
            <div style={{ fontSize:24, fontWeight:900, color:k.color }}>{k.val}</div>
          </div>
        ))}
      </div>

      {/* ── Integrations needed ────────────────────────────────────────── */}
      {(partialCount > 0) && (
        <div style={{ background:'rgba(245,158,11,.06)', border:'1px solid rgba(245,158,11,.25)',
          borderRadius:10, padding:'10px 16px', marginBottom:16,
          display:'flex', alignItems:'center', gap:10 }}>
          <span style={{ fontSize:16 }}>🟡</span>
          <div>
            <span style={{ fontSize:12, fontWeight:700, color:'#f59e0b' }}>Setup Needed</span>
            <span style={{ fontSize:12, color:'#94a3b8', marginLeft:8 }}>
              {partialCount} product{partialCount>1?'s':''} need live metrics attention
            </span>
          </div>
        </div>
      )}

      {/* ── Filter tabs ────────────────────────────────────────────────── */}
      <div style={{ display:'flex', gap:8, marginBottom:16 }}>
        {[
          { key:'all',      label:`All (${products.length + tenants.length})` },
          { key:'products', label:`Products (${products.filter(p=>p.lifecycleStage!=='research').length})` },
          { key:'planned',  label:`Research (${researchCount})` },
          { key:'tenants',  label:`Tenants (${tenants.length})` },
        ].map(f => (
          <button key={f.key} onClick={()=>{setFilter(f.key);setSelected(null)}}
            style={{ fontSize:11, fontWeight:700, padding:'6px 14px', borderRadius:8, cursor:'pointer',
              background: filter===f.key ? 'rgba(99,102,241,.2)' : 'rgba(255,255,255,.04)',
              color: filter===f.key ? '#a5b4fc' : '#64748b',
              border: filter===f.key ? '1px solid rgba(99,102,241,.4)' : '1px solid rgba(255,255,255,.08)' }}>
            {f.label}
          </button>
        ))}
      </div>

      <div style={{ display:'flex', gap:20, alignItems:'flex-start' }}>
        {/* ── Card Grid ─────────────────────────────────────────────────── */}
        <div style={{ flex: selected ? '0 0 360px' : '1', minWidth:0 }}>
          <div style={{ display:'grid', gridTemplateColumns: selected ? '1fr' : 'repeat(3,1fr)', gap:12 }}>
            {filtered.map(p => {
              const lc   = getLifecycle(p)
              const conn = getConn(p)
              const isSelected = selected?.key === p.key
              const isResearch = p.lifecycleStage === 'research'
              const isInternal = p.lifecycleStage === 'internal'
              const accentColor = isResearch ? '#64748b' : isInternal ? '#475569' : p.color
              return (
                <div key={p.key}
                  onClick={() => isSelected ? setSelected(null) : selectProduct(p)}
                  style={{
                    background: isSelected ? `${accentColor}12` : 'rgba(255,255,255,.04)',
                    border: isSelected ? `1px solid ${accentColor}` : `1px solid ${accentColor}30`,
                    borderRadius:12, padding:'16px 18px', cursor:'pointer', transition:'all .15s',
                    opacity: isResearch ? .75 : 1,
                  }}
                  onMouseEnter={e=>{ if(!isSelected){e.currentTarget.style.border=`1px solid ${accentColor}60`; e.currentTarget.style.background=`${accentColor}08`} }}
                  onMouseLeave={e=>{ if(!isSelected){e.currentTarget.style.border=`1px solid ${accentColor}30`; e.currentTarget.style.background='rgba(255,255,255,.04)'} }}
                >
                  {/* Card header */}
                  <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', marginBottom:8 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:9 }}>
                      <span style={{ fontSize:20 }}>{p.icon}</span>
                      <div>
                        <div style={{ fontSize:12, fontWeight:800, color:'#e2e8f0', lineHeight:1.2 }}>{p.label}</div>
                        <div style={{ fontSize:9, color:'#64748b', marginTop:2 }}>{p.industry}</div>
                      </div>
                    </div>
                    {/* Open button — shown whenever appUrl or url is available, regardless of metrics connection */}
                    {!isSelected && (p.tenantId || p.appUrl || p.url) && !isResearch && !isInternal && (
                      p.tenantId ? (
                        <button onClick={async e=>{e.stopPropagation();const{data:t}=await supabase.rpc('create_impersonation_token',{p_tenant_id:p.tenantId});if(t)window.open(`${window.location.origin}/impersonate?admin_token=${t}`,'_blank')}}
                          style={{ fontSize:10,color:'#fff',fontWeight:700,background:accentColor,padding:'3px 9px',borderRadius:6,border:'none',cursor:'pointer',flexShrink:0 }}>Open →</button>
                      ) : (
                        <a href={p.appUrl || p.url} target="_blank" rel="noreferrer" onClick={e=>e.stopPropagation()}
                          style={{ fontSize:10,color:'#fff',fontWeight:700,textDecoration:'none',background:accentColor,padding:'3px 9px',borderRadius:6,flexShrink:0 }}>Open →</a>
                      )
                    )}
                  </div>

                  {/* Status badges */}
                  <div style={{ display:'flex', flexWrap:'wrap', gap:4, marginBottom:8 }}>
                    {p.nextToFinish && BADGE('⭐ NEXT CRM TO FINISH', '#F97316')}
                    {BADGE(lc.label, lc.color)}
                    {BADGE(`${conn.dot} ${conn.label}`, conn.color)}
                    {p.isTenant && BADGE('Tenant', '#14b8a6')}
                  </div>

                  {/* Mini metrics or planned card info */}
                  {p.connection === 'connected' && liveData[p.key]?.ok && !isSelected ? (
                    <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:5 }}>
                      {[['MRR', fmt$(liveData[p.key].metrics?.mrr)],['Clients', fmtN(liveData[p.key].metrics?.active_clients)]].map(([l,v])=>(
                        <div key={l} style={{ background:'rgba(255,255,255,.03)', borderRadius:6, padding:'5px 7px' }}>
                          <div style={{ fontSize:8, color:'#334155', fontWeight:700, textTransform:'uppercase' }}>{l}</div>
                          <div style={{ fontSize:12, color:'#e2e8f0', fontWeight:700, marginTop:1 }}>{v}</div>
                        </div>
                      ))}
                    </div>
                  ) : isResearch || isInternal ? (
                    <div style={{ fontSize:10, color:'#475569', lineHeight:1.5 }}>
                      <div><span style={{ color:'#334155' }}>Brand:</span> {BRAND_LABEL[p.brandStatus]}</div>
                      <div><span style={{ color:'#334155' }}>Domain:</span> —</div>
                      {p.nextMilestone && <div style={{ marginTop:4, color:'#6366f1', fontStyle:'italic' }}>→ {p.nextMilestone}</div>}
                    </div>
                  ) : p.connection === 'partial' ? (
                    <div style={{ fontSize:10, color:'#f59e0b' }}>⚙ Metrics deploy pending</div>
                  ) : p.connection === 'not_connected' && !isResearch ? (
                    <div style={{ fontSize:10, color:'#334155' }}>Deploy platform-metrics to connect</div>
                  ) : null}

                  {loading[p.key] && <div style={{ fontSize:11, color:'#475569', marginTop:4 }}>Loading…</div>}
                </div>
              )
            })}
          </div>
        </div>

        {/* ── Detail Panel ─────────────────────────────────────────────── */}
        {selected && (
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ ...CC.card({ padding:0 }) }}>

              {/* Header */}
              <div style={{ padding:'18px 22px', borderBottom:'1px solid rgba(99,102,241,.1)',
                display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                <div style={{ display:'flex', alignItems:'center', gap:12 }}>
                  <span style={{ fontSize:26 }}>{selected.icon}</span>
                  <div>
                    <div style={{ fontSize:17, fontWeight:900, color:'#fff' }}>{selected.label}</div>
                    <div style={{ fontSize:11, color:'#475569', marginTop:2 }}>{selected.industry} · {selected.desc}</div>
                  </div>
                </div>
                <div style={{ display:'flex', gap:8, alignItems:'center' }}>
                  {selected.connection==='connected' && selected.tenantId && (
                    <button onClick={async()=>{const{data:t}=await supabase.rpc('create_impersonation_token',{p_tenant_id:selected.tenantId});if(t)window.open(`${window.location.origin}/impersonate?admin_token=${t}`,'_blank')}}
                      style={{ fontSize:12,color:'#fff',fontWeight:700,background:selected.color,padding:'7px 16px',borderRadius:8,border:'none',cursor:'pointer' }}>Open CRM →</button>
                  )}
                  {(selected.appUrl || selected.url) && !selected.tenantId && (
                    <a href={selected.appUrl || selected.url} target="_blank" rel="noreferrer"
                      style={{ fontSize:12,color:'#fff',fontWeight:700,textDecoration:'none',background:selected.color,padding:'7px 16px',borderRadius:8 }}>Open App →</a>
                  )}
                  {selected.websiteUrl && !selected.tenantId && (
                    <a href={selected.websiteUrl} target="_blank" rel="noreferrer"
                      style={{ fontSize:12,color:selected.color,fontWeight:700,textDecoration:'none',background:'rgba(99,102,241,.08)',border:`1px solid ${selected.color}33`,padding:'7px 16px',borderRadius:8 }}>Website →</a>
                  )}
                  {selected.metricsUrl && (
                    <button onClick={()=>fetchMetrics(selected)}
                      style={{ fontSize:11,color:'#6366f1',background:'rgba(99,102,241,.1)',border:'1px solid rgba(99,102,241,.2)',borderRadius:8,padding:'7px 14px',cursor:'pointer' }}>
                      ↻ Refresh
                    </button>
                  )}
                  <button onClick={()=>setSelected(null)}
                    style={{ fontSize:18,color:'#475569',background:'none',border:'none',cursor:'pointer',lineHeight:1 }}>×</button>
                </div>
              </div>

              {/* Body */}
              <div style={{ padding:'18px 22px' }}>

                {/* Status grid — always shown */}
                <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10, marginBottom:20 }}>
                  {[
                    { label:'Stage',      val: LIFECYCLE_LABEL[selected.lifecycleStage]?.label || selected.lifecycleStage },
                    { label:'CRM Metrics', val: `${getConn(selected).dot} ${getConn(selected).label}` },
                    { label:'Brand',      val: BRAND_LABEL[selected.brandStatus] || selected.brandStatus },
                    { label:'Domain',     val: selected.url || '—' },
                    { label:'Public',     val: selected.publicOnRomyLabs ? 'Yes — romylabs.com' : 'No' },
                    { label:'Commercial', val: selected.commerciallyAvailable ? 'Yes' : 'Not yet' },
                  ].map(k => (
                    <div key={k.label} style={{ background:'rgba(255,255,255,.03)', borderRadius:8, padding:'10px 12px' }}>
                      <div style={{ fontSize:9, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.06em' }}>{k.label}</div>
                      <div style={{ fontSize:12, color:'#e2e8f0', marginTop:4, wordBreak:'break-all' }}>{k.val}</div>
                    </div>
                  ))}
                </div>

                {selected.key === 'arcvena' && (
                  <ArcvenaOfficeOnboarding
                    supabase={supabase}
                    onCreated={() => fetchMetrics(selected)}
                  />
                )}

                {/* Next milestone for planned products */}
                {selected.nextMilestone && connectionFor(selected) !== 'connected' && (
                  <div style={{ background:'rgba(99,102,241,.08)', border:'1px solid rgba(99,102,241,.2)',
                    borderRadius:10, padding:'12px 16px', marginBottom:16 }}>
                    <div style={{ fontSize:10, fontWeight:700, color:'#6366f1', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:4 }}>Next Milestone</div>
                    <div style={{ fontSize:13, color:'#a5b4fc' }}>{selected.nextMilestone}</div>
                  </div>
                )}

                {/* Metrics for connected products */}
                {connectionFor(selected) === 'not_connected' ? (
                  <div style={{ textAlign:'center', padding:'32px 0', color:'#334155' }}>
                    <div style={{ fontSize:32, marginBottom:10 }}>
                      {selected.lifecycleStage==='research' ? '🔬' : selected.lifecycleStage==='internal' ? '🔒' : '🔌'}
                    </div>
                    <div style={{ fontSize:14, fontWeight:700, color:'#475569', marginBottom:8 }}>
                      {selected.lifecycleStage==='research' ? 'Research Stage — Not yet built'
                       : selected.lifecycleStage==='internal' ? 'Internal product — Not publicly marketed'
                       : 'No backend connected'}
                    </div>
                    <div style={{ fontSize:12, color:'#334155', maxWidth:340, margin:'0 auto', lineHeight:1.6 }}>
                      {selected.lifecycleStage==='research'
                        ? 'This product is in the research and planning phase. No backend, domain, or metrics have been set up yet. Data will populate here once the build phase begins.'
                        : selected.lifecycleStage==='internal'
                        ? 'This product operates internally. No live metrics are connected. Rebrand or migration needed before public launch.'
                        : 'No healthy live metrics endpoint is configured for this product yet.'}
                    </div>
                  </div>
                ) : connectionFor(selected) === 'partial' ? (
                  <div style={{ textAlign:'center', padding:'32px 0', color:'#334155' }}>
                    <div style={{ fontSize:32, marginBottom:10 }}>🟡</div>
                    <div style={{ fontSize:14, fontWeight:700, color:'#f59e0b', marginBottom:8 }}>Partial Connection</div>
                    <div style={{ fontSize:12, color:'#94a3b8', maxWidth:340, margin:'0 auto', lineHeight:1.6 }}>
                      {liveData[selected.key]?.error || 'The live metrics endpoint responded, but it is not healthy yet.'}
                    </div>
                  </div>
                ) : loading[selected.key] ? (
                  <div style={{ textAlign:'center', padding:'32px 0', color:'#475569', fontSize:13 }}>Loading live data…</div>
                ) : liveData[selected.key]?.ok === false ? (
                  <div style={{ textAlign:'center', padding:'32px 0' }}>
                    <div style={{ fontSize:13, color:'#ef4444', marginBottom:8 }}>Failed to load metrics</div>
                    <div style={{ fontSize:11, color:'#334155' }}>{liveData[selected.key]?.error}</div>
                  </div>
                ) : liveData[selected.key] ? (() => {
                  const d = liveData[selected.key]
                  const m = d.metrics || {}
                  return (
                    <div>
                      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10, marginBottom:20 }}>
                        {[
                          { label:'MRR',           value: fmt$(m.mrr),            color:'#10b981' },
                          { label:'ARR',           value: fmt$(m.arr),            color:'#6366f1' },
                          { label:'Active Clients',value: fmtN(m.active_clients), color:'#0ea5e9' },
                          { label:'Active Leads',  value: fmtN(m.active_leads),   color:'#8b5cf6' },
                          { label:'Active Offices',value: fmtN(m.active_offices), color:'#f59e0b' },
                          { label:'Total Offices', value: fmtN(m.total_offices),  color:'#f59e0b' },
                          { label:'Pending Tasks', value: fmtN(m.pending_tasks),  color:'#ef4444' },
                          { label:'Storage',       value: fmtBytes(m.storage_bytes), color:'#475569' },
                        ].map(k => (
                          <div key={k.label} style={{ background:`${k.color}10`, border:`1px solid ${k.color}25`, borderRadius:10, padding:'12px 14px' }}>
                            <div style={{ fontSize:9, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.07em' }}>{k.label}</div>
                            <div style={{ fontSize:20, fontWeight:900, color:k.color, marginTop:6 }}>{k.value}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16 }}>
                        {d.offices?.length > 0 && (
                          <div style={CC.card({ padding:'16px 18px' })}>
                            <div style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:12 }}>Offices / Tenants</div>
                            {d.offices.map((o, i) => (
                              <div key={o.id}
                                onClick={async()=>{const{data:t}=await supabase.rpc('create_impersonation_token',{p_tenant_id:o.id});if(t)window.open(`${window.location.origin}/impersonate?admin_token=${t}`,'_blank')}}
                                style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 0',
                                  borderBottom: i < d.offices.length-1 ? '1px solid rgba(99,102,241,.06)' : 'none',
                                  cursor:'pointer' }}
                                onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,.06)'}
                                onMouseLeave={e=>e.currentTarget.style.background='transparent'}>
                                <div>
                                  <div style={{ fontSize:12, fontWeight:600, color:'#e2e8f0' }}>{o.name} <span style={{ fontSize:10, color:'#334155' }}>↗</span></div>
                                  <div style={{ fontSize:10, color:'#475569' }}>Since {o.since || '—'}</div>
                                </div>
                                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                                  <span style={{ fontSize:11, fontWeight:700, color:'#10b981' }}>{fmt$(o.mrr)}/mo</span>
                                  <span style={{ fontSize:9, fontWeight:700, padding:'2px 7px', borderRadius:20,
                                    background: o.is_active ? 'rgba(16,185,129,.12)' : 'rgba(71,85,105,.12)',
                                    color: o.is_active ? '#10b981' : '#475569' }}>
                                    {o.is_active ? 'Active' : 'Inactive'}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {d.recent_activity?.length > 0 && (
                          <div style={CC.card({ padding:'16px 18px' })}>
                            <div style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:12 }}>Recent Activity</div>
                            {d.recent_activity.map((a, i) => (
                              <div key={i} style={{ padding:'8px 0', borderBottom: i < d.recent_activity.length-1 ? '1px solid rgba(99,102,241,.06)' : 'none' }}>
                                <div style={{ fontSize:11, color:'#94a3b8', lineHeight:1.5 }}>{a.text}</div>
                                <div style={{ fontSize:10, color:'#334155', marginTop:3 }}>{fmtAgo(a.at)} · {a.by || '—'}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div style={{ fontSize:10, color:'#334155', marginTop:14, textAlign:'right' }}>
                        Live data · fetched {fmtAgo(d.fetched_at)}
                      </div>
                    </div>
                  )
                })() : (
                  <div style={{ textAlign:'center', padding:'32px 0', color:'#475569', fontSize:13 }}>
                    Click Refresh to load live data
                  </div>
                )}

                {/* TaxRes-specific operational data — only shown when TaxRes is selected */}
                {selected.key === 'taxres_crm' && (() => {
                  if (taxresLoading) return <div style={{ textAlign:'center', padding:'20px 0', color:'#475569', fontSize:12 }}>Loading TaxRes operations…</div>
                  if (!taxresOps) return (
                    <div style={{ textAlign:'center', padding:'20px 0' }}>
                      <button onClick={loadTaxResOps} style={{ fontSize:12, color:'#6366f1', background:'rgba(99,102,241,.1)', border:'1px solid rgba(99,102,241,.2)', borderRadius:8, padding:'7px 14px', cursor:'pointer' }}>
                        Load TaxRes Operations Data
                      </button>
                    </div>
                  )
                  const { stats, tenants } = taxresOps
                  const activeTenants = tenants.filter(r=>r.status==='active')
                  const totalMRR      = tenants.reduce((s,r)=>s+Number(r.effective_monthly||0),0)
                  return (
                    <div style={{ marginTop:20, borderTop:'1px solid rgba(99,102,241,.1)', paddingTop:20 }}>
                      <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:12 }}>
                        TaxRes Operations &amp; Tenant Data
                      </div>
                      {/* Office / Revenue KPIs */}
                      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10, marginBottom:16 }}>
                        {[
                          { label:'Active Offices', val:activeTenants.length, color:'#10b981' },
                          { label:'Total Offices',  val:tenants.length,        color:'#6366f1' },
                          { label:'TaxRes MRR',     val:fmt$(totalMRR),        color:'#10b981' },
                          { label:'Total Seats',    val:tenants.reduce((s,r)=>s+Number(r.employee_count||0),0), color:'#f59e0b' },
                          { label:'Total Clients',  val:fmtN(tenants.reduce((s,r)=>s+Number(r.client_count||0),0)), color:'#0ea5e9' },
                          { label:'Total Leads',    val:fmtN(tenants.reduce((s,r)=>s+Number(r.lead_count||0),0)), color:'#8b5cf6' },
                          { label:'Pending E-Signs',val:fmtN(Number(stats.pending_esigns||0)), color:'#f59e0b' },
                          { label:'Demos Today',    val:fmtN(Number(stats.today_demos||0)),    color:'#ec4899' },
                        ].map(k => (
                          <div key={k.label} style={{ background:`${k.color}10`, border:`1px solid ${k.color}25`, borderRadius:10, padding:'10px 12px' }}>
                            <div style={{ fontSize:9, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.07em' }}>{k.label}</div>
                            <div style={{ fontSize:18, fontWeight:900, color:k.color, marginTop:4 }}>{k.val}</div>
                          </div>
                        ))}
                      </div>
                      {/* Tenant table */}
                      <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:8 }}>
                        Tenants / Offices
                      </div>
                      {tenants.map((t, i) => (
                        <div key={t.id}
                          onClick={async()=>{const{data:tk}=await supabase.rpc('create_impersonation_token',{p_tenant_id:t.id});if(tk)window.open(`${window.location.origin}/impersonate?admin_token=${tk}`,'_blank')}}
                          style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'10px 12px',
                            borderRadius:8, marginBottom:6, cursor:'pointer',
                            background:'rgba(255,255,255,.03)', border:'1px solid rgba(99,102,241,.06)' }}
                          onMouseEnter={e=>e.currentTarget.style.background='rgba(99,102,241,.08)'}
                          onMouseLeave={e=>e.currentTarget.style.background='rgba(255,255,255,.03)'}>
                          <div>
                            <div style={{ fontSize:13, fontWeight:700, color:'#e2e8f0' }}>{t.name} <span style={{ fontSize:10, color:'#334155' }}>↗ Open CRM</span></div>
                            <div style={{ fontSize:10, color:'#475569' }}>
                              {t.employee_count||0} seats · {t.client_count||0} clients · {t.lead_count||0} leads
                            </div>
                          </div>
                          <div style={{ textAlign:'right' }}>
                            <div style={{ fontSize:13, fontWeight:700, color:'#10b981' }}>{fmt$(Number(t.effective_monthly||0))}/mo</div>
                            <span style={{ fontSize:9, fontWeight:700, padding:'2px 8px', borderRadius:20,
                              background: t.status==='active'?'rgba(16,185,129,.12)':'rgba(71,85,105,.12)',
                              color: t.status==='active'?'#10b981':'#475569' }}>
                              {t.status==='active'?'Active':'Inactive'}
                            </span>
                          </div>
                        </div>
                      ))}
                      {/* IRS Deadlines */}
                      {(stats.upcoming_deadlines||[]).length > 0 && (<>
                        <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginTop:16, marginBottom:8 }}>
                          Upcoming IRS Deadlines
                        </div>
                        {(stats.upcoming_deadlines||[]).slice(0,5).map((d,i)=>{
                          const days = Math.ceil((new Date(d.dueDate)-new Date())/86400000)
                          return (
                            <div key={i} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', padding:'8px 12px',
                              borderRadius:8, marginBottom:4, background:'rgba(255,255,255,.02)' }}>
                              <div>
                                <div style={{ fontSize:12, color:'#e2e8f0', fontWeight:600 }}>{d.title}</div>
                                <div style={{ fontSize:10, color:'#475569' }}>{d.dueDate}</div>
                              </div>
                              <span style={{ fontSize:10, fontWeight:700, padding:'2px 9px', borderRadius:20,
                                background: days<=3?'rgba(239,68,68,.15)':'rgba(245,158,11,.15)',
                                color: days<=3?'#ef4444':'#f59e0b' }}>
                                {days<=0?'TODAY':days===1?'TOMORROW':`${days}d`}
                              </span>
                            </div>
                          )
                        })}
                      </>)}

                      {/* ── Recent TaxRes Activity ──────────────────────────── */}
                      <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginTop:20, marginBottom:8 }}>
                        Recent TaxRes Activity
                      </div>
                      {taxresActivity.length === 0 ? (
                        <div style={{ textAlign:'center', padding:'16px 0', color:'#334155', fontSize:12 }}>
                          No recent activity recorded yet.
                        </div>
                      ) : (
                        <div style={{ background:'rgba(255,255,255,.02)', borderRadius:10, overflow:'hidden', border:'1px solid rgba(99,102,241,.06)' }}>
                          {taxresActivity.slice(0, 15).map((a, i) => (
                            <div key={i} style={{ display:'flex', gap:10, padding:'9px 12px',
                              borderBottom: i < Math.min(taxresActivity.length,15)-1 ? '1px solid rgba(99,102,241,.06)' : 'none',
                              background: i%2===0 ? 'transparent' : 'rgba(255,255,255,.01)' }}>
                              <div style={{ fontSize:15, width:22, textAlign:'center', flexShrink:0, marginTop:1 }}>{a.icon}</div>
                              <div style={{ minWidth:0, flex:1 }}>
                                <div style={{ fontSize:12, color:'#e2e8f0', fontWeight:600 }}>{a.text}</div>
                                <div style={{ fontSize:10, color:'#475569', marginTop:2 }}>
                                  {a.sub ? `${a.sub} · ` : ''}{fmtAgo(a.ts)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}


// ── Sales Pipeline ────────────────────────────────────────────────────────────
const PIPELINE_STAGES = ['Prospect','Contacted','Interested','Demo Scheduled','Demo Completed','Proposal Sent','Negotiation','Won','Lost']
const STAGE_COLORS    = ['#64748b','#6366f1','#8b5cf6','#0ea5e9','#a855f7','#f59e0b','#f97316','#10b981','#ef4444']
// PRODUCTS: derived inside SalesPipeline from registryProducts prop — see below
const PRICING_LABELS = { monthly:'Monthly', perpetual:'Perpetual License', undecided:'Undecided' }
const ACTIVITY_ICONS = { note:'📝', call:'📞', email:'📧', demo:'🖥️', proposal:'📄', stage_change:'🔄', won:'🏆', lost:'❌', outreach_linkedin:'💼', outreach_email:'📤', outreach_phone:'📱', follow_up:'🔁', demo_booked:'📅', converted:'⭐' }

function SalesPipeline({ data, supabase, registryProducts }) {
  const [prospects, setProspects]     = useState(data?.sales?.prospects || [])
  const [selected, setSelected]       = useState(null)
  const [activities, setActivities]   = useState([])
  const [actLoading, setActLoading]   = useState(false)
  const [productFilter, setProductFilter] = useState('all')
  const [stageFilter, setStageFilter] = useState('all')
  const [showForm, setShowForm]       = useState(false)
  const [editMode, setEditMode]       = useState(false)
  const [form, setForm]               = useState({})
  const [saving, setSaving]           = useState(false)
  const [newNote, setNewNote]         = useState('')
  const [addingNote, setAddingNote]   = useState(false)
  const [activityType, setActivityType] = useState('note')
  const [toast, setToast]             = useState(null)
  const [pipelineError, setPipelineError] = useState('')
  const [pipelineLoading, setPipelineLoading] = useState(true)
  const [incomingBookings, setIncomingBookings] = useState([])
  const [bookingsError, setBookingsError] = useState('')
  const [bookingsLoading, setBookingsLoading] = useState(true)

  // PRODUCTS: derived from registry prop — auto-updates when new products are registered
  const PRODUCTS = [
    { value:'all', label:'All Products' },
    ...(registryProducts || []).map(r => ({ value: r.product_id, label: r.name }))
  ]

  function showToast(msg, ok=true) { setToast({msg,ok}); setTimeout(()=>setToast(null),3000) }

  // Refresh from the live sales table, rather than preserving an old initial snapshot.
  async function reload() {
    setPipelineLoading(true)
    try {
      const { data: rows, error } = await supabase.from('prospects')
        .select('*').order('created_at', { ascending: false })
      if (error) throw error
      setProspects(rows || [])
      setPipelineError('')
    } catch(error) {
      // Never render a silent zero as though a failed read meant no sales.
      setPipelineError(String(error?.message || error))
    } finally {
      setPipelineLoading(false)
    }
  }

  async function loadBookings() {
    setBookingsLoading(true)
    try {
      const { data: rows, error } = await supabase.from('romylabs_booking_alerts')
        .select('booking_id,product_id,lead_name,lead_email,appointment_type,appointment_date,appointment_time,booked_at,followup_status')
        .order('booked_at', {ascending:false}).limit(100)
      if (error) throw error
      setIncomingBookings(rows || [])
      setBookingsError('')
    } catch(error) {
      setBookingsError(String(error?.message || error))
    } finally {
      setBookingsLoading(false)
    }
  }
  useEffect(()=>{ reload(); loadBookings() },[])

  const unlinkedBookings = incomingBookings.filter(booking => {
    const email = String(booking.lead_email || '').trim().toLowerCase()
    return !prospects.some(p =>
      email && String(p.contact_email || '').trim().toLowerCase() === email &&
      (!booking.product_id || p.product === booking.product_id || booking.product_id === 'romylabs'))
  })

  // Load activities for selected prospect
  async function loadActivities(prospectId) {
    setActLoading(true)
    const { data: rows } = await supabase
      .from('prospect_activities')
      .select('*')
      .eq('prospect_id', prospectId)
      .order('created_at', { ascending: false })
    setActivities(rows || [])
    setActLoading(false)
  }

  useEffect(() => { if (selected) loadActivities(selected.id) }, [selected?.id])

  // ── Account/Firm filter — derived from live prospect records ──
  const [firmFilter, setFirmFilter] = React.useState('all')

  // Build firm list from prospects matching current productFilter
  const availableFirms = React.useMemo(() => {
    const base = productFilter === 'all' ? prospects : prospects.filter(p => p.product === productFilter)
    const seen = new Set()
    const firms = []
    for (const p of base) {
      if (p.firm_name && !seen.has(p.firm_name)) {
        seen.add(p.firm_name)
        firms.push({ name: p.firm_name, product: p.product })
      }
    }
    return firms.sort((a,b) => a.name.localeCompare(b.name))
  }, [prospects, productFilter])

  // Reset firm filter when product filter changes
  React.useEffect(() => { setFirmFilter('all') }, [productFilter])

  // Filtered list
  const filtered = prospects.filter(p => {
    if (productFilter !== 'all' && p.product !== productFilter) return false
    if (firmFilter !== 'all' && p.firm_name !== firmFilter) return false
    if (stageFilter !== 'all' && p.stage !== stageFilter) return false
    return true
  })

  // Derived metrics from filtered or all prospects
  const all = productFilter === 'all' ? prospects : prospects.filter(p => p.product === productFilter)
  const active = all.filter(p => !['Won','Lost'].includes(p.stage))
  const won = all.filter(p => p.stage === 'Won')
  const lost = all.filter(p => p.stage === 'Lost')
  const winRate = (won.length + lost.length) > 0 ? Math.round((won.length / (won.length + lost.length)) * 100) : 0
  const pipeline = active.reduce((s,p) => s + Number(p.mrr_potential || 0), 0)
  const wonRevenue = won.reduce((s,p) => s + (p.pricing_model==='perpetual' ? Number(p.perpetual_price||0) : Number(p.mrr_potential||0)*12), 0)

  const fmt$ = n => n ? `$${Number(n).toLocaleString('en-US',{maximumFractionDigits:0})}` : '—'
  const fmtDate = d => d ? new Date(d+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—'
  const fmtAgo2 = d => { if (!d) return '—'; const diff = Math.floor((Date.now()-new Date(d))/86400000); return diff===0?'Today':diff===1?'Yesterday':`${diff}d ago` }

  function stageColor(stage) {
    const i = PIPELINE_STAGES.indexOf(stage)
    return i >= 0 ? STAGE_COLORS[i] : '#475569'
  }

  // Save prospect (add or edit)
  async function saveProspect() {
    if (!form.firm_name?.trim()) { showToast('Firm name required', false); return }
    if (!form.product || !PRODUCTS.some(p => p.value === form.product && p.value !== 'all')) {
      showToast('Choose a registered product before saving', false); return
    }
    setSaving(true)
    const payload = {
      firm_name:          form.firm_name,
      contact_name:       form.contact_name || null,
      contact_email:      form.contact_email || null,
      contact_phone:      form.contact_phone || null,
      contact_linkedin:   form.contact_linkedin || null,
      company_url:        form.company_url || null,
      product:            form.product || 'taxres_crm',
      stage:              form.stage || 'Prospect',
      pricing_model:      form.pricing_model || 'undecided',
      seats:              form.seats ? Number(form.seats) : null,
      mrr_potential:      form.mrr_potential ? Number(form.mrr_potential) : null,
      perpetual_price:    form.perpetual_price ? Number(form.perpetual_price) : null,
      source:             form.source || null,
      source_campaign:    form.source_campaign || null,
      next_action:        form.next_action || null,
      next_followup:      form.next_followup || null,
      expected_close_date:form.expected_close_date || null,
      demo_date:          form.demo_date || null,
      notes:              form.notes || null,
      owner:              form.owner || 'info@romylabs.com',
      updated_at:         new Date().toISOString(),
    }
    if (editMode && form.id) {
      const { error } = await supabase.from('prospects').update(payload).eq('id', form.id)
      if (error) { showToast('Save failed: ' + error.message, false); setSaving(false); return }
      showToast('Saved ✓')
    } else {
      const { error } = await supabase.from('prospects').insert(payload)
      if (error) { showToast('Save failed: ' + error.message, false); setSaving(false); return }
      showToast('Prospect added ✓')
    }
    await reload()
    setShowForm(false)
    setEditMode(false)
    setForm({})
    setSaving(false)
  }

  async function addNote() {
    if (!newNote.trim() || !selected) return
    setAddingNote(true)
    await supabase.from('prospect_activities').insert({
      prospect_id: selected.id,
      activity_type: activityType,
      body: newNote.trim(),
      actor: 'info@romylabs.com',
    })
    setNewNote('')
    await loadActivities(selected.id)
    // Update last_contact
    await supabase.from('prospects').update({ last_contact: new Date().toISOString().slice(0,10), updated_at: new Date().toISOString() }).eq('id', selected.id)
    await reload()
    setAddingNote(false)
  }

  async function updateStage(prospect, newStage) {
    const extra = {}
    if (newStage === 'Won')  { extra.won_lost_date = new Date().toISOString().slice(0,10) }
    if (newStage === 'Lost') { extra.won_lost_date = new Date().toISOString().slice(0,10) }
    if (newStage === 'Demo Scheduled') { extra.demo_date = extra.demo_date || prospect.demo_date }
    if (newStage === 'Proposal Sent')  { extra.proposal_sent_date = new Date().toISOString().slice(0,10) }
    await supabase.from('prospects').update({ stage: newStage, ...extra, updated_at: new Date().toISOString() }).eq('id', prospect.id)
    await supabase.from('prospect_activities').insert({
      prospect_id: prospect.id,
      activity_type: 'stage_change',
      body: `Stage changed: ${prospect.stage} → ${newStage}`,
      actor: 'romy@taxrescrm.net',
    })
    await reload()
    setSelected(prev => prev?.id === prospect.id ? { ...prev, stage: newStage, ...extra } : prev)
    if (selected?.id === prospect.id) await loadActivities(prospect.id)
    showToast(`Moved to ${newStage} ✓`)
  }

  async function deleteProspect(id) {
    if (!window.confirm('Delete this prospect? This cannot be undone.')) return
    await supabase.from('prospects').delete().eq('id', id)
    setSelected(null)
    await reload()
    showToast('Deleted')
  }

  const CC2 = { card: s => ({ background:'rgba(255,255,255,.04)', border:'1px solid rgba(99,102,241,.15)', borderRadius:12, ...s }) }
  const inp = { background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.2)', borderRadius:8, color:'#e2e8f0', fontSize:13, padding:'8px 12px', width:'100%', boxSizing:'border-box' }
  const lbl = { fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:5, display:'block' }

  return (
    <div style={{ position:'relative' }}>
      {toast && (
        <div style={{ position:'fixed', top:20, right:20, zIndex:9999, padding:'10px 18px', borderRadius:8,
          background: toast.ok ? 'rgba(16,185,129,.9)' : 'rgba(239,68,68,.9)',
          color:'#fff', fontSize:13, fontWeight:600, boxShadow:'0 4px 20px rgba(0,0,0,.4)' }}>
          {toast.msg}
        </div>
      )}

      {/* Inbound booking alerts are leads, not automatically qualified sales opportunities. */}
      <section style={{...CC2.card({padding:'15px 18px',marginBottom:18})}} aria-label="Incoming booking leads">
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',gap:10}}>
          <div>
            <strong style={{color:'#fff',fontSize:13}}>Sales opportunities and incoming bookings</strong>
            <p style={{color:'#94a3b8',fontSize:12,margin:'5px 0 0',lineHeight:1.55}}>
              Pipeline numbers measure qualified RomyLabs sales prospects. Product CRM customer leads are separate.
              Booking alerts below can be reviewed and added deliberately without fabricating opportunities.
            </p>
          </div>
          <button onClick={()=>{reload();loadBookings()}} disabled={pipelineLoading || bookingsLoading}
            style={{...S.btn('ghost'),fontSize:11}}>
            {pipelineLoading || bookingsLoading ? 'Refreshing…' : 'Refresh sales & bookings'}
          </button>
        </div>
        {pipelineError && <p role="alert" style={{color:'#fca5a5',fontSize:12,marginTop:12}}>Unable to load sales prospects: {pipelineError}</p>}
        {bookingsError && <p role="alert" style={{color:'#fca5a5',fontSize:12,marginTop:12}}>Unable to load booking alerts: {bookingsError}</p>}
        {unlinkedBookings.length>0 && <div style={{marginTop:14,borderTop:'1px solid rgba(99,102,241,.2)',paddingTop:12}}>
          <strong style={{fontSize:12,color:'#c6ff00'}}>{unlinkedBookings.length} incoming booking alert{unlinkedBookings.length===1?'':'s'} not linked to a sales prospect</strong>
          {unlinkedBookings.slice(0,10).map(booking=>(
            <div key={booking.booking_id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,padding:'10px 0',borderBottom:'1px solid rgba(99,102,241,.1)'}}>
              <div style={{minWidth:0}}>
                <div style={{color:'#e2e8f0',fontSize:12,fontWeight:700}}>{booking.lead_name||'New booking'} · {booking.product_id||'RomyLabs'}</div>
                <div style={{color:'#94a3b8',fontSize:11,overflowWrap:'anywhere'}}>
                  {booking.lead_email||'No contact email'} · {booking.appointment_date||'Date not supplied'} {booking.appointment_time||''}
                </div>
              </div>
              <button disabled={pipelineLoading} onClick={()=>{
                const product = PRODUCTS.find(p=>p.value === booking.product_id)?.value || ''
                setForm({
                  firm_name:booking.lead_name||'',contact_name:booking.lead_name||'',
                  contact_email:booking.lead_email||'',product,stage:'Prospect',pricing_model:'undecided',
                  source:'RomyLabs booking',notes:`Booking reference: ${booking.booking_id}. ${booking.appointment_type||''} ${booking.appointment_date||''} ${booking.appointment_time||''}`,
                })
                setEditMode(false);setShowForm(true)
              }} style={{...S.btn('ghost'),flexShrink:0,fontSize:11,padding:'7px 10px'}}>Review as Prospect</button>
            </div>
          ))}
          {unlinkedBookings.length>10 && <span style={{fontSize:11,color:'#94a3b8'}}>Showing 10 recent alerts. Use booking management for the complete history.</span>}
        </div>}
        {!bookingsLoading && !bookingsError && unlinkedBookings.length===0 && <p style={{color:'#94a3b8',fontSize:11,margin:'10px 0 0'}}>No unlinked incoming booking alerts.</p>}
      </section>

      {/* ── KPI Row ── */}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:10, marginBottom:20 }}>
        {[
          { label:'Total Prospects',    value:all.length,                icon:'🎯', color:'#6366f1' },
          { label:'Active Opps',         value:active.length,             icon:'📊', color:'#8b5cf6' },
          { label:'Demos Scheduled',    value:all.filter(p=>p.stage==='Demo Scheduled').length, icon:'📅', color:'#0ea5e9' },
          { label:'Proposals Out',      value:all.filter(p=>['Proposal Sent','Negotiation'].includes(p.stage)).length, icon:'📄', color:'#f59e0b' },
          { label:'Pipeline Value',     value:`$${(pipeline*12).toLocaleString('en-US',{maximumFractionDigits:0})}/yr`, icon:'💼', color:'#f97316' },
          { label:'Won Revenue',        value:fmt$(wonRevenue),           icon:'🏆', color:'#10b981' },
          { label:'Lost',               value:lost.length,                icon:'❌', color:'#ef4444' },
          { label:'Win Rate',           value:`${winRate}%`,              icon:'📈', color:'#10b981' },
        ].map(k => (
          <div key={k.label} style={{ background:`${k.color}10`, border:`1px solid ${k.color}25`, borderRadius:10, padding:'14px 16px' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
              <div style={{ fontSize:9, fontWeight:700, color:'#64748b', textTransform:'uppercase', letterSpacing:'.07em' }}>{k.label}</div>
              <span style={{ fontSize:16, opacity:.5 }}>{k.icon}</span>
            </div>
            <div style={{ fontSize:22, fontWeight:900, color:k.color, marginTop:6 }}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* ── Source attribution ── */}
      {(() => {
        const sources = {}
        all.forEach(p => { const s = p.source || 'Unknown'; sources[s] = (sources[s]||0)+1 })
        const sorted = Object.entries(sources).sort((a,b)=>b[1]-a[1])
        if (sorted.length === 0) return null
        return (
          <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginBottom:16 }}>
            <span style={{ fontSize:10, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em', alignSelf:'center' }}>By source:</span>
            {sorted.map(([src,cnt]) => (
              <span key={src} onClick={() => setStageFilter('all')} style={{ fontSize:11, fontWeight:600, padding:'3px 10px', borderRadius:20,
                background:'rgba(99,102,241,.1)', border:'1px solid rgba(99,102,241,.2)', color:'#a5b4fc', cursor:'default' }}>
                {src} ({cnt})
              </span>
            ))}
          </div>
        )
      })()}

      {/* ── Funnel ── */}
      <div style={{ ...CC2.card({ padding:'20px 24px', marginBottom:18 }) }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
          <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em' }}>Pipeline Funnel</div>
          <div style={{ display:'flex', gap:6 }}>
            {PRODUCTS.map(p => (
              <button key={p.value} onClick={() => setProductFilter(p.value)} style={{
                padding:'3px 10px', borderRadius:20, border:'none', cursor:'pointer', fontSize:10, fontWeight:700,
                background: productFilter===p.value ? 'rgba(99,102,241,.4)' : 'rgba(255,255,255,.05)',
                color: productFilter===p.value ? '#a5b4fc' : '#64748b',
              }}>{p.label}</button>
            ))}
          </div>
          {/* ── Account/Firm selector ── */}
          {availableFirms.length > 0 && (
            <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:10 }}>
              <span style={{ fontSize:9, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em' }}>Account / Firm:</span>
              <select value={firmFilter} onChange={e=>setFirmFilter(e.target.value)}
                style={{ fontSize:11, fontWeight:700, background:'rgba(99,102,241,.12)',
                  border:'1px solid rgba(99,102,241,.25)', borderRadius:6, color:'#e2e8f0',
                  padding:'3px 8px', cursor:'pointer' }}>
                <option value="all">All Firms</option>
                {availableFirms.map(f=>(
                  <option key={f.name} value={f.name}>{f.name}</option>
                ))}
              </select>
              {firmFilter !== 'all' && (
                <button onClick={()=>setFirmFilter('all')}
                  style={{ fontSize:10, background:'none', border:'none', color:'#64748b', cursor:'pointer' }}>
                  × Clear
                </button>
              )}
            </div>
          )}
        </div>
        <div style={{ display:'flex', gap:3, alignItems:'flex-end', height:100, marginBottom:12 }}>
          {PIPELINE_STAGES.map((stage, i) => {
            const count = (productFilter==='all' ? all : all).filter(p=>p.stage===stage).length
            const maxCount = Math.max(...PIPELINE_STAGES.map(s => all.filter(p=>p.stage===s).length), 1)
            const h = Math.max(12, Math.round((count/maxCount)*88))
            return (
              <div key={stage} onClick={() => setStageFilter(stageFilter===stage?'all':stage)}
                style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', gap:3, cursor:'pointer' }}>
                <div style={{ fontSize:12, fontWeight:900, color:STAGE_COLORS[i] }}>{count}</div>
                <div style={{ width:'100%', height:h,
                  background: stageFilter===stage ? STAGE_COLORS[i] : `linear-gradient(to top, ${STAGE_COLORS[i]}70, ${STAGE_COLORS[i]}20)`,
                  border:`1px solid ${STAGE_COLORS[i]}50`, borderRadius:'4px 4px 0 0', transition:'all .2s' }} />
              </div>
            )
          })}
        </div>
        <div style={{ display:'flex', gap:3 }}>
          {PIPELINE_STAGES.map((s,i) => (
            <div key={s} style={{ flex:1, textAlign:'center', fontSize:8, color: stageFilter===s?STAGE_COLORS[i]:'#334155',
              fontWeight:700, textTransform:'uppercase', letterSpacing:'.03em', lineHeight:1.3 }}>{s}</div>
          ))}
        </div>
        {stageFilter !== 'all' && (
          <div style={{ marginTop:10, textAlign:'center' }}>
            <button onClick={() => setStageFilter('all')} style={{ ...S.btn('ghost'), fontSize:11, padding:'4px 12px' }}>
              Clear filter ×
            </button>
          </div>
        )}
      </div>

      {/* ── Prospect Table + Detail ── */}
      <div style={{ display:'grid', gridTemplateColumns: selected ? '1fr 400px' : '1fr', gap:16, alignItems:'start' }}>

        {/* Table */}
        <div style={CC2.card({ padding:'0' })}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'16px 20px', borderBottom:'1px solid rgba(99,102,241,.1)' }}>
            <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em' }}>
              {filtered.length} Prospect{filtered.length!==1?'s':''}{stageFilter!=='all'?` · ${stageFilter}`:''}
            </div>
            <button onClick={() => { setShowForm(true); setEditMode(false); setForm({ product:'taxres_crm', stage:'Prospect', pricing_model:'undecided', owner:'romy@taxrescrm.net' }) }}
              style={{ ...S.btn('primary'), fontSize:11, padding:'6px 14px' }}>
              + Add Prospect
            </button>
          </div>
          {filtered.length === 0 ? (
            <div style={{ padding:32, textAlign:'center', color:'#475569', fontSize:13 }}>No prospects match the current filter.</div>
          ) : (
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
              <thead>
                <tr>{['Firm / Contact','Product','Stage','Value','Next Follow-up','Last Contact'].map(h=>(
                  <th key={h} style={{ textAlign:'left', padding:'8px 14px', fontSize:9, fontWeight:700, color:'#475569',
                    textTransform:'uppercase', letterSpacing:'.05em', borderBottom:'1px solid rgba(99,102,241,.12)', whiteSpace:'nowrap' }}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {filtered.map((p,i) => (
                  <tr key={p.id} onClick={() => setSelected(selected?.id===p.id ? null : p)}
                    style={{ cursor:'pointer', borderBottom:'1px solid rgba(99,102,241,.06)',
                      background: selected?.id===p.id ? 'rgba(99,102,241,.08)' : i%2===0 ? 'transparent' : 'rgba(255,255,255,.01)' }}>
                    <td style={{ padding:'10px 14px' }}>
                      <div style={{ fontWeight:700, color:'#e2e8f0' }}>{p.firm_name}</div>
                      <div style={{ fontSize:11, color:'#64748b', marginTop:1 }}>{p.contact_name||'—'}</div>
                    </td>
                    <td style={{ padding:'10px 14px' }}>
                      <span style={{ fontSize:10, fontWeight:700, color:'#6366f1' }}>
                        {PRODUCTS.find(x=>x.value===p.product)?.label || p.product}
                      </span>
                    </td>
                    <td style={{ padding:'10px 14px' }}>
                      <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:20,
                        background:`${stageColor(p.stage)}18`, color:stageColor(p.stage) }}>{p.stage}</span>
                    </td>
                    <td style={{ padding:'10px 14px', color:'#10b981', fontWeight:700, fontSize:11 }}>
                      {p.pricing_model==='perpetual'
                        ? fmt$(p.perpetual_price)
                        : p.mrr_potential ? `${fmt$(p.mrr_potential)}/mo` : '—'}
                    </td>
                    <td style={{ padding:'10px 14px', fontSize:11, color: p.next_followup && new Date(p.next_followup+'T12:00:00') < new Date() ? '#ef4444' : '#94a3b8' }}>
                      {fmtDate(p.next_followup)}
                    </td>
                    <td style={{ padding:'10px 14px', fontSize:11, color:'#64748b' }}>{fmtAgo2(p.last_contact)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Detail Drawer */}
        {selected && (
          <div style={{ ...CC2.card({ padding:'0' }), position:'sticky', top:0 }}>
            {/* Header */}
            <div style={{ padding:'16px 18px', borderBottom:'1px solid rgba(99,102,241,.1)' }}>
              <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', marginBottom:8 }}>
                <div>
                  <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>{selected.firm_name}</div>
                  <div style={{ fontSize:11, color:'#64748b', marginTop:2 }}>{selected.contact_name}{selected.contact_email ? ` · ${selected.contact_email}` : ''}</div>
                </div>
                <button onClick={() => setSelected(null)} style={{ ...S.btn('ghost'), fontSize:11, padding:'3px 8px' }}>×</button>
              </div>
              <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                <span style={{ fontSize:10, fontWeight:700, padding:'2px 9px', borderRadius:20,
                  background:`${stageColor(selected.stage)}18`, color:stageColor(selected.stage) }}>{selected.stage}</span>
                <span style={{ fontSize:10, fontWeight:700, color:'#6366f1' }}>
                  {PRODUCTS.find(x=>x.value===selected.product)?.label}
                </span>
                {selected.pricing_model && selected.pricing_model !== 'undecided' && (
                  <span style={{ fontSize:10, color:'#475569', fontWeight:600 }}>{PRICING_LABELS[selected.pricing_model]}</span>
                )}
              </div>
            </div>

            {/* Key fields */}
            <div style={{ padding:'14px 18px', borderBottom:'1px solid rgba(99,102,241,.08)' }}>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:10 }}>
                {[
                  ['Monthly Value', selected.mrr_potential ? `${fmt$(selected.mrr_potential)}/mo` : '—'],
                  ['Perpetual',     fmt$(selected.perpetual_price)],
                  ['Seats',         selected.seats || '—'],
                  ['Source',        selected.source || '—'],
                  ['Campaign',      selected.source_campaign || '—'],
                  ['Demo Date',     fmtDate(selected.demo_date)],
                  ['Proposal Sent', fmtDate(selected.proposal_sent_date)],
                  ['Expected Close',fmtDate(selected.expected_close_date)],
                  ['Next Follow-up',fmtDate(selected.next_followup)],
                ].map(([label,val]) => (
                  <div key={label} style={{ background:'rgba(255,255,255,.03)', borderRadius:6, padding:'8px 10px' }}>
                    <div style={{ fontSize:9, color:'#334155', fontWeight:700, textTransform:'uppercase', letterSpacing:'.06em' }}>{label}</div>
                    <div style={{ fontSize:11, color:'#e2e8f0', fontWeight:600, marginTop:2 }}>{val}</div>
                  </div>
                ))}
              </div>

              {/* Pricing model callout for Chris */}
              {selected.pricing_model === 'undecided' && selected.mrr_potential && selected.perpetual_price && (
                <div style={{ padding:'8px 12px', borderRadius:8, background:'rgba(245,158,11,.06)', border:'1px solid rgba(245,158,11,.2)', fontSize:11, color:'#f59e0b', marginBottom:8 }}>
                  Two pricing paths presented — awaiting selection
                </div>
              )}

              {selected.next_action && (
                <div style={{ padding:'8px 12px', borderRadius:8, background:'rgba(99,102,241,.06)', border:'1px solid rgba(99,102,241,.2)', fontSize:11, color:'#a5b4fc' }}>
                  Next: {selected.next_action}
                </div>
              )}
            </div>

            {/* Stage mover */}
            <div style={{ padding:'12px 18px', borderBottom:'1px solid rgba(99,102,241,.08)' }}>
              <div style={{ fontSize:9, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:8 }}>Move Stage</div>
              <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                {PIPELINE_STAGES.filter(s => s !== selected.stage).map((s,i) => (
                  <button key={s} onClick={() => updateStage(selected, s)} style={{
                    padding:'3px 8px', borderRadius:20, border:`1px solid ${stageColor(s)}30`,
                    background:`${stageColor(s)}10`, color:stageColor(s),
                    fontSize:9, fontWeight:700, cursor:'pointer' }}>{s}</button>
                ))}
              </div>
            </div>

            {/* Actions */}
            <div style={{ padding:'10px 18px', borderBottom:'1px solid rgba(99,102,241,.08)', display:'flex', gap:6 }}>
              {selected.contact_email && (
                <button onClick={() => window.open(`https://webmail.taxrescrm.net:7443/?_to=${encodeURIComponent(selected.contact_email)}`, '_blank')}
                  style={{ ...S.btn('ghost'), fontSize:10, padding:'5px 10px' }}>📧 Email</button>
              )}
              {selected.contact_linkedin && (
                <a href={selected.contact_linkedin} target="_blank" rel="noreferrer"
                  style={{ ...S.btn('ghost'), fontSize:10, padding:'5px 10px', textDecoration:'none', color:'#0ea5e9' }}>💼 LinkedIn</a>
              )}
              <button onClick={() => { setEditMode(true); setShowForm(true); setForm({ ...selected, seats: selected.seats||'', mrr_potential: selected.mrr_potential||'', perpetual_price: selected.perpetual_price||'' }) }}
                style={{ ...S.btn('ghost'), fontSize:10, padding:'5px 10px' }}>✏️ Edit</button>
              <button onClick={() => deleteProspect(selected.id)}
                style={{ ...S.btn('ghost'), fontSize:10, padding:'5px 10px', color:'#ef4444', border:'1px solid rgba(239,68,68,.2)' }}>Delete</button>
            </div>

            {/* Activity log */}
            <div style={{ padding:'12px 18px', maxHeight:280, overflowY:'auto' }}>
              <div style={{ fontSize:9, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'.07em', marginBottom:10 }}>Activity</div>

              {/* Add note / outreach log */}
              <div style={{ marginBottom:12 }}>
                <div style={{ display:'flex', gap:4, marginBottom:6, flexWrap:'wrap' }}>
                  {[['note','📝 Note'],['outreach_linkedin','💼 LinkedIn'],['outreach_email','📤 Email'],['outreach_phone','📱 Call'],['follow_up','🔁 Follow-up'],['demo_booked','📅 Demo']].map(([type,label])=>(
                    <button key={type} onClick={()=>setActivityType(type)} style={{
                      padding:'2px 8px', borderRadius:20, border:'none', cursor:'pointer', fontSize:10, fontWeight:700,
                      background: activityType===type ? 'rgba(99,102,241,.4)' : 'rgba(255,255,255,.06)',
                      color: activityType===type ? '#a5b4fc' : '#64748b',
                    }}>{label}</button>
                  ))}
                </div>
                <div style={{ display:'flex', gap:6 }}>
                  <input value={newNote} onChange={e=>setNewNote(e.target.value)}
                    onKeyDown={e=>e.key==='Enter'&&!e.shiftKey&&addNote()}
                    placeholder={activityType==='outreach_linkedin'?'LinkedIn outreach — what you sent…':activityType==='outreach_email'?'Email outreach — subject/summary…':activityType==='outreach_phone'?'Call notes…':activityType==='follow_up'?'Follow-up notes…':activityType==='demo_booked'?'Demo booked — date/time…':'Add a note…'}
                    style={{ ...inp, padding:'6px 10px', fontSize:11 }} />
                  <button onClick={addNote} disabled={addingNote||!newNote.trim()}
                    style={{ ...S.btn('primary'), fontSize:11, padding:'6px 12px', flexShrink:0 }}>
                    {addingNote ? '…' : 'Add'}
                  </button>
                </div>
              </div>

              {actLoading ? (
                <div style={{ fontSize:11, color:'#475569' }}>Loading…</div>
              ) : activities.length === 0 ? (
                <div style={{ fontSize:11, color:'#334155' }}>No activity yet.</div>
              ) : activities.map((a,i) => (
                <div key={a.id} style={{ display:'flex', gap:8, padding:'8px 0',
                  borderBottom: i<activities.length-1 ? '1px solid rgba(99,102,241,.06)' : 'none' }}>
                  <div style={{ fontSize:14, width:20, flexShrink:0, marginTop:1 }}>
                    {ACTIVITY_ICONS[a.activity_type] || '📝'}
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:11, color:'#e2e8f0', lineHeight:1.5 }}>{a.body}</div>
                    <div style={{ fontSize:9, color:'#334155', marginTop:2 }}>
                      {new Date(a.created_at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Add/Edit Modal ── */}
      {showForm && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,.7)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
          <div style={{ background:'#0f0e1a', border:'1px solid rgba(99,102,241,.25)', borderRadius:16, padding:'28px 32px', width:'100%', maxWidth:680, maxHeight:'90vh', overflowY:'auto' }}>
            <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:22 }}>
              <div style={{ fontSize:16, fontWeight:800, color:'#fff' }}>{editMode ? 'Edit Prospect' : 'Add Prospect'}</div>
              <button onClick={() => { setShowForm(false); setEditMode(false); setForm({}) }}
                style={{ ...S.btn('ghost'), fontSize:12 }}>Cancel</button>
            </div>

            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:14 }}>
              {/* Firm + Product */}
              <div style={{ gridColumn:'1/-1' }}>
                <label style={lbl}>Firm Name *</label>
                <input value={form.firm_name||''} onChange={e=>setForm(f=>({...f,firm_name:e.target.value}))} style={inp} placeholder="Nashville Tax Solutions" />
              </div>
              <div>
                <label style={lbl}>Product</label>
                <select value={form.product||'taxres_crm'} onChange={e=>setForm(f=>({...f,product:e.target.value}))} style={inp}>
                  {PRODUCTS.filter(p=>p.value!=='all').map(p=><option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </div>
              <div>
                <label style={lbl}>Stage</label>
                <select value={form.stage||'Prospect'} onChange={e=>setForm(f=>({...f,stage:e.target.value}))} style={inp}>
                  {PIPELINE_STAGES.map(s=><option key={s} value={s}>{s}</option>)}
                </select>
              </div>

              {/* Contact */}
              <div><label style={lbl}>Contact Name</label><input value={form.contact_name||''} onChange={e=>setForm(f=>({...f,contact_name:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Contact Email</label><input value={form.contact_email||''} onChange={e=>setForm(f=>({...f,contact_email:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Contact Phone</label><input value={form.contact_phone||''} onChange={e=>setForm(f=>({...f,contact_phone:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>LinkedIn Profile URL</label><input value={form.contact_linkedin||''} onChange={e=>setForm(f=>({...f,contact_linkedin:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Company URL</label><input value={form.company_url||''} onChange={e=>setForm(f=>({...f,company_url:e.target.value}))} style={inp} /></div>

              {/* Pricing */}
              <div>
                <label style={lbl}>Pricing Model</label>
                <select value={form.pricing_model||'undecided'} onChange={e=>setForm(f=>({...f,pricing_model:e.target.value}))} style={inp}>
                  <option value="undecided">Undecided</option>
                  <option value="monthly">Monthly / Per Seat</option>
                  <option value="perpetual">Perpetual License</option>
                </select>
              </div>
              <div><label style={lbl}>Estimated Seats</label><input type="number" value={form.seats||''} onChange={e=>setForm(f=>({...f,seats:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Monthly Value (MRR)</label><input type="number" value={form.mrr_potential||''} onChange={e=>setForm(f=>({...f,mrr_potential:e.target.value}))} style={inp} placeholder="1625" /></div>
              <div><label style={lbl}>Perpetual License Price</label><input type="number" value={form.perpetual_price||''} onChange={e=>setForm(f=>({...f,perpetual_price:e.target.value}))} style={inp} placeholder="60000" /></div>

              {/* Source */}
              <div>
                <label style={lbl}>Lead Source</label>
                <select value={form.source||''} onChange={e=>setForm(f=>({...f,source:e.target.value}))} style={inp}>
                  <option value="">— Select —</option>
                  {['Referral','LinkedIn','Cold Outreach','Conference','Inbound','Google','Direct'].map(s=><option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div><label style={lbl}>Source Campaign / Post</label><input value={form.source_campaign||''} onChange={e=>setForm(f=>({...f,source_campaign:e.target.value}))} style={inp} /></div>

              {/* Dates */}
              <div><label style={lbl}>Next Follow-up</label><input type="date" value={form.next_followup||''} onChange={e=>setForm(f=>({...f,next_followup:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Expected Close</label><input type="date" value={form.expected_close_date||''} onChange={e=>setForm(f=>({...f,expected_close_date:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Demo Date</label><input type="date" value={form.demo_date||''} onChange={e=>setForm(f=>({...f,demo_date:e.target.value}))} style={inp} /></div>
              <div><label style={lbl}>Owner</label><input value={form.owner||''} onChange={e=>setForm(f=>({...f,owner:e.target.value}))} style={inp} /></div>

              {/* Next action + notes */}
              <div style={{ gridColumn:'1/-1' }}>
                <label style={lbl}>Next Action</label>
                <input value={form.next_action||''} onChange={e=>setForm(f=>({...f,next_action:e.target.value}))} style={inp} placeholder="e.g. Follow up on proposal" />
              </div>
              <div style={{ gridColumn:'1/-1' }}>
                <label style={lbl}>Notes</label>
                <textarea value={form.notes||''} onChange={e=>setForm(f=>({...f,notes:e.target.value}))} rows={3}
                  style={{ ...inp, resize:'vertical', lineHeight:1.6 }} />
              </div>
            </div>

            <div style={{ display:'flex', gap:8, marginTop:20, justifyContent:'flex-end' }}>
              <button onClick={() => { setShowForm(false); setEditMode(false); setForm({}) }}
                style={{ ...S.btn('ghost'), fontSize:13, padding:'9px 18px' }}>Cancel</button>
              <button onClick={saveProspect} disabled={saving}
                style={{ ...S.btn('primary'), fontSize:13, padding:'9px 20px' }}>
                {saving ? 'Saving…' : editMode ? 'Save Changes' : 'Add Prospect'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Command Center ────────────────────────────────────────────────────────────
function CommandCenter() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('tab') || 'overview'
  const setTab = (key) => setSearchParams({ tab: key }, { replace: false })
  const [commandData, setData] = useState(null)
  // Only modules consuming the shared operational payload may initiate its expensive RPCs.
  const needsCommandData = ['overview','crm','sales','goals'].includes(tab)
  const commandLoadRef = React.useRef(null)
  const [commandRetry, setCommandRetry] = useState(0)
  const data = commandData || { greeting:new Date().getHours()<12?'Good morning':new Date().getHours()<17?'Good afternoon':'Good evening', todayDate:new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}) }
  const [crmProduct, setCrmProduct] = useState('taxres_crm')
  const [crmAccount, setCrmAccount] = useState('all')
  const [crmRemoteData, setCrmRemoteData] = useState(null)
  const [crmRemoteLoading, setCrmRemoteLoading] = useState(false)
  const [crmRemoteError, setCrmRemoteError] = useState('')
  const [crmAccountMetrics, setCrmAccountMetrics] = useState(null)
  const [taxresScopeData, setTaxresScopeData] = useState(null)
  const [taxresScopeLoading, setTaxresScopeLoading] = useState(false)
  const [taxresScopeError, setTaxresScopeError] = useState('')
  const [briefingStatus, setBriefingStatus] = useState(null)
  const [briefingStatusError, setBriefingStatusError] = useState('')
  const [briefingTestBusy, setBriefingTestBusy] = useState(false)
  const [briefingTestMessage, setBriefingTestMessage] = useState('')
  const [briefingTestOk, setBriefingTestOk] = useState(false)
  const [activity, setActivity] = useState([])
  const [liveMetricsVersion, setLiveMetricsVersion] = useState(0)
  const [liveMetricsProduct, setLiveMetricsProduct] = useState('')
  const liveMetricsReloadTimer = React.useRef(null)

  // ── Data load ──────────────────────────────────────────────────────────────
  const [loadError, setLoadError] = useState(null)

  // Aggregate CRM state is mirrored into romylabs_metrics_cache by the product
  // invalidation bus. Debounce cache bursts (TaxRes family fans out to several
  // rows) into one Command Center refresh.
  useEffect(() => {
    if (tab !== 'crm') return
    const channel = supabase
      .channel('romylabs-admin-metrics-live')
      .on(
        'postgres_changes',
        { event:'*', schema:'public', table:'romylabs_metrics_cache' },
        (payload) => {
          const productKey = String(payload?.new?.product_key || payload?.old?.product_key || '')
          if (!productKey || productKey !== crmProduct) return
          if (liveMetricsReloadTimer.current) clearTimeout(liveMetricsReloadTimer.current)
          liveMetricsReloadTimer.current = setTimeout(() => {
            setLiveMetricsProduct(productKey)
            setLiveMetricsVersion(v => v + 1)
          }, 1000)
        },
      )
      .subscribe()

    return () => {
      if (liveMetricsReloadTimer.current) clearTimeout(liveMetricsReloadTimer.current)
      liveMetricsReloadTimer.current = null
      supabase.removeChannel(channel)
    }
  }, [tab, crmProduct])

  useEffect(() => {
    if (!needsCommandData) return
    if (commandLoadRef.current === commandRetry) return
    commandLoadRef.current = commandRetry
    async function load() {
      const now = new Date()
      const h = now.getHours()

      try {
        const prospectsPromise = supabase.from('prospects').select('*').order('created_at', { ascending: false })
        const withTimeout = (promise, label, ms = 8000) => Promise.race([
          promise,
          new Promise((_, reject) => setTimeout(() => reject(new Error(label + ' timed out after ' + ms + 'ms')), ms)),
        ])
        const [prospectsRes, statsRes, tenantsRes, storageRes, taxresDemoRes] = await Promise.all([
          withTimeout(prospectsPromise, 'prospects'),
          withTimeout(supabase.rpc('admin_command_center_stats'), 'admin_command_center_stats'),
          withTimeout(supabase.rpc('admin_tenant_overview'), 'admin_tenant_overview'),
          withTimeout(supabase.rpc('admin_storage_stats'), 'admin_storage_stats'),
          withTimeout(supabase.rpc('admin_taxres_demo_stats'), 'admin_taxres_demo_stats'),
        ])

        const stats   = statsRes.data
        const tenants = tenantsRes.data || []

        if (prospectsRes.error) throw new Error('Prospects reporting unavailable: '+prospectsRes.error.message)
        if (tenantsRes.error) throw new Error('Tenant reporting unavailable: '+tenantsRes.error.message)
        if (statsRes.error) throw new Error('RPC error: ' + JSON.stringify(statsRes.error))
        if (storageRes.error) throw new Error('Storage RPC error: ' + JSON.stringify(storageRes.error))
        if (taxresDemoRes.error) throw new Error('TaxRes demo RPC error: ' + JSON.stringify(taxresDemoRes.error))
        if (!stats || stats.error) throw new Error('Stats unavailable: ' + JSON.stringify(stats))

      const activeTenants = (tenants||[]).filter(r=>r.status==='active')
      const totalMRR      = (tenants||[]).reduce((s,r)=>s+Number(r.effective_monthly||0),0)

      // Build what-changed list from yesterday stats
      const changes = []
      const yL = Number(stats.yesterday_new_leads||0)
      const yC = Number(stats.yesterday_new_clients||0)
      const yS = Number(stats.yesterday_signed||0)
      const yR = Number(stats.yesterday_revenue||0)
      const yD = Number(stats.yesterday_demos||0)
      if (yL>0) changes.push({ dir:'up',   label:`${yL} new lead${yL>1?'s':''} yesterday` })
      if (yC>0) changes.push({ dir:'up',   label:`${yC} new customer${yC>1?'s':''} signed` })
      if (yR>0) changes.push({ dir:'up',   label:`Revenue +$${yR.toLocaleString('en-US',{maximumFractionDigits:0})} yesterday` })
      if (yS>0) changes.push({ dir:'up',   label:`${yS} document${yS>1?'s':''} signed` })
      if (yD>0) changes.push({ dir:'up',   label:`${yD} demo${yD>1?'s':''} yesterday` })
      const pe = Number(stats.pending_esigns||0)
      if (pe>0) changes.push({ dir:'down', label:`${pe} e-sign${pe>1?'s':''} pending signature` })

      // Build activity feed by merging the separate recent_* arrays from RPC
      const feed = [
        ...(stats.recent_lead_notes||[]).map(n=>({ ts:n.ts, icon:'📝', text:`Note added by ${n.sub||'team'}`, sub:'Lead file' })),
        ...(stats.recent_client_notes||[]).map(n=>({ ts:n.ts, icon:'📋', text:`Note added by ${n.sub||'team'}`, sub:'Client file' })),
        ...(stats.recent_esigns||[]).map(e=>({ ts:e.ts, icon:'✍️', text:'Document signed', sub:e.sub||'E-Signature' })),
        ...(stats.recent_leads||[]).map(l=>({ ts:l.ts, icon:'👤', text:'Lead created', sub:l.sub||'Unassigned' })),
        ...(stats.recent_payments||[]).map(p=>({ ts:p.ts, icon:'💰', text:'Payment collected', sub:p.sub||'' })),
      ].sort((a,b)=>new Date(b.ts)-new Date(a.ts)).slice(0,18)

      setActivity(feed)
      setData({
        greeting: h<12?'Good morning':h<17?'Good afternoon':'Good evening',
        todayDate: now.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}),
        tenants,
        kpis: {
          activeTenants: activeTenants.length,
          totalTenants:  tenants.length,
          totalMRR,
          totalSeats:    tenants.reduce((s,r)=>s+Number(r.employee_count||0),0),
          totalClients:  tenants.reduce((s,r)=>s+Number(r.client_count||0),0),
          totalLeads:    tenants.reduce((s,r)=>s+Number(r.lead_count||0),0),
          totalStorage:  tenants.reduce((s,r)=>s+Number(r.storage_bytes||0),0),
          // Real Supabase File Storage from storage.objects metadata
          realStorageBytes:   Number(storageRes?.data?.total_bytes || 0),
          realStorageObjects: Number(storageRes?.data?.total_objects || 0),
          pendingEsigns: Number(stats.pending_esigns||0),
          todayDemos:    Number(taxresDemoRes?.data?.today_count || 0),
        },
        changes,
        upcomingDl:   (stats.upcoming_deadlines||[]).slice(0,5),
        todaySchedule:(stats.today_schedule||[]).slice(0,6),
        upcomingDemos:(taxresDemoRes?.data?.upcoming || []).slice(0,5),
        // Real marketing data comes from GA4; do not report demo figures as actual.
        marketing: null,
        // Search data — populated from gscData state after fetch
        search: {
          impressions: 0, impressionsChange: 0,
          clicks: 0, clicksChange: 0,
          ctr: 0, ctrChange: 0,
          avgPosition: 0, posChange: 0,
          indexedPages: 0,
          topQueries: [],
        },
        // Goals — real data where available
        goals: [
          { label:'Monthly Demos', current:null, target:50, unit:'demos', color:'#6366f1', note:'current calendar month' },
          { label:'Organic Search Sessions', current: null, target:5000, unit:'sessions', color:'#0ea5e9', note:'last 30 days · RomyLabs' },
          { label:'Platform MRR',     current: totalMRR||0,                  target:5000, unit:'$',       color:'#10b981' },
          { label:'Signed Offices',   current: activeTenants.length,         target:12,   unit:'firms',   color:'#f59e0b' },
        ],
        // Sales pipeline — real prospect data
        sales: (()=>{
          const pros = (prospectsRes && prospectsRes.data) || []
          // Use PIPELINE_STAGES as the canonical stage list (matches DB values)
          const STAGES = PIPELINE_STAGES
          const stageCounts = {}
          STAGES.forEach(s => { stageCounts[s] = 0 })
          pros.forEach(p => { stageCounts[p.stage] = (stageCounts[p.stage] || 0) + 1 })
          const won = pros.filter(p=>p.stage==='Won').length
          const lost = pros.filter(p=>p.stage==='Lost').length
          const winRate = (won+lost) > 0 ? Math.round((won/(won+lost))*100) : 0
          const pipeline = pros.filter(p=>!['Won','Lost'].includes(p.stage)).reduce((s,p)=>s+Number(p.mrr_potential||0),0)
          return {
            stages: STAGES.map((label,i) => ({
              label,
              count: stageCounts[label],
              color: ['#94a3b8','#6366f1','#8b5cf6','#0ea5e9','#a855f7','#f59e0b','#10b981','#ef4444'][i]
            })),
            winRate,
            pipeline,
            prospects: pros,
          }
        })(),
        systemStatus: [
          { label:'Supabase DB',         ok:true  },
          { label:'Email (Stalwart)',     ok:true  },
          { label:'taxrescrm.net',        ok:true  },
          { label:'taxrescrm.app',        ok:true  },
          { label:'GA4 Sync',            ok:true  },
          { label:'Search Console',      ok:null  },
          { label:'Bing',                ok:null  },
          { label:'Microsoft Clarity',   ok:null  },
        ],
      })
      } catch(err) {
        console.error('Command Center load error:', err)
        setLoadError(String(err))
      }
    }
    load()
  }, [commandRetry, needsCommandData])

  // ── Reporting registry — dynamic product list from romylabs_products ──
  React.useEffect(() => {
    supabase.from('product_traffic_channels').select('product_id,status').eq('channel_key','search_console').then(({ data, error }) => {
      if (error) { setGscLiveProducts([]); return }
      setGscLiveProducts((data || []).filter(r => r.status === 'live').map(r => r.product_id))
    })
    supabase.from('product_traffic_channels').select('product_id,status,tracking_id').eq('channel_key','ga4').then(({ data, error }) => {
      if (error) { setGa4EnabledProducts([]); setGa4LiveProducts([]); setGa4BlockedProducts([]); return }
      const rows = data || []
      setGa4EnabledProducts(prev => [...new Set([
        ...prev,
        ...rows.filter(r => r.tracking_id && ['configured','connected','live','blocked'].includes(r.status)).map(r => r.product_id),
      ])])
      // Preserve a verified runtime connection when the registry request
      // finishes after GA4 sync and returns the older stored status.
      setGa4LiveProducts(prev => [...new Set([
        ...prev,
        ...rows.filter(r => ['connected','live'].includes(r.status) && r.tracking_id).map(r => r.product_id),
      ])])
      setGa4BlockedProducts(rows.filter(r => r.status === 'blocked' && r.tracking_id).map(r => r.product_id))
    })
    supabase.from('product_traffic_channels')
      .select('product_id,status,tracking_id,destination_url,last_verified_at,notes')
      .eq('channel_key','clarity')
      .then(({ data, error }) => {
        if (error) { console.error('Clarity status load:', error); setClarityRows([]); return }
        setClarityRows(data || [])
      })
  }, [])

  const [reportingProducts, setReportingProducts] = React.useState([])
  const [ga4EnabledProducts, setGa4EnabledProducts] = React.useState([])
  const [ga4LiveProducts, setGa4LiveProducts] = React.useState([])
  const [ga4BlockedProducts, setGa4BlockedProducts] = React.useState([])
  const [gscLiveProducts, setGscLiveProducts] = React.useState([])
  const [clarityRows, setClarityRows] = React.useState([])
  const [portfolioCrmStatus, setPortfolioCrmStatus] = React.useState({})
  const [portfolioCrmCheckedAt, setPortfolioCrmCheckedAt] = React.useState(null)
  React.useEffect(() => {
    supabase.from('romylabs_products')
      .select('product_id,name,accent_color,icon_ref,sort_order,lifecycle,public,app_url,marketing_url,supabase_url,industry,short_desc,description')
      .eq('active', true)
      .order('sort_order')
      .then(({ data, error }) => {
        if (error) console.error('CRM product registry:', error)
        if (data?.length) setReportingProducts(data.filter(p => String(p.lifecycle || '').toLowerCase() !== 'internal'))
      })
  }, [])

  React.useEffect(() => {
    if (tab !== 'overview') return
    const keys = reportingProducts
      .filter(p => {
        const lifecycle = String(p.lifecycle || '').toLowerCase()
        return p.product_id &&
          p.product_id !== 'romylabs' &&
          ['live','available'].includes(lifecycle)
      })
      .map(p => p.product_id)
    if (!keys.length) return
    let cancelled = false
    ;(async () => {
      try {
        const {data:body,error} = await requestPlatformMetricsBatch([...keys,'tax_case_review','demo','nashville'])
        if (error || !body?.ok) throw new Error(error?.message || body?.error || 'Metrics batch failed')
        const checkedAt = new Date().toISOString()
        const next = {}
        for (const key of keys) {
          const item = body?.results?.[key]
          const ok = !!item && !item.error && Number(item.status||0)>=200 && Number(item.status||0)<300 && item.data?.ok !== false && !!item.data && !item.stale
          next[key] = ok ? {status:'connected',checkedAt,error:null} : {status:'partial',checkedAt,error:item?.error || item?.data?.error || (item?.stale ? 'Cached metrics; live endpoint unavailable' : 'Metrics endpoint unavailable')}
        }
        if (!cancelled) { setPortfolioCrmStatus(next); setPortfolioCrmCheckedAt(checkedAt) }
      } catch (e) {
        if (!cancelled) {
          const checkedAt = new Date().toISOString()
          setPortfolioCrmStatus(Object.fromEntries(keys.map(k => [k,{status:'partial',checkedAt,error:String(e?.message||e)}])))
          setPortfolioCrmCheckedAt(checkedAt)
        }
      }
    })()
    return () => { cancelled = true }
  }, [reportingProducts, tab])

  const fetchCrmProductMetrics = React.useCallback(async (productKey) => {
    if (!productKey) return null
    const activeSession = (await supabase.auth.getSession())?.data?.session || (await supabase.auth.refreshSession())?.data?.session
    let token = activeSession?.access_token
    if (!token) throw new Error('Admin session unavailable')
    const endpoint = 'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/hub-proxy'
    const requestMetrics = (accessToken) => fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ product: productKey }),
    })
    let res = await requestMetrics(token)
    if (res.status === 401) {
      const retrySession = (await supabase.auth.refreshSession())?.data?.session
      token = retrySession?.access_token || ''
      if (token) res = await requestMetrics(token)
    }
    const body = await res.json().catch(() => ({}))
    if (!res.ok || body?.ok === false) throw new Error(body?.error || `Metrics request failed (${res.status})`)
    return body
  }, [])

  React.useEffect(() => {
    if (tab !== 'crm') return
    if (liveMetricsVersion > 0 && liveMetricsProduct && liveMetricsProduct !== crmProduct) return
    setCrmAccount('all')
    setCrmAccountMetrics(null)
    setCrmRemoteError('')
    if (crmProduct === 'taxres_crm') { setCrmRemoteData(null); return }
    const product = PRODUCT_REGISTRY.find(p => p.key === crmProduct && !p.isTenant)
      || reportingProducts.find(p => p.product_id === crmProduct)
    if (!product) { setCrmRemoteData(null); return }
    let cancelled = false
    setCrmRemoteLoading(true)
    fetchCrmProductMetrics(crmProduct)
      .then(body => { if (!cancelled) setCrmRemoteData(body) })
      .catch(err => { if (!cancelled) { setCrmRemoteData(null); setCrmRemoteError(String(err?.message || err)) } })
      .finally(() => { if (!cancelled) setCrmRemoteLoading(false) })
    return () => { cancelled = true }
  }, [tab, crmProduct, fetchCrmProductMetrics, reportingProducts, liveMetricsVersion, liveMetricsProduct])

  React.useEffect(() => {
    setCrmAccountMetrics(null)
  }, [crmProduct, crmAccount])

  React.useEffect(() => {
    if (tab !== 'crm' || crmProduct !== 'taxres_crm') {
      setTaxresScopeData(null)
      setTaxresScopeError('')
      setTaxresScopeLoading(false)
      return
    }

    const tenantId = crmAccount === 'all' ? null : crmAccount
    let cancelled = false
    setTaxresScopeData(null)
    setTaxresScopeLoading(true)
    setTaxresScopeError('')

    Promise.all([
      supabase.rpc('admin_taxres_crm_scope_metrics', { p_tenant_id: tenantId }),
      supabase.rpc('admin_taxres_live_kpis', { p_tenant_id: tenantId }),
      supabase.rpc('admin_taxres_storage_metrics', { p_tenant_id: tenantId }),
    ])
      .then(([scopeRes, liveRes, storageRes]) => {
        if (cancelled) return
        if (scopeRes.error || liveRes.error || storageRes.error || !liveRes.data?.metrics || !storageRes.data) {
          setTaxresScopeData(null)
          setTaxresScopeError(
            liveRes.error?.message ||
            scopeRes.error?.message ||
            storageRes.error?.message ||
            'Authoritative TaxRes metrics unavailable'
          )
          return
        }
        setTaxresScopeData({
          ...(scopeRes.data || {}),
          metrics: {
            ...liveRes.data.metrics,
            storage_bytes: Number(storageRes.data.bytes || 0),
            storage_files: Number(storageRes.data.files || 0),
          },
          storage_coverage: storageRes.data.coverage,
          metrics_source: liveRes.data.source || 'live_taxres_family',
        })
      })
      .catch(err => {
        if (!cancelled) {
          setTaxresScopeData(null)
          setTaxresScopeError(String(err?.message || err))
        }
      })
      .finally(() => { if (!cancelled) setTaxresScopeLoading(false) })

    return () => { cancelled = true }
  }, [tab, crmProduct, crmAccount])

  // SEO selection is referenced by the GSC useEffect dependency array below.
  // Initialize it BEFORE any hooks that evaluate seoProduct during render.
  const [seoProduct, setSeoProduct] = useState('taxres_crm')

  // ── GSC state + fetch ──
  const [gscData, setGscData]         = useState(null)
  const [gscLoading, setGscLoading]   = useState(false)
  const [gscConnected, setGscConnected] = useState(false)
  const [gscError, setGscError] = useState('')
  const [gscCached, setGscCached] = useState(false)
  const [gscRangeDays, setGscRangeDays] = useState(0)
  const gscRequestRef = React.useRef(0)
  const gscSnapshotsRef = React.useRef(new Map())
  // PoolVerge Clarity is a separate API integration, not a Google metric.
  const [poolClarity, setPoolClarity] = useState(null)
  const [poolClarityError, setPoolClarityError] = useState('')
  const [poolClarityLoading, setPoolClarityLoading] = useState(false)
  const [poolClarityTick, setPoolClarityTick] = useState(0)
  const [poolClarityToken, setPoolClarityToken] = useState('')
  const [poolClaritySaving, setPoolClaritySaving] = useState(false)
  const [poolClarityConnectError, setPoolClarityConnectError] = useState('')
  async function connectPoolClarity() {
    const token=poolClarityToken.trim()
    if(!token) {setPoolClarityConnectError('Enter the Microsoft Clarity Data Export token first.');return}
    setPoolClaritySaving(true)
    setPoolClarityConnectError('')
    try {
      const {data,error}=await supabase.functions.invoke('poolverge-clarity-data',{
        body:{action:'connect',product_id:'pool_crm',api_token:token},
      })
      if(error||data?.error||data?.connected!==true) {
        let reason=data?.error || error?.message || 'Microsoft Clarity did not authorize this token.'
        if(error?.context && typeof error.context.json==='function') {
          const serverBody=await error.context.json().catch(()=>null)
          reason=serverBody?.error || reason
        }
        throw new Error(reason)
      }
      setPoolClarity(data)
      setPoolClarityToken('')
      setPoolClarityTick(t=>t+1)
    } catch(error) {
      setPoolClarityConnectError(String(error?.message||error))
    } finally {setPoolClaritySaving(false)}
  }

  useEffect(()=>{
    if(tab !== 'search' || seoProduct !== 'pool_crm') return
    let cancelled=false
    setPoolClarityLoading(true)
    setPoolClarityError('')
    supabase.functions.invoke('poolverge-clarity-data',{body:{product_id:'pool_crm'}})
      .then(({data,error})=>{
        if(cancelled)return
        if(error || !data) {
          setPoolClarityError(error?.message || 'Clarity reporting unavailable')
          return
        }
        if(data.error) {
          setPoolClarityError(data.error)
          return
        }
        setPoolClarity(data)
      }).catch(error=>{
        if(!cancelled)setPoolClarityError(String(error?.message||error))
      }).finally(()=>{if(!cancelled)setPoolClarityLoading(false)})
    return ()=>{cancelled=true}
  },[tab,seoProduct,poolClarityTick])


  // Other businesses use their own Clarity API tokens; PoolVerge remains untouched.
  const [businessClarity,setBusinessClarity]=useState(null)
  const [businessClarityToken,setBusinessClarityToken]=useState('')
  const [businessClarityError,setBusinessClarityError]=useState('')
  const [businessClarityLoading,setBusinessClarityLoading]=useState(false)
  const [businessClaritySaving,setBusinessClaritySaving]=useState(false)
  const [businessClarityTick,setBusinessClarityTick]=useState(0)
  const clarityTrackingId=clarityRows.find(r=>r.product_id===seoProduct)?.tracking_id
  const claritySnapshots=React.useRef(new Map())
  useEffect(()=>{
    if(tab!=='search'||seoProduct==='pool_crm')return
    let cancelled=false
    const key=JSON.stringify([seoProduct,clarityTrackingId])
    setBusinessClarity(claritySnapshots.current.get(key)||null)
    setBusinessClarityToken('')
    setBusinessClarityError('')
    if(!clarityTrackingId){setBusinessClarityLoading(false);return}
    setBusinessClarityLoading(true)
    supabase.functions.invoke('business-clarity-data',{body:{product_id:seoProduct,action:'status'},signal:AbortSignal.timeout(12000)})
      .then(({data,error})=>{
        if(cancelled)return
        if(error||data?.error) setBusinessClarityError(data?.error||error?.message||'Clarity unavailable')
        else {
          claritySnapshots.current.set(key,data)
          setBusinessClarity(data)
          if(data?.connected && data?.product_id===seoProduct) {
            setClarityRows(rows=>{
              const nextStatus=Number(data.metrics?.sessions)>0?'live':'connected'
              if(!rows.some(r=>r.product_id===seoProduct && r.tracking_id===data.project_id && r.status!==nextStatus)) return rows
              return rows.map(r=>r.product_id===seoProduct && r.tracking_id===data.project_id
                ? {...r,status:nextStatus} : r)
            })
          }
        }
      }).catch(error=>{if(!cancelled)setBusinessClarityError(String(error?.message||error))})
      .finally(()=>{if(!cancelled)setBusinessClarityLoading(false)})
    return()=>{cancelled=true}
  },[tab,seoProduct,businessClarityTick,clarityTrackingId])
  async function connectBusinessClarity(){
    const token=businessClarityToken.trim()
    if(!token)return
    setBusinessClaritySaving(true)
    setBusinessClarityError('')
    try{
      const {data,error}=await supabase.functions.invoke('business-clarity-data',{
        body:{action:'connect',product_id:seoProduct,api_token:token}})
      if(error||data?.error||!data?.connected){
        let reason=data?.error||error?.message||'Clarity token verification failed'
        if(error?.context && typeof error.context.json==='function'){
          const body=await error.context.json().catch(()=>null)
          reason=body?.error||reason
        }
        throw new Error(reason)
      }
      setBusinessClarity(data)
      // Keep the directory badges in sync immediately after a successful
      // connect; the registry is also updated durably by the Edge Function.
      setClarityRows(rows=>{
        const nextStatus=Number(data.metrics?.sessions)>0?'live':'connected'
        if(!rows.some(r=>r.product_id===seoProduct && r.tracking_id===data.project_id && r.status!==nextStatus)) return rows
        return rows.map(r=>r.product_id===seoProduct && r.tracking_id===data.project_id
          ? {...r,status:nextStatus} : r)
      })
      setBusinessClarityToken('')
      setBusinessClarityTick(v=>v+1)
    }catch(error){setBusinessClarityError(String(error?.message||error))}
    finally{setBusinessClaritySaving(false)}
  }

  // ── Bing state ──
  const [bingData, setBingData]           = useState(null)
  const [bingConnected, setBingConnected] = useState(false)
  const bingRequestRef = React.useRef(0)
  const ga4RequestRef = React.useRef(0)

  const reloadBriefingStatus = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_daily_briefing_status')
    if (error || !data) {
      setBriefingStatus(null)
      setBriefingStatusError(error?.message || 'Unable to determine the scheduler status')
      return
    }
    setBriefingStatus(data)
    setBriefingStatusError('')
  },[])

  useEffect(()=>{
    if (tab==='system') reloadBriefingStatus().catch(e=>setBriefingStatusError(String(e?.message||e)))
  },[tab,reloadBriefingStatus])

  // ── System live status ──
  const [sysStatus, setSysStatus] = useState(null)
  useEffect(()=>{
    if (tab !== 'system') return
    let cancelled=false
    async function reachable(url){
      try { await fetch(url,{mode:'no-cors',signal:AbortSignal.timeout(5000),cache:'no-store'}); return true } catch(_) { return false }
    }
    async function checkSys(){
      let dbOk=false
      try { const r=await supabase.from('tenants').select('id').limit(1); dbOk=!r.error } catch(_){}
      const [mailOk,netOk,appOk,romylabsOk,adminOk]=await Promise.all(['https://webmail.taxrescrm.net:7443','https://taxrescrm.net','https://taxrescrm.app','https://romylabs.com','https://admin.romylabs.com'].map(reachable))
      const fixed={mailOk,netOk,appOk,romylabsOk,adminOk}
      const productRows = mergeProductRegistry(reportingProducts)
        .filter(p=>!p.isTenant && (p.websiteUrl || p.appUrl))
      const productChecks = await Promise.all(productRows.map(async p => ({
        key:p.key,label:p.label,
        websiteUrl:p.websiteUrl||null,websiteOk:p.websiteUrl?await reachable(p.websiteUrl):null,
        appUrl:p.appUrl||null,appOk:p.appUrl?await reachable(p.appUrl):null,
      })))
      if(!cancelled) setSysStatus({dbOk,...fixed,products:productChecks,checkedAt:new Date().toISOString()})
    }
    checkSys()
    return()=>{cancelled=true}
  },[reportingProducts, tab])

  useEffect(() => {
    // Handle GSC OAuth callback (?code= in URL after redirect). Otherwise,
    // defer the provider call until the SEO tab is actually opened.
    const urlParams = new URLSearchParams(window.location.search)
    const gscCode = urlParams.get('code')
    const oauthState = urlParams.get('state')
    if (gscCode) {
      const savedState = sessionStorage.getItem('romylabs-gsc-oauth')
      sessionStorage.removeItem('romylabs-gsc-oauth')
      const expected = savedState ? JSON.parse(savedState) : null
      const product = expected?.product || 'taxres_crm'
      window.history.replaceState({}, '', window.location.pathname + '?tab=search')
      setTab('search')
      setSeoProduct(product)
      if (!expected?.nonce || oauthState !== expected.nonce) {
        setGscError('Google authorization state did not match. Please reconnect from the SEO tab.')
        return
      }
      setGscLoading(true)
      supabase.functions.invoke('gsc-data', {
        body: { action: 'connect', code: gscCode, product_key: product }
      }).then(({ data: r, error }) => {
        if(error || r?.error || r?.connected !== true) {
          setGscError(r?.error || error?.message || 'Google Search Console authorization failed')
          return
        }
        fetchGSC(product, gscRangeDays)
      }).catch(e => setGscError(String(e?.message || e)))
        .finally(() => setGscLoading(false))
      return
    }
    if (tab === 'search') fetchGSC(seoProduct, gscRangeDays)
  }, [tab, seoProduct, gscRangeDays])

  async function fetchBing(productKey = 'taxres_crm') {
    const requestId = ++bingRequestRef.current
    setBingData(null)
    setBingConnected(false)
    try {
      const { data: bing, error } = await supabase.functions.invoke('bing-data', { body: { product_key: productKey } })
      if (requestId !== bingRequestRef.current) return
      if (error) throw error
      if (bing && !bing.error && bing.connected === true && bing.product_key === productKey) {
        setBingData(bing)
        setBingConnected(true)
      } else {
        setBingData(bing || { error:'not_connected', product_key:productKey })
        setBingConnected(false)
      }
    } catch(e) {
      if (requestId !== bingRequestRef.current) return
      console.error('Bing fetch:', e)
      setBingData({ error:'request_failed', product_key:productKey })
      setBingConnected(false)
    }
  }

  async function fetchGSC(productKey = 'taxres_crm', rangeDays = gscRangeDays) {
    const requestId = ++gscRequestRef.current
    const key = JSON.stringify([productKey, rangeDays])
    const snapshot = gscSnapshotsRef.current.get(key)
    setGscLoading(true)
    setGscConnected(false)
    setGscCached(Boolean(snapshot))
    setGscError('')
    setGscData(snapshot || null)
    try {
      const { data: gsc, error } = await supabase.functions.invoke('gsc-data', { body: { product_key: productKey, range_days: rangeDays }, signal:AbortSignal.timeout(20000) })
      if (requestId !== gscRequestRef.current) return
      if (error) throw error
      if (gsc?.error) throw new Error(gsc.error)
      if (gsc?.dataAvailable) {
        gscSnapshotsRef.current.set(key, gsc)
        setGscData(gsc)
        setGscCached(Boolean(gsc.cached || gsc.degraded))
      }
      if (gsc?.connected === true && gsc?.degraded !== true && gsc?.cached !== true) {
        setGscConnected(true)
      } else {
        setGscError(gsc?.reason || (
          productKey === 'pool_crm'
            ? 'PoolVerge Search Console property not available to this Google account. Verify sc-domain:poolverge.com access and connect the authorized account.'
            : 'Live Google Search Console data unavailable.'
        ))
      }
    } catch(e) {
      if (requestId === gscRequestRef.current) setGscError(String(e?.message || e))
    } finally {
      if (requestId === gscRequestRef.current) setGscLoading(false)
    }
  }

  function handleGSCConnect() {
    const CLIENT_ID = '70057646964-vimoia1qkjtml9n3mplo0hme82m3t2qs.apps.googleusercontent.com'
    const redirect  = window.location.origin + '/crm-admin/command-center'
    const scope     = 'https://www.googleapis.com/auth/webmasters.readonly'
    const nonce = crypto.randomUUID()
    sessionStorage.setItem('romylabs-gsc-oauth', JSON.stringify({nonce,product:seoProduct}))
    window.location.href = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&scope=${encodeURIComponent(scope)}&access_type=offline&prompt=consent&state=${encodeURIComponent(nonce)}`
  }

  // ── GA4 real data load ─────────────────────────────────────────────────────
  const [marketingProduct, setMarketingProduct] = useState('taxres_crm')
  const [ga4Data, setGa4Data] = useState(null)
  const [ga4Loading, setGa4Loading] = useState(false)
  // GA4 active users are not equivalent to organic visitors. Report actual
  // organic-search sessions for RomyLabs, without inventing zero on failure.
  const [organicGoal, setOrganicGoal] = useState({current:null,dataThrough:null,error:''})
  const [monthlyDemos, setMonthlyDemos] = useState({current:null,error:''})
  useEffect(() => {
    if (tab !== 'goals') return
    let active = true
    supabase.rpc('admin_monthly_calendar_event_count')
      .then(({data:count,error}) => {
        if (!active) return
        setMonthlyDemos(error || typeof count !== 'number'
          ? {current:null,error:error?.message||'Monthly demo count unavailable'}
          : {current:count,error:''})
      })
      .catch(error => {if(active)setMonthlyDemos({current:null,error:String(error?.message||error)})})
    return () => {active=false}
  }, [tab])
  useEffect(() => {
    if (tab !== 'goals') return
    let active = true
    const start = new Date()
    start.setUTCDate(start.getUTCDate()-30)
    supabase.from('marketing_ga4_traffic')
      .select('date,channel,sessions')
      .eq('product_id','romylabs')
      .gte('date',start.toISOString().slice(0,10))
      .in('channel',['Organic Search','__TOTAL__'])
      .order('date',{ascending:false})
      .then(({data:rows,error}) => {
        if (!active) return
        if (error || !Array.isArray(rows)) {
          setOrganicGoal({current:null,dataThrough:null,error:error?.message||'GA4 reporting unavailable'})
          return
        }
        const hasReporting = rows.some(row => row.channel === '__TOTAL__')
        const relevant = rows.filter(row => row.channel === 'Organic Search')
        const current = hasReporting ? relevant.reduce((sum,row)=>sum+Number(row.sessions||0),0) : null
        setOrganicGoal({current,dataThrough:rows[0]?.date||null,error:hasReporting?'':'No recorded GA4 reporting days'})
      })
      .catch(error => { if (active) setOrganicGoal({current:null,dataThrough:null,error:String(error?.message||error)}) })
    return () => { active = false }
  }, [tab])
  const displayedGoals = data?.goals?.map(goal =>
    goal.label === 'Organic Search Sessions'
      ? {...goal,current:organicGoal.current,note:organicGoal.dataThrough ? 'Data through '+organicGoal.dataThrough : (organicGoal.error||'Loading GA4')}
      : goal.label === 'Monthly Demos'
        ? {...goal,current:monthlyDemos.current,note:monthlyDemos.error||'Current month'}
        : goal
  ) || []

  useEffect(() => {
    if (tab === 'search') fetchBing(seoProduct)
    return () => { ++bingRequestRef.current }
  }, [tab, seoProduct])

  async function loadGA4(productId = marketingProduct) {
    const requestId = ++ga4RequestRef.current
    // Clear the previous product immediately. Never leave TaxRes KPIs visible
    // while Restore Relay is loading or has no report rows.
    setGa4Data(null)
    setGa4Loading(true)
    try {
      const { data: syncResult, error: syncInvokeError } = await supabase.functions.invoke('ga4-sync', { body: { product_id: productId } })
      if (requestId !== ga4RequestRef.current) return
      const syncProblem = syncInvokeError?.message || (syncResult?.ok === false ? syncResult?.error : '')
      const accessBlocked = syncResult?.access_blocked === true
      // A successful provider call with no rows still proves the GA4 API
      // connection is valid. Keep the product connected while the provider's
      // standard reporting tables catch up with Realtime ingestion.
      if (!syncInvokeError && syncResult?.ok !== false && !accessBlocked) {
        setGa4LiveProducts(prev => prev.includes(productId) ? prev : [...prev, productId])
      }

      const utcToday = new Date().toISOString().slice(0,10)
      const [{ data: traffic, error: trafficError }, { data: pages, error: pagesError }, { data: syncLog, error: logError }] = await Promise.all([
        supabase.from('marketing_ga4_traffic').select('*').eq('product_id', productId).gte('date', new Date(Date.now()-31*86400000).toISOString().slice(0,10)).order('date',{ascending:false}),
        supabase.from('marketing_ga4_pages').select('*').eq('product_id', productId).gte('date', new Date(Date.now()-8*86400000).toISOString().slice(0,10)).order('date',{ascending:false}).order('sessions',{ascending:false}).limit(100),
        supabase.from('marketing_sync_log').select('*').eq('product_id', productId).eq('source','ga4').order('synced_at',{ascending:false}).limit(1),
      ])

      if (requestId !== ga4RequestRef.current) return
      if (trafficError || logError) throw new Error(trafficError?.message || logError?.message || 'GA4 database read failed')
      const allTraffic = traffic || []
      const totalRows = allTraffic.filter(r => r.channel === '__TOTAL__')
      const channelRows = allTraffic.filter(r => r.channel !== '__TOTAL__')
      const reportingDate = totalRows.reduce((latest, r) => (!latest || r.date > latest ? r.date : latest), '')
        || channelRows.reduce((latest, r) => (!latest || r.date > latest ? r.date : latest), '')
        || null
      const latestPageDate = (pages || []).reduce((latest, r) => (!latest || r.date > latest ? r.date : latest), '')
      const latestPages = (pages || []).filter(r => !latestPageDate || r.date === latestPageDate).slice(0, 10)
      // Never render cached rows when the fresh provider response explicitly
      // says this product returned no standard GA4 rows. Cached data from a
      // different/stale selection must not appear under Restore Relay.
      const providerNoData = syncResult?.no_data === true
      const todayTotal = providerNoData ? undefined : totalRows.find(r => r.date === reportingDate)
      const hasAuthoritativeTotals = !providerNoData && totalRows.length > 0
      if (accessBlocked) {
        setGa4LiveProducts(prev => prev.filter(id => id !== productId))
        setGa4BlockedProducts(prev => prev.includes(productId) ? prev : [...prev, productId])
      } else if (syncResult?.ok && hasAuthoritativeTotals) {
        setGa4BlockedProducts(prev => prev.filter(id => id !== productId))
        setGa4LiveProducts(prev => prev.includes(productId) ? prev : [...prev, productId])
      }
      // A Realtime-confirmed property can have zero standard rows while
      // Google processes the first daily report. That is processing, not failure.
      const lastSync = syncLog?.[0]
      const processing = !accessBlocked
        && !syncProblem
        && syncResult?.ok === true
        && (syncResult?.no_data === true || syncResult?.processing === true || lastSync?.status === 'processing' || lastSync?.status === 'no_data')
      if (!todayTotal) {
        setGa4Data({
          processing,
          error: processing ? null : (syncProblem || lastSync?.error_msg || 'No authoritative daily GA4 totals available; traffic and visitor totals cannot be verified.'),
          processingMessage: processing
            ? (syncResult?.realtime_confirmed
              ? 'GA4 is receiving Restore Relay traffic. Google is still processing the first standard reporting rows; daily metrics will appear automatically after processing completes.'
              : 'The Restore Relay GA4 property is connected and reachable. Google has not returned the first standard reporting rows yet; daily metrics will appear automatically after processing completes.')
            : null,
          lastSync: lastSync ? new Date(lastSync.synced_at).toLocaleTimeString() : 'never',
          status: processing ? 'processing' : (lastSync?.status || 'no_data'),
        })
        setGa4Loading(false)
        return
      }
      const todayRows = channelRows.filter(r => r.date === reportingDate)

      const fallbackSessions = todayRows.reduce((sum,r)=>sum+Number(r.sessions||0),0)
      const fallbackPageViews = todayRows.reduce((sum,r)=>sum+Number(r.page_views||0),0)
      const totalSessions = todayTotal ? Number(todayTotal.sessions||0) : fallbackSessions
      const totalUsers = todayTotal ? Number(todayTotal.users||0) : todayRows.reduce((sum,r)=>sum+Number(r.users||0),0)
      const totalNewUsers = todayTotal ? Number(todayTotal.new_users||0) : todayRows.reduce((sum,r)=>sum+Number(r.new_users||0),0)
      const totalPageViews = todayTotal ? Number(todayTotal.page_views||0) : fallbackPageViews
      const avgBounce = todayTotal
        ? Number(todayTotal.bounce_rate||0) * 100
        : (fallbackSessions ? todayRows.reduce((sum,r)=>sum+(Number(r.bounce_rate||0)*Number(r.sessions||0)),0)/fallbackSessions : 0)
      const avgPages = todayTotal
        ? Number(todayTotal.pages_per_session||0)
        : (fallbackSessions ? fallbackPageViews/fallbackSessions : 0)

      const previousDateObj = new Date(reportingDate + 'T12:00:00Z')
      previousDateObj.setUTCDate(previousDateObj.getUTCDate()-1)
      const previousDate = previousDateObj.toISOString().slice(0,10)
      const previousTotal = totalRows.find(r => r.date === previousDate)
      const previousRows = channelRows.filter(r => r.date === previousDate)
      const previousSessions = previousTotal
        ? Number(previousTotal.sessions||0)
        : previousRows.reduce((sum,r)=>sum+Number(r.sessions||0),0)
      const sessionChange = previousTotal && previousSessions>0 ? Math.round(((totalSessions-previousSessions)/previousSessions)*100) : null

      const channels = []
      const channelMap = {}
      for (const r of todayRows) {
        channelMap[r.channel||'Direct'] = (channelMap[r.channel||'Direct']||0) + Number(r.sessions||0)
      }
      const totalCh = Object.values(channelMap).reduce((sum,v)=>sum+v,0)||1
      const COLORS = {
        'Organic Search':'#6366f1','Direct':'#0ea5e9','Referral':'#10b981',
        'Organic Social':'#f59e0b','Email':'#ec4899','Paid Search':'#8b5cf6','Unassigned':'#64748b'
      }
      for (const [ch,count] of Object.entries(channelMap).sort((a,b)=>b[1]-a[1]).slice(0,6)) {
        channels.push({ label:ch, pct:Math.round((count/totalCh)*100), color:COLORS[ch]||'#64748b' })
      }

      if (syncProblem && !todayTotal && todayRows.length===0) {
        setGa4Data({
          error: syncProblem,
          lastSync: lastSync ? new Date(lastSync.synced_at).toLocaleTimeString() : 'never',
          status:'error',
        })
      } else {
        setGa4Data({
          sessions: totalSessions,
          users: totalUsers,
          newUsers: totalNewUsers,
          pageViews: totalPageViews,
          bounceRate: avgBounce.toFixed(1),
          pagesPerSession: avgPages.toFixed(1),
          sessionChange,
          channels,
          pagesError: pagesError?.message || '',
          pageReportingDate: latestPageDate,
          topPages: latestPages.map(p=>({ path:p.page_path, views:p.sessions, avgTime: Math.round(p.avg_time_sec||0)+'s' })),
          lastSync: lastSync ? new Date(lastSync.synced_at).toLocaleTimeString() : 'never',
          status: lastSync?.status || 'pending',
          syncWarning: syncProblem || (lastSync?.status === 'error' ? lastSync.error_msg || 'Latest sync failed' : '') || (syncResult?.rows === 0 ? 'Latest provider response contained no traffic rows; showing saved totals.' : ''),
          reportingDate,
        })
      }
    } catch(e) {
      if (requestId !== ga4RequestRef.current) return
      console.error('GA4 load error:', e)
      setGa4Data({ error:String(e?.message || e), status:'error', lastSync:'never' })
    }
    if (requestId === ga4RequestRef.current) setGa4Loading(false)
  }

  useEffect(() => {
    setGa4Data(null)
    setGa4Loading(false)
    if (tab==='marketing') loadGA4(marketingProduct)
    return () => { ++ga4RequestRef.current }
  }, [tab, marketingProduct])

  if (loadError && needsCommandData && tab !== 'overview') return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'80vh' }}>
      <div style={{ textAlign:'center', maxWidth:500 }}>
        <div style={{ fontSize:32, marginBottom:12 }}>⚠️</div>
        <div style={{ fontSize:16, color:'#ef4444', fontWeight:700, marginBottom:8 }}>Command Center failed to load</div>
        <div style={{ fontSize:12, color:'#475569', fontFamily:'monospace', background:'rgba(0,0,0,.3)', padding:12, borderRadius:8, textAlign:'left', wordBreak:'break-all' }}>{loadError}</div>
        <button onClick={() => { setLoadError(null); setData(null); setCommandRetry(n=>n+1); }} style={{ ...S.btn('primary'), marginTop:16 }}>Retry</button>
      </div>
    </div>
  )

  if (!commandData && needsCommandData && tab !== 'overview') return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'80vh' }}>
      <div style={{ textAlign:'center' }}>
        <div style={{ fontSize:32, marginBottom:12 }}>⚡</div>
        <div style={{ fontSize:14, color:'#475569' }}>Loading Command Center…</div>
      </div>
    </div>
  )

  const crmUpcomingDemos = crmProduct === 'taxres_crm' ? (taxresScopeData?.upcoming_demos || []) : []
  const crmUpcomingDeadlines = crmProduct === 'taxres_crm' ? (taxresScopeData?.upcoming_deadlines || []) : []

  const TAB_GROUPS = [
    { label:'Portfolio', tabs:[
      { key:'overview', label:'Overview' }, { key:'products', label:'Products' }, { key:'crm', label:'CRM' }, { key:'support', label:'Support' },
    ]},
    { label:'Growth', tabs:[
      { key:'marketing', label:'Analytics' }, { key:'search', label:'SEO' }, { key:'linkedin', label:'LinkedIn' }, { key:'content', label:'Content' }, { key:'sales', label:'Sales' },
    ]},
    { label:'Management', tabs:[
      { key:'goals', label:'Goals' }, { key:'system', label:'System' },
    ]},
  ]
  const TABS = TAB_GROUPS.flatMap(g => g.tabs)

  // ── RENDER ─────────────────────────────────────────────────────────────────
  return (
    <div style={{ display:'flex', height:'100vh', overflow:'hidden', background:'#0a0918' }}>

      {/* ── Main scroll area ── */}
      <div style={{ flex:1, overflowY:'auto', padding:'28px 32px 48px' }}>

        {/* Header */}
        <div style={{ marginBottom:24 }}>
          <div style={{ fontSize:26, fontWeight:900, color:'#fff', marginBottom:3 }}>
            {data.greeting}, Romy 👋
          </div>
          <div style={{ fontSize:13, color:'#475569' }}>{data.todayDate}</div>
        </div>

        {/* Grouped navigation — keeps the Command Center readable as modules grow */}
        <div style={{ display:'flex', flexWrap:'wrap', gap:10, marginBottom:28 }}>
          {TAB_GROUPS.map(group => (
            <div key={group.label} style={{ padding:'5px', background:'rgba(255,255,255,.04)',
              borderRadius:10, border:'1px solid rgba(99,102,241,.15)' }}>
              <div style={{fontSize:8,fontWeight:800,color:'#334155',textTransform:'uppercase',letterSpacing:'.08em',padding:'0 8px 4px'}}>{group.label}</div>
              <div style={{display:'flex',gap:3,flexWrap:'wrap'}}>
                {group.tabs.map(t => (
                  <button key={t.key} onClick={() => setTab(t.key)} style={{
                    padding:'7px 13px', borderRadius:7, border:'none', cursor:'pointer',
                    fontWeight: tab===t.key ? 700 : 500, fontSize:12,
                    background: tab===t.key ? 'rgba(99,102,241,.35)' : 'transparent',
                    color: tab===t.key ? '#a5b4fc' : '#64748b', transition:'all .15s',
                  }}>{t.label}</button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* ═══ OVERVIEW TAB — RomyLabs Portfolio Level ═══ */}
        {tab==='overview' && (<>
          {loadError && <div role="status" style={{color:'#fbbf24',marginBottom:12}}>Some Command Center details are unavailable. <button onClick={()=>{setLoadError(null);setCommandRetry(n=>n+1)}} style={S.btn('ghost')}>Retry</button></div>}

          {/* ── Portfolio Scorecard ───────────────────────────────────────── */}
          {(() => {
            const products   = mergeProductRegistry(reportingProducts)
            const liveN      = products.filter(p => ['live','available'].includes(p.lifecycleStage)).length
            const comingN    = products.filter(p => p.lifecycleStage === 'coming').length
            const buildN     = products.filter(p => p.lifecycleStage === 'building').length
            const researchN  = products.filter(p => p.lifecycleStage === 'research').length
            const internalN  = products.filter(p => p.lifecycleStage === 'internal').length
            const statusFor = p => {
              const liveStatus = portfolioCrmStatus[p.key]?.status
              if (liveStatus) return liveStatus
              const registryRow = reportingProducts.find(r => r.product_id === p.key)
              const lifecycle = String(registryRow?.lifecycle || p.lifecycleStage || '').toLowerCase()
              return registryRow && ['live','available'].includes(lifecycle) ? 'checking' : p.connection
            }
            const connectedN = products.filter(p => statusFor(p) === 'connected').length
            const partialN   = products.filter(p => statusFor(p) === 'partial').length
            const noConnN    = products.filter(p => statusFor(p) === 'not_connected').length
            const attentionN = products.filter(p => statusFor(p) === 'partial').length +
                               products.filter(p => p.lifecycleStage === 'coming' && !p.metricsUrl).length
            return (
              <div style={{ marginBottom:24 }}>
                <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.1em', marginBottom:12 }}>
                  RomyLabs Portfolio
                </div>
                {/* Row 1 — lifecycle */}
                <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:8, marginBottom:8 }}>
                  {[
                    { label:'Total Products',  val:products.length, color:'#6366f1', big:true, filter:'total' },
                    { label:'Live / Available', val:liveN,    color:'#10b981', filter:'live' },
                    { label:'Coming Soon',      val:comingN,  color:'#8b5cf6', filter:'coming' },
                    { label:'Building',         val:buildN,   color:'#f59e0b', filter:'building' },
                    { label:'Research',         val:researchN,color:'#64748b', filter:'research' },
                    { label:'Internal',         val:internalN,color:'#475569', filter:'internal' },
                    { label:'Need Attention',   val:attentionN, color:'#ef4444', filter:'attention' },
                  ].map(k => (
                    <div key={k.label} role="button" tabIndex={0}
                      onClick={()=>setSearchParams({tab:'products',portfolio:k.filter})}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSearchParams({tab:'products',portfolio:k.filter})}}}
                      style={{ background:`${k.color}10`, border:`1px solid ${k.color}20`,
                      borderRadius:10, padding:'10px 12px', textAlign:'center', cursor:'pointer' }}>
                      <div style={{ fontSize:9, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:4, lineHeight:1.3 }}>{k.label}</div>
                      <div style={{ fontSize:k.big?26:20, fontWeight:900, color:k.color }}>{k.val}</div>
                    </div>
                  ))}
                </div>
                {/* Row 2 — connection */}
                <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8 }}>
                  {[
                    { label:'🟢 Connected', val:connectedN, color:'#10b981', note:'live metrics', filter:'connected' },
                    { label:'🟡 Partial',   val:partialN,   color:'#f59e0b', note:'live metrics need attention', filter:'partial' },
                    { label:'⚪ Not Connected', val:noConnN, color:'#64748b', note:'planned / research', filter:'not_connected' },
                  ].map(k => (
                    <div key={k.label} role="button" tabIndex={0}
                      onClick={()=>setSearchParams({tab:'products',portfolio:k.filter})}
                      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSearchParams({tab:'products',portfolio:k.filter})}}}
                      style={{ background:`${k.color}08`, border:`1px solid ${k.color}20`,
                      borderRadius:10, padding:'10px 16px', display:'flex', alignItems:'center', gap:12, cursor:'pointer' }}>
                      <div style={{ fontSize:24, fontWeight:900, color:k.color }}>{k.val}</div>
                      <div>
                        <div style={{ fontSize:11, fontWeight:700, color:k.color }}>{k.label}</div>
                        <div style={{ fontSize:10, color:'#334155' }}>{k.note}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {/* ── Portfolio Grid (compact — not a duplicate of Products tab) ── */}
          {(() => {
            // Dashboard portfolio uses the same PoolVerge / SettleLift placement as Products.
            const products = placeBuildingCRMsAfterHealth(mergeProductRegistry(reportingProducts))
            const LIFECYCLE_COLOR = { live:'#10b981', available:'#10b981', coming:'#8b5cf6', building:'#f59e0b', research:'#64748b', internal:'#475569' }
            const LIFECYCLE_LABEL = { live:'✅ Live', available:'🟢 Available', coming:'🔜 Coming Soon', building:'🔨 Building', research:'🔬 Research', internal:'🔒 Internal' }
            const CONN_DOT = { connected:'🟢', partial:'🟡', not_connected:'⚪' }
            return (
              <div style={{ marginBottom:24 }}>
                <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.1em', marginBottom:10 }}>
                  Product Portfolio
                </div>
                <div style={{ background:'rgba(255,255,255,.04)', border:'1px solid rgba(99,102,241,.1)', borderRadius:12, overflow:'hidden' }}>
                  <div style={{ display:'grid', gridTemplateColumns:'1.5fr 1fr 1fr .8fr .8fr .8fr 1.2fr', padding:'8px 16px',
                    borderBottom:'1px solid rgba(99,102,241,.1)', background:'rgba(99,102,241,.06)' }}>
                    {['Product','Lifecycle','CRM Metrics','Commercial','Public','Analytics','Next Milestone'].map(h => (
                      <div key={h} style={{ fontSize:9, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.07em' }}>{h}</div>
                    ))}
                  </div>
                  {products.map((p, i) => {
                    const registryRow = reportingProducts.find(r => r.product_id === p.key)
                    const registryLifecycle = String(registryRow?.lifecycle || '').toLowerCase()
                    const lc = registryLifecycle === 'live'
                      ? (p.lifecycleStage === 'live' ? 'live' : 'available')
                      : (registryLifecycle || p.lifecycleStage)
                    const lcColor = LIFECYCLE_COLOR[lc] || '#64748b'
                    const isPublic = registryRow?.public ?? p.publicOnRomyLabs
                    const commercialLive = registryLifecycle === 'live' || p.commerciallyAvailable
                    const analyticsConnected = ga4LiveProducts.includes(p.key)
                    const analyticsStatus = analyticsConnected
                      ? '🟢 Connected'
                      : (isPublic ? '🟡 Pending' : 'N/A')
                    const liveCrm = portfolioCrmStatus[p.key]
                    const effectiveConnection = liveCrm?.status ||
                      (registryRow && ['live','available'].includes(registryLifecycle) ? 'checking' : p.connection)
                    const milestone = effectiveConnection === 'connected'
                      ? '—'
                      : effectiveConnection === 'checking'
                        ? 'Checking live CRM metrics…'
                        : (p.nextMilestone || (effectiveConnection === 'partial' ? 'Restore live CRM metrics feed' : '—'))
                    return (
                      <div key={p.key} style={{ display:'grid', gridTemplateColumns:'1.5fr 1fr 1fr .8fr .8fr .8fr 1.2fr',
                        padding:'10px 16px', borderBottom: i < products.length-1 ? '1px solid rgba(99,102,241,.06)' : 'none',
                        background: i%2===0 ? 'transparent' : 'rgba(255,255,255,.01)' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <span style={{ fontSize:14 }}>{p.icon}</span>
                          <div>
                            <div style={{ fontSize:12, fontWeight:700, color:'#e2e8f0' }}>{p.label}</div>
                            {p.nextToFinish && <div style={{ fontSize:8, fontWeight:800, color:'#F97316', marginTop:1 }}>⭐ NEXT CRM TO FINISH</div>}
                            <div style={{ fontSize:9, color:'#475569' }}>{p.industry}</div>
                          </div>
                        </div>
                        <div>
                          <span style={{ fontSize:10, fontWeight:700, color:lcColor,
                            background:`${lcColor}12`, padding:'2px 8px', borderRadius:20, whiteSpace:'nowrap' }}>
                            {LIFECYCLE_LABEL[lc] || lc}
                          </span>
                        </div>
                        <div
                          title={liveCrm?.error || (portfolioCrmCheckedAt ? `Checked ${new Date(portfolioCrmCheckedAt).toLocaleString()}` : '')}
                          style={{ fontSize:11, color: effectiveConnection==='connected' ? '#10b981' : effectiveConnection==='partial' ? '#f59e0b' : '#64748b' }}>
                          {effectiveConnection === 'checking'
                            ? '◌ Checking…'
                            : `${CONN_DOT[effectiveConnection] || '⚪'} ${effectiveConnection === 'connected' ? 'Connected' : effectiveConnection === 'partial' ? 'Partial' : 'Not Connected'}`}
                        </div>
                        <div style={{ fontSize:11, color: commercialLive ? '#10b981' : '#475569' }}>
                          {commercialLive ? 'Live' : '—'}
                        </div>
                        <div style={{ fontSize:11, color: isPublic ? '#10b981' : '#475569' }}>
                          {isPublic ? 'Yes' : 'No'}
                        </div>
                        <div style={{ fontSize:11, color:'#64748b' }}>{analyticsStatus}</div>
                        <div style={{ fontSize:10, color:'#6366f1', fontStyle:'italic', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                          {milestone}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ fontSize:10, color:'#334155', marginTop:6 }}>
                  {PRODUCT_REGISTRY.filter(p=>p.isTenant).length} TaxRes tenants excluded from product count · view in Products → Tax Res CRM
                </div>
              </div>
            )
          })()}


          {/* Demo workspaces live in the dedicated Demo Mgmt module to avoid duplicate launch logic. */}

          {/* ── Needs Attention ─────────────────────────────────────────── */}
          {(() => {
            const products = mergeProductRegistry(reportingProducts)
            const attention = []
            // Partial connections — use the live hub-proxy result.
            products.filter(p => {
              const liveStatus = portfolioCrmStatus[p.key]?.status
              return liveStatus ? liveStatus === 'partial' : p.connection === 'partial'
            }).forEach(p => {
              const liveError = portfolioCrmStatus[p.key]?.error
              attention.push({ product:p.label, icon:'🟡', item:liveError ? `CRM metrics partial — ${liveError}` : 'CRM metrics partial', priority:'medium' })
            })
            // Coming Soon with no marketing domain
            products.filter(p => p.lifecycleStage === 'coming').forEach(p => {
              if (!p.url) attention.push({ product: p.label, icon: '🔴', item: 'Production marketing domain not configured', priority: 'high' })
              if (p.url && !p.metricsUrl) attention.push({ product: p.label, icon: '🟡', item: 'Metrics not connected', priority: 'medium' })
            })
            // Building products with no backend
            products.filter(p => p.lifecycleStage === 'building').forEach(p => {
              attention.push({ product: p.label, icon: '🟡', item: 'In active development — commercialization pending', priority: 'low' })
            })
            // Internal — needs decision
            products.filter(p => p.lifecycleStage === 'internal').forEach(p => {
              attention.push({ product: p.label, icon: '⚪', item: 'Rebrand/migration decision pending before public launch', priority: 'low' })
            })
            // Keep this list evidence-based. Historical launch notes do not belong
            // in a live operational dashboard; only current registry/metrics state is shown.
            const all = [...attention]
              .sort((a,b) => { const p = {high:0,medium:1,low:2}; return p[a.priority]-p[b.priority] })
            return (
              <div style={{ marginBottom:24 }}>
                <div style={{ fontSize:11, fontWeight:700, color:'#475569', textTransform:'uppercase', letterSpacing:'.1em', marginBottom:10 }}>
                  Needs Attention
                </div>
                <div style={{ background:'rgba(255,255,255,.04)', border:'1px solid rgba(99,102,241,.1)', borderRadius:12, overflow:'hidden' }}>
                  {all.slice(0,10).map((item, i) => (
                    <div key={i} style={{ display:'flex', alignItems:'flex-start', gap:12, padding:'10px 16px',
                      borderBottom: i < Math.min(all.length,10)-1 ? '1px solid rgba(99,102,241,.06)' : 'none' }}>
                      <span style={{ fontSize:14, flexShrink:0, marginTop:1 }}>{item.icon}</span>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:11, fontWeight:700, color:'#a5b4fc', marginBottom:2 }}>{item.product}</div>
                        <div style={{ fontSize:12, color:'#94a3b8' }}>{item.item}</div>
                      </div>
                      <span style={{ fontSize:9, fontWeight:700, padding:'2px 8px', borderRadius:20, flexShrink:0,
                        background: item.priority==='high' ? 'rgba(239,68,68,.15)' : item.priority==='medium' ? 'rgba(245,158,11,.15)' : 'rgba(100,116,139,.15)',
                        color: item.priority==='high' ? '#ef4444' : item.priority==='medium' ? '#f59e0b' : '#64748b' }}>
                        {item.priority.toUpperCase()}
                      </span>
                    </div>
                  ))}
                  {all.length === 0 && (
                    <div style={{ padding:'20px 16px', fontSize:13, color:'#10b981' }}>✅ No blockers — all products on track</div>
                  )}
                </div>
              </div>
            )
          })()}

          {/* ── Bottom row: Schedule + Sales Pipeline + System Status ──── */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 280px', gap:18 }}>

            {/* Romy's schedule — operator-level, not portfolio metric */}
            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>Romy's schedule today</div>
              <div style={{ fontSize:9, color:'#334155', marginBottom:10 }}>RomyLabs platform calendar — all products</div>
              {!commandData ? <div style={{color:'#64748b'}}>Schedule {loadError?'unavailable':'loading…'}</div> : data.todaySchedule.length===0
                ? <div style={{ fontSize:13, color:'#475569' }}>Nothing on the calendar today.</div>
                : data.todaySchedule.map((e,i) => (
                <div key={i} style={{ display:'flex', gap:12, padding:'9px 0',
                  borderBottom: i<data.todaySchedule.length-1?'1px solid rgba(99,102,241,.1)':'none' }}>
                  <div style={{ fontSize:11, color:'#6366f1', fontWeight:700, width:44, flexShrink:0, marginTop:1 }}>
                    {e.start ? new Date(e.start).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true}) : '—'}
                  </div>
                  <div style={{ flex:1, minWidth:0 }}>
                    {(() => { const badge = parseEventBadge(e.title); return badge ? (
                      <span style={{ display:'inline-flex', alignItems:'center', gap:4, background:badge.bg, color:badge.text, fontSize:9, fontWeight:700, padding:'2px 6px', borderRadius:3, marginBottom:2, textTransform:'uppercase', letterSpacing:'.04em' }}>
                         {badge.logo && <img src={badge.logo} alt="" aria-hidden="true" style={{ width:14, height:14, objectFit:'contain', borderRadius:3 }} />}
                         {badge.label}
                       </span>
                    ) : null })()}
                    <div style={{ fontSize:13, color:'#e2e8f0', fontWeight:600 }}>{(e.title||'Meeting').replace(/^\[[^\]]+\]\s*/,'')}</div>
                    <div style={{ fontSize:10, color:'#475569' }}>{e.type||'Event'}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Sales Pipeline — company-level lead tracking */}
            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>Sales Pipeline</div>
              <div style={{ fontSize:9, color:'#334155', marginBottom:10 }}>RomyLabs prospects · full detail → Sales tab</div>
              {data.sales?.stages ? (() => {
                const active = data.sales.stages.filter(s=>!['Won','Lost'].includes(s.label))
                const totalActive = active.reduce((s,r)=>s+r.count,0)
                const won   = data.sales.stages.find(s=>s.label==='Won')?.count || 0
                const lost  = data.sales.stages.find(s=>s.label==='Lost')?.count || 0
                return (<>
                  <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:12 }}>
                    {[
                      { label:'Active',  val:totalActive, color:'#6366f1' },
                      { label:'Won',     val:won,         color:'#10b981' },
                      { label:'Pipeline',val:`$${(data.sales.pipeline||0).toLocaleString()}`, color:'#f59e0b' },
                    ].map(k => (
                      <div key={k.label} style={{ textAlign:'center', background:'rgba(255,255,255,.03)', borderRadius:8, padding:'8px' }}>
                        <div style={{ fontSize:9, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em' }}>{k.label}</div>
                        <div style={{ fontSize:18, fontWeight:800, color:k.color, marginTop:2 }}>{k.val}</div>
                      </div>
                    ))}
                  </div>
                  {active.filter(s=>s.count>0).map((s,i) => (
                    <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'5px 0',
                      borderBottom: '1px solid rgba(99,102,241,.06)' }}>
                      <div style={{ fontSize:11, color:'#94a3b8' }}>{s.label}</div>
                      <div style={{ fontSize:12, fontWeight:700, color:s.color }}>{s.count}</div>
                    </div>
                  ))}
                </>)
              })() : <div style={{ fontSize:12, color:'#475569' }}>Loading…</div>}
            </div>

            {/* RomyLabs system status — multi-product */}
            <div style={CC.card({padding:'22px 20px'})}>
              <div style={CC.sectionLabel}>System Status</div>
              <div style={{ fontSize:9, color:'#334155', marginBottom:10 }}>RomyLabs infrastructure</div>
              {[
                { label:'romylabs.com',       ok: sysStatus?.romylabsOk ?? null },
                { label:'admin.romylabs.com', ok: sysStatus?.adminOk    ?? null },
                { label:'TaxRes Mail (Stalwart)', ok: sysStatus?.mailOk ?? null },
                { label:'Supabase (TaxRes DB)',   ok: sysStatus?.dbOk  ?? null },
                ...(sysStatus?.products||[]).flatMap(p=>[
                  ...(p.websiteUrl?[{label:`${p.label} site`,ok:p.websiteOk}]:[]),
                  ...(p.appUrl && p.appUrl!==p.websiteUrl?[{label:`${p.label} app`,ok:p.appOk}]:[]),
                ]),
              ].map((s,i) => (
                <div key={i} style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                  padding:'7px 0', borderBottom:'1px solid rgba(99,102,241,.08)' }}>
                  <div style={{ fontSize:11, color:'#94a3b8' }}>{s.label}</div>
                  <StatusDot ok={s.ok} />
                </div>
              ))}
            </div>
          </div>

        </>)}

        {/* ═══ ANALYTICS TAB — GOOGLE ANALYTICS 4 ═══ */}
        {tab==='marketing' && (<>
          <div style={{ marginBottom:16, padding:'12px 16px', borderRadius:10, background:'rgba(14,165,233,.07)', border:'1px solid rgba(14,165,233,.18)' }}>
            <div style={{ fontSize:12, fontWeight:800, color:'#7dd3fc', marginBottom:4 }}>Analytics · Google Analytics 4 (GA4)</div>
            <div style={{ fontSize:11, color:'#64748b', lineHeight:1.5 }}>Live GA4 traffic and behavior metrics for each RomyLabs product. SEO remains separate for organic search visibility; Sales remains separate for leads and demos.</div>
          </div>
          <ProductReportingSelector value={marketingProduct} onChange={setMarketingProduct} channel="marketing"
            registryProducts={reportingProducts} marketingConnectedProducts={ga4LiveProducts} marketingConfiguredProducts={ga4EnabledProducts} marketingBlockedProducts={ga4BlockedProducts} />
          {ga4EnabledProducts.includes(marketingProduct) ? <>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20 }}>
            <div style={{ fontSize:11, color:'#475569' }}>
              {ga4Data ? `Last synced: ${ga4Data.lastSync}` : 'Loading GA4 data…'}
            </div>
            <button onClick={() => loadGA4()} disabled={ga4Loading} style={{ ...S.btn('ghost'), fontSize:12, padding:'6px 16px' }}>
              {ga4Loading ? '⟳ Syncing…' : '⟳ Refresh'}
            </button>
          </div>

          {ga4Loading && !ga4Data ? (
            <div style={{ textAlign:'center', padding:60, color:'#475569' }}>
              <div style={{ fontSize:28, marginBottom:12 }}>📊</div>
              <div>Pulling data from Google Analytics…</div>
            </div>
          ) : ga4Data?.processing ? (
            <div style={{ ...CC.card(), padding:'24px', border:'1px solid rgba(245,158,11,.28)', background:'rgba(245,158,11,.04)' }}>
              <div style={{fontSize:13,fontWeight:800,color:'#fbbf24',marginBottom:6}}>GA4 connected — standard reports processing</div>
              <div style={{fontSize:11,color:'#cbd5e1',lineHeight:1.5}}>{ga4Data.processingMessage}</div>
              <div style={{fontSize:10,color:'#64748b',marginTop:8}}>Realtime collection confirmed · Last check: {ga4Data.lastSync}</div>
            </div>
          ) : ga4Data?.error ? (
            <div style={{ ...CC.card(), padding:'24px', border:'1px solid rgba(239,68,68,.25)' }}>
              <div style={{fontSize:13,fontWeight:800,color:'#fca5a5',marginBottom:6}}>GA4 data unavailable</div>
              <div style={{fontSize:11,color:'#94a3b8',lineHeight:1.5}}>{ga4Data.error}</div>
              <div style={{fontSize:10,color:'#475569',marginTop:8}}>Last attempt: {ga4Data.lastSync}</div>
            </div>
          ) : ga4Data ? (<>
            {ga4Data.syncWarning && <div style={{marginBottom:14,padding:'10px 12px',borderRadius:8,background:'rgba(245,158,11,.08)',border:'1px solid rgba(245,158,11,.2)',color:'#fbbf24',fontSize:11}}>{ga4Data.syncWarning} Showing saved GA4 data.</div>}
            {(() => {
              const reportLabel = ga4Data.reportingDate
                ? new Date(ga4Data.reportingDate + 'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric'})
                : 'latest'
              return <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:14, marginBottom:24 }}>
                {[
                  { label:`Sessions · ${reportLabel}`, value:ga4Data.sessions.toLocaleString(), sub:ga4Data.sessionChange===null ? 'Prior day unavailable / zero baseline' : ga4Data.sessionChange!==0 ? `${ga4Data.sessionChange>0?'↑':'↓'} ${Math.abs(ga4Data.sessionChange)}% vs prior day` : 'vs prior day', icon:'📊', color:'#6366f1' },
                  { label:`Users · ${reportLabel}`, value:ga4Data.users.toLocaleString(), sub:`${ga4Data.newUsers.toLocaleString()} new`, icon:'👥', color:'#0ea5e9' },
                  { label:'Bounce Rate', value:`${ga4Data.bounceRate}%`, sub:`GA4 · ${reportLabel}`, icon:'↩️', color:'#10b981' },
                  { label:'Pages / Session', value:ga4Data.pagesPerSession, sub:`GA4 · ${reportLabel}`, icon:'📄', color:'#f59e0b' },
                ].map(k => <KPICard key={k.label} {...k} />)}
              </div>
            })()}

            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:18, marginBottom:24 }}>
              <div style={CC.card({padding:'22px 24px'})}>
                <div style={CC.sectionLabel}>Session sources — reporting date</div>
                {!ga4Data.channels.length && <div style={{color:'#94a3b8',fontSize:12}}>No channel breakdown available for this date.</div>}
                {ga4Data.channels.map((s,i) => (
                  <div key={i} style={{ display:'flex', alignItems:'center', gap:12, marginBottom:14 }}>
                    <div style={{ fontSize:12, color:'#94a3b8', width:130, flexShrink:0 }}>{s.label}</div>
                    <MiniBar pct={s.pct} color={s.color} />
                    <div style={{ fontSize:12, fontWeight:700, color:s.color, width:36, textAlign:'right' }}>{s.pct}%</div>
                  </div>
                ))}
              </div>

              <div style={CC.card({padding:'22px 24px'})}>
                <div style={CC.sectionLabel}>Top pages — provider snapshot {ga4Data.pageReportingDate || 'unavailable'}</div>
                {ga4Data.topPages.length===0
                  ? <div style={{ fontSize:13, color:'#475569' }}>{ga4Data.pagesError ? 'Page data unavailable: '+ga4Data.pagesError : 'No page records available.'}</div>
                  : ga4Data.topPages.map((p,i) => (
                  <div key={i} style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                    padding:'9px 0', borderBottom: i<ga4Data.topPages.length-1?'1px solid rgba(99,102,241,.1)':'none' }}>
                    <div style={{ fontSize:12, color:'#e2e8f0', fontFamily:'monospace', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', maxWidth:240 }}>{p.path}</div>
                    <div style={{ display:'flex', gap:12, flexShrink:0 }}>
                      <span style={{ fontSize:12, color:'#94a3b8' }}>{p.views} sessions</span>
                      <span style={{ fontSize:11, color:'#475569' }}>{p.avgTime}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>) : (
            <div style={{ ...CC.card(), padding:'24px', textAlign:'center', color:'#475569' }}>
              GA4 sync failed. Check System tab for details.
            </div>
          )}
          </> : <ProductReportingSetup productKey={marketingProduct} channel="marketing" registryProduct={reportingProducts.find(r=>r.product_id===marketingProduct)} />}
        </>)}

        {/* ═══ SEARCH TAB ═══ */}
        {tab==='search' && (<>
          <ProductReportingSelector value={seoProduct} onChange={setSeoProduct} channel="seo"
            gscConnected={gscConnected} activeGscProduct={seoProduct}
            registryProducts={reportingProducts} seoConnectedProducts={gscLiveProducts}
            clarityConnectedProducts={Array.from(new Set([
              ...clarityRows.filter(r => ['live','connected'].includes(r.status) && r.tracking_id).map(r => r.product_id),
              // A verified Data Export API connection remains connected when
              // Microsoft's current three-day report has zero sessions.
              ...(businessClarity?.connected === true &&
                  businessClarity?.product_id === seoProduct &&
                  clarityRows.some(r => r.product_id === seoProduct && r.tracking_id === businessClarity.project_id)
                ? [seoProduct] : []),
            ]))}
            clarityConfiguredProducts={clarityRows.filter(r => r.status === 'configured' && r.tracking_id).map(r => r.product_id)} />
          <>

          {/* ── Google Search Console ── */}
          <div style={CC.card({padding:'22px 24px', marginBottom:18})}>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16, flexWrap:'wrap' }}>
              <span style={{ fontSize:16 }}>🔵</span>
              <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>Google Search Console</div>
              <div style={{display:'flex',gap:5,marginLeft:8}}>
                {[0,7,28,90].map(days=>(
                  <button key={days} onClick={()=>setGscRangeDays(days)} disabled={gscLoading}
                    style={{border:'1px solid '+(gscRangeDays===days?'#6366f1':'rgba(255,255,255,.08)'),background:gscRangeDays===days?'rgba(99,102,241,.18)':'rgba(255,255,255,.03)',color:gscRangeDays===days?'#c7d2fe':'#64748b',borderRadius:6,padding:'4px 8px',fontSize:10,fontWeight:700,cursor:gscLoading?'default':'pointer'}}>
                    {days===0?'Overall':`${days}d`}
                  </button>
                ))}
              </div>
              {gscConnected
                ? <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:10, background:'rgba(16,185,129,.15)', color:'#10b981', marginLeft:'auto' }}>✅ Connected</span>
                : <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:10, background:'rgba(99,102,241,.15)', color:'#a5b4fc', marginLeft:'auto' }}>{gscLoading ? 'Refreshing…' : gscCached ? 'Cached · live data unavailable' : 'Not connected'}</span>
              }
            </div>
            {(()=>{ const sd = gscData?.dataAvailable ? gscData : null; return (<>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:12, marginBottom: sd && gscData?.topQueries?.length > 0 ? 16 : 0 }}>
                {[
                  { label:'Impressions',  value: sd ? sd.impressions.toLocaleString() : '—', color:'#6366f1', delta:sd?.impressionsChange, suffix:'%' },
                  { label:'Clicks',       value: sd ? sd.clicks.toLocaleString() : '—',       color:'#10b981', delta:sd?.clicksChange, suffix:'%' },
                  { label:'CTR',          value: sd ? `${sd.ctr}%` : '—',                     color:'#f59e0b', delta:sd?.ctrChange, suffix:' pts' },
                  { label:'Avg Position', value: sd ? String(sd.avgPosition) : '—',           color:'#f97316', delta:sd?.posChange, suffix:'' },
                ].map((m,i)=>(
                  <div key={i} style={{ background:'rgba(255,255,255,.03)', borderRadius:8, padding:'14px 16px', border:'1px solid rgba(255,255,255,.06)' }}>
                    <div style={{ fontSize:9, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:4 }}>{m.label}</div>
                    <div style={{ fontSize:22, fontWeight:800, color:m.color }}>{m.value}</div>
                    {sd && typeof m.delta==='number' && <div style={{fontSize:10,marginTop:3,color:m.delta>0?'#10b981':m.delta<0?'#f87171':'#64748b'}}>{m.delta>0?'+':''}{m.delta}{m.suffix} vs previous {gscData?.rangeDays}d</div>}
                  </div>
                ))}
              </div>
              {sd && gscData?.topQueries?.length > 0 && (
                <table style={{ width:'100%', borderCollapse:'collapse' }}>
                  <thead><tr>{['Keyword','Position','Clicks','Impressions'].map(h=>(
                    <th key={h} style={{ padding:'6px 10px', textAlign:'left', fontSize:10, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', borderBottom:'1px solid rgba(255,255,255,.06)' }}>{h}</th>
                  ))}</tr></thead>
                  <tbody>{gscData.topQueries.map((q,i)=>(
                    <tr key={i} style={{ borderBottom:'1px solid rgba(255,255,255,.04)' }}>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#e2e8f0' }}>{q.query}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, fontWeight:700, color: q.pos<=10?'#10b981':q.pos<=20?'#f59e0b':'#f97316' }}>{q.pos}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#94a3b8' }}>{q.clicks}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#6366f1' }}>{q.impressions}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {!gscConnected && (
                <div style={{ marginTop:8 }}>
                  {gscLoading
                    ? <div style={{ fontSize:12, color:'#94a3b8' }}>Checking this website's Search Console property…</div>
                    : <button onClick={handleGSCConnect} style={{ background:'#6366f1', color:'#fff', border:'none', borderRadius:6, padding:'7px 16px', fontSize:12, fontWeight:600, cursor:'pointer' }}>Connect Google Search Console · {seoProduct==='pool_crm'?'PoolVerge':reportingProducts.find(p=>p.product_id===seoProduct)?.name||seoProduct}</button>
                  }
                </div>
              )}
              {gscError && !gscLoading && <div role="alert" style={{fontSize:12,color:'#fca5a5',marginTop:10,lineHeight:1.6}}>{gscError}</div>}
              {gscCached && gscRangeDays===0 && <div style={{fontSize:11,color:'#fbbf24',marginTop:8}}>Overall history could not be refreshed. Any figures shown below are a saved 90-day snapshot, not lifetime totals.</div>}
              {gscCached && gscData?.cachedAt && <div style={{fontSize:11,color:'#fbbf24',marginTop:8}}>Last saved snapshot: {new Date(gscData.cachedAt).toLocaleString('en-US',{timeZone:'America/New_York'})}. These are not live figures.</div>}
              {gscConnected && gscData?.siteUrl && <div style={{ fontSize:11, color:'#475569', marginTop:8, lineHeight:1.6 }}>
                {gscData.rangeLabel || ('Last '+gscData.rangeDays+' days')} · {gscData.siteUrl}
                {gscData.rangeStart&&gscData.rangeEnd ? <> · {gscData.rangeStart} to {gscData.rangeEnd}</> : null}
                {gscData.dataThrough ? <> · Data through <strong style={{color:'#64748b'}}>{gscData.dataThrough}</strong></> : null}
                {gscData.syncedAt ? <> · Refreshed {new Date(gscData.syncedAt).toLocaleString('en-US',{timeZone:'America/New_York'})}</> : null}
              </div>}
            </>)})()}
          </div>

          {/* Dedicated Clarity reporting: website tracking is installed; dashboard
              metrics require a separate, server-held Microsoft Data Export token. */}
          {seoProduct==='pool_crm' && (()=>{
            const clarity = clarityRows.find(r=>r.product_id==='pool_crm')
            const configured = clarity?.tracking_id === 'z31rnrvbns'
            const metrics=poolClarity?.metrics || poolClarity?.last_snapshot?.metrics
            const sessions=metrics?.sessions
            const apiStatus=poolClarity?.api_status || ''
            const apiConnected=apiStatus==='live'
            const live=apiConnected && typeof sessions==='number' && sessions>0
            const metric=(value)=>typeof value==='number' ? value.toLocaleString('en-US') : '—'
            return <section aria-label="PoolVerge Microsoft Clarity" style={CC.card({padding:'22px 24px',marginBottom:18})}>
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12,flexWrap:'wrap'}}>
                <span aria-hidden="true" style={{fontSize:16}}>🟣</span>
                <strong style={{color:'#fff',fontSize:14,fontWeight:800}}>Microsoft Clarity · PoolVerge</strong>
                <span style={{marginLeft:'auto',fontSize:10,fontWeight:700,padding:'3px 9px',borderRadius:10,background:apiConnected?'rgba(16,185,129,.15)':configured?'rgba(245,158,11,.12)':'rgba(100,116,139,.15)',color:apiConnected?'#10b981':configured?'#fbbf24':'#94a3b8'}}>
                  {live?'Live sessions verified':apiConnected?'Analytics API connected':configured?'Tracking installed':'Tracking not registered'}
                </span>
              </div>
              <p style={{fontSize:12,color:'#cbd5e1',lineHeight:1.7,margin:'10px 0 8px'}}>
                Project <strong>z31rnrvbns</strong> · poolverge.com
              </p>
              {metrics && <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,160px),1fr))',gap:12,margin:'12px 0 16px'}}>
                {[
                  {label:'Sessions',value:metrics.sessions},
                  {label:'Bot sessions',value:metrics.botSessions},
                  {label:'Visitors',value:metrics.users},
                  {label:'Dead clicks',value:metrics.deadClicks},
                  {label:'Rage clicks',value:metrics.rageClicks},
                  {label:'Script errors',value:metrics.scriptErrors},
                ].map(item=><div key={item.label} style={{background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.06)',borderRadius:8,padding:'14px 16px'}}>
                  <div style={{fontSize:9,color:'#64748b',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:4}}>{item.label}</div>
                  <div style={{fontSize:22,color:item.label==='Sessions'?'#6366f1':item.label==='Bot sessions'?'#f59e0b':item.label==='Visitors'?'#10b981':'#e2e8f0',fontWeight:800}}>{metric(item.value)}</div>
                </div>)}
              </div>}
              {poolClarityLoading && <p style={{fontSize:11,color:'#94a3b8'}} role="status">Checking Clarity analytics…</p>}
              {poolClarityError && <p style={{fontSize:11,color:'#fca5a5'}} role="alert">Clarity API: {poolClarityError}</p>}
              {!poolClarityLoading && poolClarity?.api_status==='token_required' &&
                <p style={{fontSize:12,color:'#fbbf24',lineHeight:1.6}}>
                  Website tracking is installed. To import Clarity session statistics here,
                  connect PoolVerge's existing project with its Microsoft Data Export API token.
                  No new Clarity project or tracking installation is needed.
                </p>}
              {!poolClarity?.connected && <div style={{margin:'12px 0',padding:14,border:'1px solid rgba(99,102,241,.3)',borderRadius:9}}>
                <div style={{fontSize:12,color:'#e2e8f0',fontWeight:700,marginBottom:6}}>
                  Connect existing PoolVerge Clarity analytics
                </div>
                <p style={{fontSize:11,color:'#94a3b8',lineHeight:1.6,margin:'0 0 10px'}}>
                  In the PoolVerge Clarity dashboard open Settings → Data Export → Generate new API token.
                  Paste it here to validate your existing project and save it encrypted on the server.
                  The token is never displayed again.
                </p>
                <div style={{display:'flex',flexWrap:'wrap',gap:8,alignItems:'center'}}>
                  <input type="password" autoComplete="off" aria-label="Clarity Data Export API token"
                    placeholder="Clarity Data Export API token"
                    value={poolClarityToken} onChange={e=>setPoolClarityToken(e.target.value)}
                    style={{flex:'1 1 240px',minWidth:180,padding:'9px 12px',borderRadius:6,
                      background:'rgba(255,255,255,.04)',border:'1px solid rgba(148,163,184,.35)',
                      color:'#e2e8f0',fontSize:12}}/>
                  <button type="button" disabled={poolClaritySaving||!poolClarityToken.trim()}
                    onClick={connectPoolClarity}
                    style={{...S.btn('primary'),fontSize:11,padding:'8px 12px'}}>
                    {poolClaritySaving?'Validating with Microsoft…':'Verify & Connect Clarity'}
                  </button>
                </div>
                {poolClarityConnectError && <p role="alert" style={{fontSize:11,color:'#fca5a5',marginTop:9}}>{poolClarityConnectError}</p>}
              </div>}
              {!poolClarityLoading && poolClarity?.api_status==='error' &&
                <p style={{fontSize:11,color:'#fca5a5'}} role="alert">{poolClarity.message||'Clarity export failed; saved data is preserved.'}</p>}
              {!poolClarityLoading && poolClarity?.api_status==='pending' &&
                <p style={{fontSize:11,color:'#cbd5e1'}}>The next provider refresh is pending. No sessions have been confirmed yet.</p>}
              {poolClarity?.synced_at && <p style={{fontSize:11,color:'#94a3b8'}}>
                {poolClarity.cached?'Saved snapshot':'Latest provider report'} · Last 3 days ·
                {new Date(poolClarity.synced_at).toLocaleString('en-US',{timeZone:'America/New_York',timeZoneName:'short'})}
              </p>}
              <div style={{display:'flex',gap:14,alignItems:'center',flexWrap:'wrap',marginTop:12}}>
                <a href="https://clarity.microsoft.com/projects/view/z31rnrvbns/dashboard"
                  target="_blank" rel="noreferrer" style={{fontSize:12,color:'#a5b4fc'}}>
                  Open PoolVerge Clarity dashboard
                </a>
                <button onClick={()=>setPoolClarityTick(t=>t+1)} disabled={poolClarityLoading}
                  style={{...S.btn('ghost'),fontSize:11,padding:'6px 10px'}}>
                  {poolClarityLoading?'Checking…':'Refresh connection status'}
                </button>
              </div>
              <p style={{fontSize:11,color:'#94a3b8',lineHeight:1.6,margin:'10px 0 0'}}>
                Dashboard recordings and heatmaps remain in Microsoft Clarity. This panel displays aggregate session reporting only; Google clicks are a separate metric.
              </p>
            </section>
          })()}

          {/* Product-scoped Clarity reporting for all registered businesses except PoolVerge. */}
          {seoProduct!=='pool_crm' && (()=>{
            const row=clarityRows.find(r=>r.product_id===seoProduct)
            const id=row?.tracking_id
            const name=reportingProducts.find(p=>p.product_id===seoProduct)?.name||seoProduct
            const metrics=businessClarity?.metrics||businessClarity?.last_snapshot?.metrics
            const fmt=v=>typeof v==='number'?v.toLocaleString('en-US'):'—'
            return <section aria-label={name+' Microsoft Clarity'} style={CC.card({padding:'22px 24px',marginBottom:18})}>
              <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:12,flexWrap:'wrap'}}>
                <span aria-hidden="true" style={{fontSize:16}}>🟣</span>
                <strong style={{fontSize:14,fontWeight:800,color:'#fff'}}>Microsoft Clarity · {name}</strong>
                <span style={{marginLeft:'auto',fontSize:10,fontWeight:700,padding:'3px 9px',borderRadius:10,background:businessClarity?.connected?'rgba(16,185,129,.15)':'rgba(245,158,11,.12)',color:businessClarity?.connected?'#10b981':'#fbbf24'}}>
                  {businessClarityLoading?'Checking connection…':businessClarityError?'Connection check failed':businessClarity?.connected?'Analytics API connected':id?'Tracking registered · API not connected':'Clarity project not registered'}
                </span>
              </div>
              <p style={{fontSize:12,color:'#cbd5e1'}}>Project: {id||'Not registered'} · Website tracking and reporting are verified separately.</p>
              {metrics&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,160px),1fr))',gap:12,margin:'12px 0 16px'}}>
                {[
                  ['Sessions',metrics.sessions],['Bot sessions',metrics.botSessions],['Visitors',metrics.users],
                  ['Dead clicks',metrics.deadClicks],['Rage clicks',metrics.rageClicks],['Script errors',metrics.scriptErrors]
                ].map(([label,value])=><div key={label} style={{background:'rgba(255,255,255,.03)',border:'1px solid rgba(255,255,255,.06)',borderRadius:8,padding:'14px 16px'}}>
                  <div style={{fontSize:9,color:'#64748b',textTransform:'uppercase',letterSpacing:'.06em',marginBottom:4}}>{label}</div>
                  <div style={{fontSize:22,color:label==='Sessions'?'#6366f1':label==='Bot sessions'?'#f59e0b':label==='Visitors'?'#10b981':'#e2e8f0',fontWeight:800}}>{fmt(value)}</div>
                </div>)}
              </div>}
              {businessClarityLoading&&<p role="status">Checking Clarity analytics…</p>}
              {businessClarityError&&<p role="alert" style={{color:'#fca5a5',fontSize:12}}>{businessClarityError}</p>}
              {id&&!businessClarityLoading&&!businessClarityError&&businessClarity&&!businessClarity.connected&&<div style={{padding:14,border:'1px solid rgba(99,102,241,.3)',borderRadius:9}}>
                <strong style={{fontSize:12}}>Connect existing {name} Clarity analytics</strong>
                <p style={{fontSize:11,color:'#94a3b8'}}>Generate this business's Data Export API token in Microsoft Clarity Settings → Data Export. Tokens are stored separately and encrypted.</p>
                <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                  <input type="password" autoComplete="off" aria-label={name+' Clarity Data Export API token'}
                    placeholder="Clarity Data Export API token" value={businessClarityToken}
                    onChange={e=>setBusinessClarityToken(e.target.value)}
                    style={{flex:'1 1 240px',minWidth:180,padding:10,borderRadius:6,background:'rgba(255,255,255,.04)',color:'#fff',border:'1px solid #475569'}} />
                  <button type="button" onClick={connectBusinessClarity} disabled={businessClaritySaving||!businessClarityToken.trim()}
                    style={{...S.btn('primary'),fontSize:11}}>
                    {businessClaritySaving?'Verifying…':'Verify & Connect Clarity'}
                  </button>
                </div>
              </div>}
              {!id&&<p style={{fontSize:12,color:'#fbbf24'}}>Register this business's existing Clarity project ID and website tracking before connecting an API token.</p>}
              {businessClarity?.synced_at&&<p style={{fontSize:11,color:'#94a3b8'}}>Saved snapshot · Last 3 days · {new Date(businessClarity.synced_at).toLocaleString('en-US',{timeZone:'America/New_York'})}</p>}
              <div style={{display:'flex',gap:12,flexWrap:'wrap',marginTop:12}}>
                {id&&<a href={'https://clarity.microsoft.com/projects/view/'+encodeURIComponent(id)+'/dashboard'} target="_blank" rel="noreferrer" style={{fontSize:12,color:'#a5b4fc'}}>Open {name} Clarity dashboard</a>}
                <button onClick={()=>setBusinessClarityTick(v=>v+1)} disabled={businessClarityLoading} style={{...S.btn('ghost'),fontSize:11}}>Refresh connection status</button>
              </div>
              <p style={{fontSize:11,color:'#94a3b8'}}>Recordings and heatmaps stay in Microsoft Clarity · Aggregate reporting only.</p>
            </section>
          })()}

          {/* Bing reporting is product-scoped to the currently selected product. */}
          <div style={CC.card({padding:'22px 24px'})}>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:16 }}>
              <span style={{ fontSize:16 }}>🟠</span>
              <div style={{ fontSize:14, fontWeight:800, color:'#fff' }}>Bing Webmaster Tools</div>
              {bingConnected
                ? <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:10, background:'rgba(16,185,129,.15)', color:'#10b981', marginLeft:'auto' }}>✅ Connected</span>
                : bingData?.error === 'bing_site_not_verified'
                ? <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:10, background:'rgba(245,158,11,.15)', color:'#f59e0b', marginLeft:'auto' }}>Pending verification</span>
                : <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:10, background:'rgba(100,116,139,.15)', color:'#64748b', marginLeft:'auto' }}>Not connected</span>
              }
            </div>
            {bingConnected && bingData ? (<>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:12, marginBottom: bingData.topKeywords?.length > 0 ? 16 : 0 }}>
                {[
                  { label:'Impressions',  value: bingData.impressions?.toLocaleString() ?? '—', color:'#6366f1' },
                  { label:'Clicks',       value: bingData.clicks?.toLocaleString() ?? '—',       color:'#10b981' },
                  { label:'CTR',          value: bingData.ctr == null ? '—' : `${bingData.ctr}%`,                        color:'#f59e0b' },
                  { label:'Avg Position', value: bingData.avgPosition || '—',                    color:'#f97316' },
                ].map((m,i)=>(
                  <div key={i} style={{ background:'rgba(255,255,255,.03)', borderRadius:8, padding:'14px 16px', border:'1px solid rgba(255,255,255,.06)' }}>
                    <div style={{ fontSize:9, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:4 }}>{m.label}</div>
                    <div style={{ fontSize:22, fontWeight:800, color:m.color }}>{m.value}</div>
                  </div>
                ))}
              </div>
              {bingData.topKeywords?.length > 0 && (
                <table style={{ width:'100%', borderCollapse:'collapse' }}>
                  <thead><tr>{['Keyword','Position','Clicks','Impressions'].map(h=>(
                    <th key={h} style={{ padding:'6px 10px', textAlign:'left', fontSize:10, color:'#475569', textTransform:'uppercase', letterSpacing:'.06em', borderBottom:'1px solid rgba(255,255,255,.06)' }}>{h}</th>
                  ))}</tr></thead>
                  <tbody>{bingData.topKeywords.slice(0,8).map((k,i)=>(
                    <tr key={i} style={{ borderBottom:'1px solid rgba(255,255,255,.04)' }}>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#e2e8f0' }}>{k.query}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, fontWeight:700, color: k.avgPosition<=10?'#10b981':k.avgPosition<=20?'#f59e0b':'#f97316' }}>{k.avgPosition}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#94a3b8' }}>{k.clicks}</td>
                      <td style={{ padding:'8px 10px', fontSize:13, color:'#6366f1' }}>{k.impressions}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              <div style={{ fontSize:11, color:'#475569', marginTop:8 }}>{bingData.rangeStart && bingData.rangeEnd ? `${bingData.rangeStart} – ${bingData.rangeEnd}` : 'Provider-returned range (not independently verified)'} · {bingData.siteUrl}</div>
            </>) : (
              <div style={{ fontSize:12, color:'#475569' }}>
                {bingData === null
                  ? 'Checking connection…'
                  : bingData?.error === 'bing_site_not_verified'
                  ? (bingData?.message || 'Domain is configured but still pending verification in Bing Webmaster Tools.')
                  : bingData?.error === 'request_failed'
                  ? 'Bing reporting request failed. No traffic conclusion can be drawn from this state.'
                  : (bingData?.message || 'Bing reporting is not connected for this product.')}
              </div>
            )}
          </div>

          </>
        </>)}

        {/* ═══ SALES TAB ═══ */}
        {tab==='sales' && <SalesPipeline data={data} supabase={supabase} registryProducts={reportingProducts} />}

        {/* ═══ CRM TAB ═══ */}
        {tab==='crm' && (<>
          {/* ── CRM scope: TaxRes CRM offices only (TCR Supabase) ── */}
          {(()=>{
            // CRM account drilldown — TaxRes local tenants + product platform-metrics offices.
            const selectedProduct = PRODUCT_REGISTRY.find(p => p.key === crmProduct && !p.isTenant)
              || { key: crmProduct, label: reportingProducts.find(p=>p.product_id===crmProduct)?.name || crmProduct }
            const localTaxRes = (data.tenants || []).filter(t =>
              !['DEMO','TRC-003'].includes(String(t.tenant_code || '').toUpperCase())
            )
            const remoteOffices = (crmRemoteData?.offices || []).map(o=>({
              id:o.id, firm_name:o.name, status:o.is_active===false?'inactive':'active', tenant_code:o.subscription_status || '',
              client_count:o.active_clients ?? o.customer_count, lead_count:o.active_leads ?? o.lead_count, employee_count:o.active_staff ?? o.staff_count,
              cases_count:o.open_jobs ?? o.job_count, tasks_count:o.pending_tasks, transactions_count:o.outstanding_invoices, mrr:o.mrr, remote:true,
            }))
            const crmTenants = crmProduct === 'taxres_crm' ? localTaxRes : remoteOffices
            const activeTenant = crmAccount === 'all' ? null : crmTenants.find(t=>String(t.id)===String(crmAccount))
            const productMetrics = crmProduct === 'taxres_crm' ? null : (crmRemoteData?.metrics || {})
            const selectedMetrics = activeTenant && crmAccountMetrics?.metrics ? crmAccountMetrics.metrics : null
            const metricValue = (tenantKey, productKey, taxresFallback) => {
              if (selectedMetrics) return selectedMetrics[productKey] ?? '—'
              if (activeTenant) return activeTenant[tenantKey] ?? '—'
              if (crmProduct !== 'taxres_crm') return productMetrics[productKey] ?? '—'
              return taxresFallback
            }
            const taxresMetrics = taxresScopeData?.metrics || {}
            const hasLiveTaxresMetrics = taxresScopeData?.metrics_source === 'live_taxres_family'
            // Licensed seats are billing/provisioning data, not CRM activity.
            // Keep this metric on the central tenant directory, where Nashville's
            // contracted seat count is authoritative even though its CRM lives remotely.
            const taxresSeatCount = localTaxRes.reduce((sum, tenant) => {
              const billed = Number(tenant.billing_seats || 0)
              const active = Number(tenant.employee_count || 0)
              return sum + (billed > 0 ? billed : active)
            }, 0)
            const selectedTaxresSeats = activeTenant
              ? (Number(activeTenant.billing_seats || 0) > 0
                  ? Number(activeTenant.billing_seats)
                  : Number(activeTenant.employee_count || 0))
              : taxresSeatCount
            const taxresStorageLabel = !hasLiveTaxresMetrics
              ? '—'
              : taxresMetrics.storage_files > 0
                ? `${fmtBytes(taxresMetrics.storage_bytes)} · ${Number(taxresMetrics.storage_files).toLocaleString()} files`
                : `${fmtBytes(taxresMetrics.storage_bytes)} · 0 files`
            return (<>
          <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:18,
            background:'rgba(99,102,241,.06)', border:'1px solid rgba(99,102,241,.15)',
            borderRadius:10, padding:'10px 16px' }}>
            <span style={{ fontSize:11, fontWeight:700, color:'#475569' }}>Product:</span>
            <select value={crmProduct} onChange={e=>setCrmProduct(e.target.value)}
              style={{ fontSize:12, fontWeight:800, background:'rgba(99,102,241,.15)', border:'1px solid rgba(99,102,241,.3)', borderRadius:6, color:'#a5b4fc', padding:'4px 8px', cursor:'pointer' }}>
              {(reportingProducts.length ? reportingProducts.map(p=>({ key:p.product_id, label:p.name })) : PRODUCT_REGISTRY.filter(p=>!p.isTenant && ['live','available','building'].includes(p.lifecycleStage)).map(p=>({key:p.key,label:p.label})))
                .filter((p,i,a)=>a.findIndex(x=>x.key===p.key)===i)
                .map(p=><option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
            <span style={{ fontSize:11, fontWeight:700, color:'#475569', marginLeft:8 }}>Account:</span>
            <select value={crmAccount} onChange={e=>setCrmAccount(e.target.value)}
              style={{ fontSize:12, fontWeight:700, background:'rgba(99,102,241,.15)',
                border:'1px solid rgba(99,102,241,.3)', borderRadius:6, color:'#e2e8f0',
                padding:'4px 8px', cursor:'pointer' }}>
              <option value="all">All {selectedProduct.label} Offices</option>
              {crmTenants.map(t=>(
                <option key={t.id} value={t.id}>{t.firm_name}</option>
              ))}
            </select>
            {activeTenant && (
              <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:20,
                background: activeTenant.status==='active'?'rgba(16,185,129,.15)':'rgba(245,158,11,.15)',
                color: activeTenant.status==='active'?'#10b981':'#f59e0b' }}>
                {activeTenant.status} · {activeTenant.tenant_code}
              </span>
            )}
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:14, marginBottom:24 }}>
            {(activeTenant ? [
              { label:`Clients — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? (taxresMetrics.clients ?? '—') : metricValue('client_count','active_clients','—')), icon:'🏢', color:'#10b981' },
              { label:`Leads — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? (taxresMetrics.leads ?? '—') : metricValue('lead_count','active_leads','—')), icon:'👤', color:'#a855f7' },
              { label:`Seats — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? selectedTaxresSeats : metricValue('employee_count','active_staff','—')), icon:'👥', color:'#6366f1' },
              { label:`Jobs / Cases — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? (taxresMetrics.cases ?? '—') : metricValue('cases_count','open_jobs','—')), icon:'📁', color:'#6366f1' },
              { label:`Pending Tasks — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? (taxresMetrics.pending_tasks ?? '—') : metricValue('tasks_count','pending_tasks','—')), icon:'✅', color:'#0ea5e9' },
              { label:`Outstanding Invoices — ${activeTenant.firm_name}`, value:String(crmProduct==='taxres_crm' ? (taxresMetrics.outstanding_invoices ?? '—') : metricValue('transactions_count','outstanding_invoices','—')), icon:'💳', color:'#f59e0b' },
            ] : crmProduct !== 'taxres_crm' ? [
              { label:`Active Clients — ${selectedProduct.label}`, value:String(productMetrics.active_clients ?? '—'), icon:'🏢', color:'#10b981' },
              { label:`Active Leads — ${selectedProduct.label}`, value:String(productMetrics.active_leads ?? '—'), icon:'👤', color:'#a855f7' },
              { label:`Active Staff — ${selectedProduct.label}`, value:String(productMetrics.active_staff ?? '—'), icon:'👥', color:'#6366f1' },
              { label:`Active Offices — ${selectedProduct.label}`, value:String(productMetrics.active_offices ?? crmTenants.length), icon:'📁', color:'#6366f1' },
              { label:`Open Jobs — ${selectedProduct.label}`, value:String(productMetrics.open_jobs ?? productMetrics.pending_tasks ?? '—'), icon:'✅', color:'#0ea5e9' },
              { label:`MRR — ${selectedProduct.label}`, value:productMetrics.mrr != null ? `$${Number(productMetrics.mrr).toLocaleString()}` : '—', icon:'💳', color:'#f59e0b' },
            ] : [
              { label:'Total Clients — TaxRes Offices', value:String(taxresMetrics.clients ?? '—'), icon:'🏢', color:'#10b981' },
              { label:'Total Leads — TaxRes Offices', value:String(taxresMetrics.leads ?? '—'), icon:'👤', color:'#a855f7' },
              { label:'Total Seats — TaxRes Offices', value:String(selectedTaxresSeats), icon:'👥', color:'#6366f1' },
              { label:'Pending E-Signs', value:String(taxresMetrics.pending_esigns ?? '—'), icon:'✍️', color:'#8b5cf6' },
              { label:'Demos Today', value:String(taxresMetrics.demos_today ?? '—'), icon:'📅', color:'#0ea5e9' },
              { label:'Central TaxRes Storage', value:hasLiveTaxresMetrics ? taxresStorageLabel : '—', icon:'💾', color:'#f59e0b' },
            ]).map(k => <KPICard key={k.label} {...k} />)}
            {crmRemoteLoading && <div style={{gridColumn:'1/-1',fontSize:12,color:'#64748b'}}>Loading {selectedProduct.label} offices…</div>}
            {crmRemoteError && <div style={{gridColumn:'1/-1',fontSize:12,color:'#fca5a5'}}>CRM metrics: {crmRemoteError}</div>}
            {crmProduct==='taxres_crm' && taxresScopeLoading && <div style={{gridColumn:'1/-1',fontSize:12,color:'#64748b'}}>Refreshing TaxRes scope…</div>}
            {crmProduct==='taxres_crm' && taxresScopeError && <div style={{gridColumn:'1/-1',fontSize:12,color:'#fca5a5'}}>TaxRes metrics: {taxresScopeError}</div>}
          </div>
          {crmProduct==='taxres_crm' && <p style={{fontSize:11,color:'#94a3b8',marginTop:-12,marginBottom:18}}>
            File storage counts registered objects in the central TaxRes family (Tax Case Review and Centurion).
            Separate Supabase projects, including Nashville, are not included in this total.
          </p>}
          </>)
          })()}

          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:18 }}>
            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>Upcoming demos</div>
              {crmUpcomingDemos.length===0
                ? <div style={{ fontSize:13, color:'#475569' }}>No demos scheduled for this scope.</div>
                : crmUpcomingDemos.map((e,i) => (
                <div key={i} style={{ display:'flex', gap:10, padding:'9px 0',
                  borderBottom: i<crmUpcomingDemos.length-1?'1px solid rgba(99,102,241,.1)':'none' }}>
                  <div style={{ fontSize:11, color:'#6366f1', fontWeight:700, width:60, flexShrink:0 }}>
                    {new Date(e.start).toLocaleDateString('en-US',{month:'short',day:'numeric'})}
                  </div>
                  <div>
                    {(() => { const badge = parseEventBadge(e.title); return badge ? (
                      <span style={{ display:'inline-flex', alignItems:'center', gap:4, background:badge.bg, color:badge.text, fontSize:9, fontWeight:700, padding:'2px 6px', borderRadius:3, marginBottom:2, textTransform:'uppercase', letterSpacing:'.04em' }}>
                         {badge.logo && <img src={badge.logo} alt="" aria-hidden="true" style={{ width:14, height:14, objectFit:'contain', borderRadius:3 }} />}
                         {badge.label}
                       </span>
                    ) : null })()}
                    <div style={{ fontSize:13, color:'#e2e8f0' }}>{(e.title||'Demo').replace(/^\[[^\]]+\]\s*/,'')}</div>
                  </div>
                </div>
              ))}
            </div>

            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>IRS deadlines this week</div>
              {crmUpcomingDeadlines.length===0
                ? <div style={{ fontSize:13, color:'#10b981' }}>✅ No urgent deadlines</div>
                : crmUpcomingDeadlines.map((d,i) => {
                  const days = Math.ceil((new Date(d.dueDate)-new Date())/86400000)
                  return (
                    <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'9px 0',
                      borderBottom: i<crmUpcomingDeadlines.length-1?'1px solid rgba(99,102,241,.1)':'none' }}>
                      <div style={{ fontSize:13, color:'#e2e8f0' }}>{d.title}</div>
                      <span style={{ fontSize:10, fontWeight:700, padding:'3px 9px', borderRadius:20,
                        background:days<=3?'rgba(239,68,68,.15)':'rgba(245,158,11,.15)',
                        color:days<=3?'#ef4444':'#f59e0b' }}>
                        {days<=0?'TODAY':days===1?'TOMORROW':`${days}d`}
                      </span>
                    </div>
                  )
                })}
            </div>
          </div>
        </>)}

        {/* ═══ GOALS TAB ═══ */}
        {tab==='goals' && (<>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:18 }}>
            <div style={CC.card({padding:'26px 28px'})}>
              <div style={CC.sectionLabel}>{new Date().getFullYear()} Business goals</div>
              {displayedGoals.map(g => <GoalBar key={g.label} {...g} />)}
            </div>
            <div style={CC.card({padding:'26px 28px'})}>
              <div style={CC.sectionLabel}>Goal status</div>
              {displayedGoals.map(g => {
                const available = g.current !== null && g.current !== undefined && Number.isFinite(Number(g.current))
                const pct = available ? Math.min(100,Math.round((Number(g.current)/g.target)*100)) : null
                const targetReached = pct !== null && pct >= 100
                return (
                  <div key={g.label} style={{ display:'flex', justifyContent:'space-between', alignItems:'center',
                    padding:'12px 0', borderBottom:'1px solid rgba(99,102,241,.1)' }}>
                    <div style={{ fontSize:13, color:'#e2e8f0', fontWeight:600 }}>{g.label}</div>
                    <span style={{ fontSize:11, fontWeight:700, padding:'4px 10px', borderRadius:20,
                      background:targetReached?'rgba(16,185,129,.15)':'rgba(245,158,11,.15)',
                      color:targetReached?'#10b981':'#fbbf24' }}>
                      {pct === null ? '— Awaiting data' : targetReached ? '✓ Target reached' : 'In progress'}
                    </span>
                  </div>
                )
              })}
              <div style={{ fontSize:11, color:'#475569', marginTop:16 }}>
                Goal status shows attainment against each target; monthly and rolling-period goals are not measured against annual elapsed days.
              </div>
            </div>
          </div>
        </>)}

        {/* ═══ SYSTEM TAB ═══ */}
        {tab==='system' && (<>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:18, marginBottom:18 }}>
            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>Service status</div>
              {(()=>{
                const checks = [
                  { label:'Supabase DB',          ok: sysStatus?.dbOk ?? null, kind:'service' },
                  { label:'Email (Stalwart)',      ok: sysStatus?.mailOk ?? null, kind:'reachability' },
                  { label:'taxrescrm.net',         ok: sysStatus?.netOk ?? null, kind:'reachability' },
                  { label:'taxrescrm.app',         ok: sysStatus?.appOk ?? null, kind:'reachability' },
                  { label:'GA4 · TaxRes (G-M6J80B65LG)',   ok: ga4BlockedProducts.includes('taxres_crm') ? false : ga4LiveProducts.includes('taxres_crm') ? true : null, kind:'connected' },
                  { label:'GA4 · RomyLabs (G-2MSNYF9XBE)', ok: ga4BlockedProducts.includes('romylabs') ? false : ga4LiveProducts.includes('romylabs') ? true : null, kind:'connected' },
                  { label:'Clarity · TaxRes (xyck7g2mfl)',  ok: clarityRows.some(row=>row.product_id==='taxres_crm' && ['live','connected'].includes(row.status) && Date.now()-Date.parse(row.last_verified_at)<48*3600000) ? true : null, kind:'connected' },
                  { label:'Clarity · RomyLabs (y54zqoj6c2)',ok: clarityRows.some(row=>row.product_id==='romylabs' && ['live','connected'].includes(row.status) && Date.now()-Date.parse(row.last_verified_at)<48*3600000) ? true : null, kind:'connected' },
                  { label:'Google Search Console', ok: gscConnected ? true : null, kind:'connected' },
                  { label:'Bing Webmaster',        ok: bingConnected ? true : null, kind:'connected' },
                ]
                return checks.map((s,i)=>(
                  <div key={i} style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                    padding:'11px 0', borderBottom: i<checks.length-1?'1px solid rgba(99,102,241,.1)':'none' }}>
                    <div style={{ fontSize:13, color:'#e2e8f0' }}>{s.label}</div>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <StatusDot ok={s.ok} />
                      <span style={{ fontSize:11, fontWeight:600, color: s.ok===null?'#475569':s.ok?'#10b981':'#ef4444' }}>
                        {s.ok===null
                          ? (sysStatus===null?'Checking…':s.kind==='connected'?'Not verified':'Unknown')
                          : s.ok
                            ? (s.kind==='reachability'?'Responded (HTTP unverified)':s.kind==='connected'?'Connected':'Operational')
                            : (s.kind==='reachability'?'Unreachable':s.kind==='connected'?'Not connected':'Down')}
                      </span>
                    </div>
                  </div>
                ))
              })()}
            </div>

            <div style={CC.card({padding:'22px 24px'})}>
              <div style={CC.sectionLabel}>Connect APIs</div>
              {[
                { label:'GA4 · TaxRes',          key:'ga4',     status:ga4LiveProducts.includes('taxres_crm')?'live':ga4EnabledProducts.includes('taxres_crm')?'configured':'not configured' },
                { label:'GA4 · RomyLabs',         key:'ga4rl',   status:ga4LiveProducts.includes('romylabs')?'live':ga4EnabledProducts.includes('romylabs')?'configured':'not configured' },
                { label:'Google Search Console', key:'gsc',     status:gscLiveProducts.includes('taxres_crm')?'live':'not configured' },
                { label:'Clarity · TaxRes',       key:'clarity', status:clarityRows.find(row=>row.product_id==='taxres_crm')?.status||'not configured' },
                { label:'Clarity · RomyLabs',     key:'claritrl',status:clarityRows.find(row=>row.product_id==='romylabs')?.status||'not configured' },
                { label:'Bing Webmaster',        key:'bing',    status:bingConnected?'live for selected SEO product':'check in Search tab' },
              ].map((api,i) => (
                <div key={i} style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
                  padding:'11px 0', borderBottom: i<3?'1px solid rgba(99,102,241,.1)':'none' }}>
                  <div>
                    <div style={{ fontSize:13, color:'#e2e8f0', fontWeight:600 }}>{api.label}</div>
                    <div style={{ fontSize:10, color:api.status==='live'?'#10b981':'#94a3b8', fontWeight:600, textTransform:'uppercase', marginTop:2 }}>{api.status}</div>
                  </div>
                  <button onClick={()=>{
                    if(api.key==='ga4' || api.key==='ga4rl') {
                      setMarketingProduct(api.key==='ga4'?'taxres_crm':'romylabs')
                      setTab('marketing')
                    } else {
                      setSeoProduct(api.key==='claritrl'?'romylabs':'taxres_crm')
                      setTab('search')
                    }
                  }} style={{ ...S.btn('ghost'), fontSize:11, padding:'5px 14px' }}>View integration</button>
                </div>
              ))}
              <div style={{ fontSize:11, color:'#475569', marginTop:14 }}>
                API keys are stored in Supabase Vault — never visible after saving.
              </div>
            </div>
          </div>

          <section style={{ ...CC.card(), padding:'20px 24px', background:'rgba(16,185,129,.04)', border:'1px solid rgba(16,185,129,.15)' }} aria-label="Daily executive email status">
            <div style={{ fontSize:13, color:'#10b981', fontWeight:700, marginBottom:6 }}>Daily Executive Email</div>
            <div style={{ fontSize:12, color:'#94a3b8', marginBottom:14,lineHeight:1.7 }}>
              Scheduled for 7:00 AM America/New_York (Eastern; adjusts for daylight saving time).
              Recipient: romy@taxrescrm.net. Includes current platform totals, calendar and MRR.
            </div>
            <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
              <span style={{ fontSize:11, fontWeight:700, padding:'4px 12px', borderRadius:20,
                background:briefingStatus?.ready?'rgba(16,185,129,.15)':'rgba(245,158,11,.15)',
                color:briefingStatus?.ready?'#10b981':'#fbbf24' }}>
                {briefingStatus?.ready ? '✓ Scheduled' : briefingStatus ? '⚠ Not configured' : 'Status unverified'}
              </span>
              <button onClick={async()=>{
                setBriefingTestBusy(true);setBriefingTestMessage('');setBriefingTestOk(false)
                try {
                  const {data:result,error} = await supabase.functions.invoke('daily-briefing',{body:{mode:'test'}})
                  if(error || result?.sent !== true || result?.submitted !== true) {
                    throw new Error(error?.message || result?.error || 'The email provider did not confirm submission')
                  }
                  setBriefingTestOk(true)
                  setBriefingTestMessage('Test message accepted by the mail provider at '+new Date(result.submitted_at||Date.now()).toLocaleString('en-US',{timeZone:'America/New_York',timeZoneName:'short'})+'. Check the recipient mailbox for delivery.')
                } catch(error) {
                  setBriefingTestMessage('Test email failed: '+String(error?.message||error))
                } finally {
                  setBriefingTestBusy(false)
                  await reloadBriefingStatus().catch(e=>setBriefingStatusError(String(e?.message||e)))
                }
              }} disabled={briefingTestBusy}
                style={{ ...S.btn('ghost'), fontSize:11, padding:'4px 12px' }}>
                {briefingTestBusy?'Submitting test…':'Send Test'}
              </button>
              <button onClick={()=>reloadBriefingStatus().catch(e=>setBriefingStatusError(String(e?.message||e)))}
                style={{...S.btn('ghost'),fontSize:11,padding:'4px 12px'}}>Refresh status</button>
            </div>
            {briefingStatusError && <p role="alert" style={{color:'#fca5a5',fontSize:12,marginTop:10}}>Scheduler status unavailable: {briefingStatusError}</p>}
            {briefingStatus?.last_run && <p style={{color:'#cbd5e1',fontSize:11,marginTop:10,lineHeight:1.6}}>
              Last attempt: {new Date(briefingStatus.last_run.attempted_at).toLocaleString('en-US',{timeZone:'America/New_York',timeZoneName:'short'})} ·
              {briefingStatus.last_run.mode==='test'?' Test':' Scheduled'} · {briefingStatus.last_run.status}
              {briefingStatus.last_run.error ? ' · '+briefingStatus.last_run.error : ''}
            </p>}
            {briefingTestMessage && <p role="status" style={{color:briefingTestOk?'#86efac':'#fca5a5',fontSize:12,marginTop:10,lineHeight:1.6}}>{briefingTestMessage}</p>}
          </section>
        </>)}

        {tab==='products' && <ProductsTab supabase={supabase} taxresActivity={activity} />}

        {tab==='linkedin' && (
          <div style={{ marginTop:0 }}>
            <LinkedInPublisher embeddedMode />
          </div>
        )}

        {tab==='support' && <SupportCenterTab supabase={supabase} />}

        {tab==='content' && (
          <div style={{ marginTop:0 }}>
            <ContentCenter embeddedMode />
          </div>
        )}

      </div>
    </div>
  )
}
const CONTENT_LABELS = {
  linkedin:     { label:'LinkedIn Post',      icon:'💼', color:'#0ea5e9' },
  article_idea: { label:'Article Idea',       icon:'📝', color:'#6366f1' },
  email:        { label:'Email Newsletter',   icon:'📧', color:'#10b981' },
  edu_tip:      { label:'Education Tip',      icon:'💡', color:'#f59e0b' },
  outreach:     { label:'Outreach Message',   icon:'📨', color:'#8b5cf6' },
}
const STATUS_COLORS = {
  draft:     '#475569',
  approved:  '#10b981',
  scheduled: '#6366f1',
  published: '#0ea5e9',
  archived:  '#334155',
}
const GENERATION_STEPS = [
  { key:'linkedin',     label:'LinkedIn Post',       icon:'💼' },
  { key:'article_idea', label:'Resource Article Idea',icon:'📝' },
  { key:'email',        label:'Email Newsletter',    icon:'📧' },
  { key:'edu_tip',      label:'Education Tip',       icon:'💡' },
  { key:'outreach_1',   label:'Outreach Message 1',  icon:'📨' },
  { key:'outreach_2',   label:'Outreach Message 2',  icon:'📨' },
  { key:'outreach_3',   label:'Outreach Message 3',  icon:'📨' },
]

// ── SupportCenterTab ──────────────────────────────────────────────────────────
// Registry-driven: reads product labels from list_all_product_tickets().
// Automatically shows new products without UI changes when they're support-enabled.
function SupportCenterTab({ supabase }) {
  const [tickets, setTickets]       = useState(null)
  const [loading, setLoading]       = useState(true)
  const [supportError, setSupportError] = useState('')
  const [statusSaveError, setStatusSaveError] = useState('')
  const [showQa, setShowQa]         = useState(false)
  const [filter, setFilter]         = useState('all')       // product_id or 'all'
  const [statusFilter, setStatus]   = useState('all')       // 'Open'|'In Progress'|'Resolved'|'all'
  const [selected, setSelected]     = useState(null)        // selected ticket id
  const [thread, setThread]         = useState(null)
  const [reply, setReply]           = useState('')
  const [replying, setReplying]     = useState(false)
  const [internalNote, setNote]     = useState('')
  const [addingNote, setAddingNote] = useState(false)

  // Badge colors — keyed to ticket_prefix for registry-agnostic rendering
  const PREFIX_COLORS = {
    TAX: { bg:'#1e3a5f', text:'#60a5fa' },
    CAM: { bg:'#0b2748', text:'#55B96A' },
    ARC: { bg:'#1a0a2e', text:'#a78bfa' },
    BOC: { bg:'#1a2e1a', text:'#34d399' },
  }
  function badgeStyle(ticketNumber) {
    const prefix = (ticketNumber || '').split('-')[0]
    const colors = PREFIX_COLORS[prefix] || { bg:'#1e293b', text:'#94a3b8' }
    return { display:'inline-block', background:colors.bg, color:colors.text,
             fontSize:10, fontWeight:700, padding:'2px 7px', borderRadius:4,
             letterSpacing:'.05em', marginRight:6 }
  }

  async function load() {
    setLoading(true)
    setSupportError('')
    try {
      const { data, error } = await supabase.rpc('list_all_product_tickets', {
        p_product_id: filter === 'all' ? null : filter,
        p_status: statusFilter === 'all' ? null : statusFilter,
        p_limit: 100,
      })
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('Support API returned an invalid ticket list')
      setTickets(data)
    } catch (err) {
      setTickets(null)
      setSupportError(err?.message || 'Support tickets could not be loaded')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [filter, statusFilter])

  async function openTicket(t) {
    setSelected(t)
    setThread(null)
    setReply('')
    setNote('')
    const { data } = await supabase.rpc('get_ticket_thread', { p_ticket_id: t.id })
    setThread(data || [])
  }

  async function sendReply() {
    if (!reply.trim() || !selected) return
    setReplying(true)
    await supabase.rpc('add_ticket_message_typed', {
      p_ticket_id: selected.id,
      p_sender: 'romy',
      p_message: reply.trim(),
      p_internal: false,
    })
    setReply('')
    setReplying(false)
    openTicket(selected)
    load()
  }

  async function sendInternalNote() {
    if (!internalNote.trim() || !selected) return
    setAddingNote(true)
    await supabase.rpc('add_ticket_message_typed', {
      p_ticket_id: selected.id,
      p_sender: 'romy',
      p_message: internalNote.trim(),
      p_internal: true,
    })
    setNote('')
    setAddingNote(false)
    openTicket(selected)
  }

  async function changeStatus(status) {
    if (!selected) return
    // External-product tickets can have NULL tenant_id; use the explicit
    // platform-admin RPC and only show success after its database confirmation.
    const ticketId = selected.id
    const { data: updated, error } = await supabase.rpc('admin_update_support_ticket_status', {
      p_ticket_id: ticketId,
      p_status: status,
    })
    if (error || updated !== true) {
      setStatusSaveError(error?.message || 'Ticket status was not saved. Verify your permissions and retry.')
      return
    }
    setStatusSaveError('')
    setSelected(current => current?.id === ticketId ? { ...current, status } : current)
    load()
  }

  // Derive unique products from loaded tickets for the filter bar
  const products = tickets
    ? [...new Map(tickets.map(t => [t.product_id, { id:t.product_id, label:t.product_label }])).values()]
    : []

  const STATUS_COLOR = { 'Open':'#ef4444', 'In Progress':'#f59e0b', 'Resolved':'#22c55e' }

  const S2 = {
    card:   { background:'#1e293b', border:'1px solid #334155', borderRadius:10 },
    input:  { background:'#0f172a', border:'1px solid #334155', borderRadius:8,
               color:'#f1f5f9', padding:'9px 12px', fontSize:13, width:'100%',
               boxSizing:'border-box' },
    btn: (v) => v === 'primary'
      ? { background:'#6366f1', color:'#fff', border:'none', borderRadius:8,
          padding:'9px 18px', fontSize:13, fontWeight:700, cursor:'pointer' }
      : { background:'transparent', color:'#94a3b8', border:'1px solid #334155',
          borderRadius:8, padding:'7px 14px', fontSize:12, cursor:'pointer' },
  }

  return (
    <div style={{ display:'grid', gridTemplateColumns:'1fr 420px', gap:20, alignItems:'start' }}>

      {/* ── Ticket list ── */}
      <div>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:16 }}>
          <div style={{ fontSize:17, fontWeight:800, color:'#fff' }}>🎫 Support Center</div>
          {statusSaveError && <div role="alert" style={{color:'#fca5a5',fontSize:12}}>{statusSaveError}</div>}
          <label style={{fontSize:11,color:'#cbd5e1',display:'flex',alignItems:'center',gap:6}}>
            <input type="checkbox" checked={showQa} onChange={e=>setShowQa(e.target.checked)} /> Show QA/test tickets
          </label>
          <div style={{ display:'flex', gap:8 }}>
            <select value={statusFilter} onChange={e=>setStatus(e.target.value)}
              style={{ ...S2.input, width:'auto', padding:'6px 10px', fontSize:12 }}>
              <option value="all">All Statuses</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
            </select>
            <select value={filter} onChange={e=>setFilter(e.target.value)}
              style={{ ...S2.input, width:'auto', padding:'6px 10px', fontSize:12 }}>
              <option value="all">All Products</option>
              {products.map(p => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
            <button onClick={load} style={S2.btn('ghost')}>↻</button>
          </div>
        </div>

        <div style={S2.card}>
          {loading ? (
            <div style={{ padding:24, textAlign:'center', color:'#94a3b8' }}>Loading…</div>
          ) : supportError ? (
            <div role="alert" style={{ padding:24,color:'#fca5a5' }}>Support data unavailable: {supportError}. <button type="button" onClick={load}>Retry</button></div>
          ) : !tickets || tickets.length === 0 ? (
            <div style={{ padding:24, textAlign:'center', color:'#475569', fontSize:13 }}>
              No tickets match these filters.
            </div>
          ) : tickets.filter(t => showQa || !/\b(?:qa\s+closeout|rt\s+acceptance|test\s+ticket)\b/i.test(String(t.subject || ''))).map(t => (
            <div key={t.id}
              onClick={() => openTicket(t)}
              style={{ padding:'12px 18px', borderBottom:'1px solid #1e293b',
                cursor:'pointer', background: selected?.id === t.id ? 'rgba(99,102,241,.1)' : 'transparent',
                transition:'background .1s' }}>
              <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:4 }}>
                {t.ticket_number && (
                  <span style={badgeStyle(t.ticket_number)}>{t.ticket_number}</span>
                )}
                <span style={{ fontSize:11, padding:'2px 8px', borderRadius:12, fontWeight:700,
                  background: STATUS_COLOR[t.status] + '22',
                  color: STATUS_COLOR[t.status] || '#94a3b8' }}>{t.status}</span>
                {t.needs_reply && (
                  <span style={{ fontSize:10, padding:'2px 7px', borderRadius:12, fontWeight:700,
                    background:'#ef444422', color:'#ef4444' }}>Needs Reply</span>
                )}
                <span style={{ fontSize:11, color:'#475569', marginLeft:'auto' }}>
                  {t.product_label}
                </span>
              </div>
              <div style={{ fontSize:13, fontWeight:600, color:'#e2e8f0' }}>{t.subject}</div>
              <div style={{ fontSize:11, color:'#475569', marginTop:2 }}>
                {t.display_customer || t.submitted_by_email}
                {' · '}
                {t.category} · {t.priority}
                {t.message_count > 0 && ` · ${t.message_count} message${t.message_count > 1 ? 's' : ''}`}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Ticket thread ── */}
      {selected ? (
        <div style={{ position:'sticky', top:0 }}>
          <div style={{ ...S2.card, padding:20, marginBottom:12 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12 }}>
              {selected.ticket_number && <span style={badgeStyle(selected.ticket_number)}>{selected.ticket_number}</span>}
              <span style={{ fontSize:11, padding:'2px 8px', borderRadius:12, fontWeight:700,
                background: STATUS_COLOR[selected.status] + '22',
                color: STATUS_COLOR[selected.status] || '#94a3b8' }}>{selected.status}</span>
              <span style={{ fontSize:11, color:'#475569', marginLeft:'auto' }}>{selected.product_label}</span>
            </div>
            <div style={{ fontSize:14, fontWeight:700, color:'#f1f5f9', marginBottom:4 }}>{selected.subject}</div>
            <div style={{ fontSize:12, color:'#64748b', marginBottom:12 }}>
              {selected.display_customer || selected.submitted_by_email}
              {' · '}{selected.category}{' · '}{selected.priority}
            </div>
            <div style={{ display:'flex', gap:6 }}>
              {['Open','In Progress','Resolved'].map(s => (
                <button key={s} onClick={() => changeStatus(s)} style={{
                  ...S2.btn(s === selected.status ? 'primary' : 'ghost'),
                  fontSize:11, padding:'5px 12px' }}>{s}</button>
              ))}
            </div>
          </div>

          {/* Thread */}
          <div style={{ ...S2.card, padding:0, marginBottom:12, maxHeight:320, overflowY:'auto' }}>
            {thread === null ? (
              <div style={{ padding:16, color:'#475569', fontSize:13 }}>Loading thread…</div>
            ) : thread.length === 0 ? (
              <div style={{ padding:16, color:'#475569', fontSize:13 }}>No messages yet.</div>
            ) : thread.filter(m => m.id).map(m => (
              <div key={m.id} style={{ padding:'10px 16px', borderBottom:'1px solid #1e293b' }}>
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                  <span style={{ fontSize:11, fontWeight:700,
                    color: m.is_internal ? '#f59e0b'
                         : m.sender === 'customer' ? '#60a5fa' : '#a78bfa' }}>
                    {m.is_internal ? '🔒 Internal' : m.sender === 'customer' ? '👤 Customer' : '🛠 Staff'}
                  </span>
                  <span style={{ fontSize:10, color:'#475569', marginLeft:'auto' }}>
                    {m.created_at ? new Date(m.created_at).toLocaleString() : ''}
                  </span>
                </div>
                {m.message ? (
                  <div style={{ fontSize:13, color: m.is_internal ? '#fbbf24' : '#e2e8f0',
                    fontStyle: m.is_internal ? 'italic' : 'normal', lineHeight:1.5 }}>
                    {m.message}
                  </div>
                ) : (
                  <div style={{ fontSize:12, color:'#475569', fontStyle:'italic' }}>
                    [internal note — not visible to customer]
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Reply */}
          <div style={{ ...S2.card, padding:14, marginBottom:8 }}>
            <div style={{ fontSize:11, fontWeight:700, color:'#6366f1', marginBottom:6 }}>Reply to Customer</div>
            <textarea style={{ ...S2.input, resize:'vertical' }} rows={3}
              placeholder="Type your reply…"
              value={reply} onChange={e => setReply(e.target.value)} />
            <button onClick={sendReply} disabled={replying || !reply.trim()}
              style={{ ...S2.btn('primary'), marginTop:8, width:'100%',
                opacity: replying || !reply.trim() ? 0.5 : 1 }}>
              {replying ? 'Sending…' : 'Send Reply'}
            </button>
          </div>

          {/* Internal Note */}
          <div style={{ ...S2.card, padding:14 }}>
            <div style={{ fontSize:11, fontWeight:700, color:'#f59e0b', marginBottom:6 }}>🔒 Internal Note</div>
            <textarea style={{ ...S2.input, resize:'vertical', borderColor:'#78350f' }} rows={2}
              placeholder="Private note — never visible to customer…"
              value={internalNote} onChange={e => setNote(e.target.value)} />
            <button onClick={sendInternalNote} disabled={addingNote || !internalNote.trim()}
              style={{ ...S2.btn('ghost'), marginTop:8, width:'100%', color:'#f59e0b',
                borderColor:'#78350f', opacity: addingNote || !internalNote.trim() ? 0.5 : 1 }}>
              {addingNote ? 'Saving…' : 'Save Internal Note'}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ ...S2.card, padding:32, textAlign:'center', color:'#475569' }}>
          <div style={{ fontSize:28, marginBottom:8 }}>🎫</div>
          <div style={{ fontSize:13 }}>Select a ticket to view the thread.</div>
        </div>
      )}
    </div>
  )
}


function ContentCenter({ embeddedMode = false }) {
  const [drafts, setDrafts]           = useState([])
  const [loading, setLoading]         = useState(true)
  const [genSteps, setGenSteps]       = useState(null)  // null=idle, array=generating
  const [filter, setFilter]           = useState('all')
  const [weekFilter, setWeekFilter]   = useState('all')
  const [selected, setSelected]       = useState(null)
  const [editing, setEditing]         = useState(false)
  const [editBody, setEditBody]       = useState('')
  const [saving, setSaving]           = useState(false)
  const [regenId, setRegenId]         = useState(null)
  const [toast, setToast]             = useState(null)
  const [useCrmData, setUseCrmData]   = useState(true)
  const [scores, setScores]           = useState({})

  function showToast(msg, ok=true) {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 3500)
  }

  async function loadDrafts() {
    setLoading(true)
    try {
      const { data, error } = await supabase.functions.invoke('content-generator', { body:{ action:'list_drafts', limit:200 } })
      if (error || !data?.ok) throw new Error(data?.error || error?.message || 'Could not load content drafts')
      setDrafts(data.drafts || [])
    } catch(e) {
      console.error('Content Center load failed', e)
      setDrafts([])
      showToast('Content Center could not load: ' + String(e?.message || e), false)
    }
    setLoading(false)
  }

  useEffect(() => { loadDrafts() }, [])

  // Simulate step-by-step progress during generation
  async function generate(force=false) {
    // Start progress animation
    setGenSteps(GENERATION_STEPS.map(s => ({ ...s, status:'pending' })))
    let stepIdx = 0

    const timer = setInterval(() => {
      setGenSteps(prev => {
        if (!prev) return prev
        const next = [...prev]
        // Complete current, start next
        if (stepIdx > 0) next[stepIdx-1] = { ...next[stepIdx-1], status:'done' }
        if (stepIdx < next.length) next[stepIdx] = { ...next[stepIdx], status:'active' }
        stepIdx++
        if (stepIdx > next.length) clearInterval(timer)
        return next
      })
    }, 3500)

    try {
      const { data, error } = await supabase.functions.invoke('content-generator', {
        body: { useCrmData },
        headers: force ? { 'x-force-regenerate': 'true' } : {}
      })
      clearInterval(timer)
      // Mark all done
      setGenSteps(GENERATION_STEPS.map(s => ({ ...s, status:'done' })))
      await loadDrafts()
      setTimeout(() => setGenSteps(null), 1200)
      showToast(data?.message === 'Already generated this week'
        ? 'Already generated this week. Use ↺ to overwrite.'
        : `Content pack ready — ${data?.drafts || 7} drafts created`)
    } catch(e) {
      clearInterval(timer)
      setGenSteps(null)
      showToast('Generation failed: ' + String(e), false)
    }
  }

  // Regenerate a single draft
  async function regenerateOne(draft) {
    setRegenId(draft.id)
    try {
      const { data, error } = await supabase.functions.invoke('content-generator', {
        body: { useCrmData, regenerateType: draft.content_type, regenerateId: draft.id }
      })
      if (error) throw error
      await loadDrafts()
      showToast('Regenerated ✓')
    } catch(e) {
      showToast('Regeneration failed: ' + String(e), false)
    }
    setRegenId(null)
  }

  async function updateStatus(id, status) {
    const { data, error } = await supabase.functions.invoke('content-generator', { body:{ action:'update_status', id, status } })
    if (error || !data?.ok) { showToast('Status update failed', false); return }
    setDrafts(prev => prev.map(d => d.id===id ? {...d, status} : d))
    if (selected?.id === id) setSelected(s => ({...s, status}))
    showToast(status==='approved'?'Approved ✓':status==='archived'?'Archived':status==='published'?'Marked published':'Updated')
  }

  async function deleteDraft(id) {
    const { data, error } = await supabase.functions.invoke('content-generator', { body:{ action:'delete_draft', id } })
    if (error || !data?.ok) { showToast('Delete failed', false); return }
    setDrafts(prev => prev.filter(d => d.id !== id))
    if (selected?.id === id) setSelected(null)
    showToast('Deleted')
  }

  async function saveEdit() {
    if (!selected) return
    setSaving(true)
    const { data, error } = await supabase.functions.invoke('content-generator', { body:{ action:'save_draft', id:selected.id, title:selected.title, body:editBody } })
    if (error || !data?.ok) { setSaving(false); showToast('Save failed', false); return }
    setDrafts(prev => prev.map(d => d.id===selected.id ? {...d, body: editBody} : d))
    setSelected(s => ({...s, body: editBody}))
    setEditing(false)
    setSaving(false)
    showToast('Saved')
  }

  // Generate content score for a draft (once, cached)
  async function scoreContent(draft) {
    if (scores[draft.id]) return
    const { data } = await supabase.functions.invoke('content-generator', {
      body: { scoreOnly: true, body: draft.body, contentType: draft.content_type }
    })
    if (data?.scores) setScores(prev => ({ ...prev, [draft.id]: data.scores }))
  }

  useEffect(() => {
    if (selected && !scores[selected.id]) scoreContent(selected)
  }, [selected])

  function copyToClipboard(text) {
    navigator.clipboard.writeText(text).then(() => showToast('Copied to clipboard'))
  }

  const filtered = drafts.filter(d => {
    if (filter !== 'all' && d.status !== filter) return false
    if (weekFilter !== 'all' && d.week_of !== weekFilter) return false
    return true
  })
  const weekGroups = filtered.reduce((acc, d) => {
    const w = d.week_of
    if (!acc[w]) acc[w] = []
    acc[w].push(d)
    return acc
  }, {})
  const allWeeks = [...new Set(drafts.map(d => d.week_of))].sort((a,b) => b.localeCompare(a))

  const CC = { card: { background:'rgba(255,255,255,.04)', border:'1px solid rgba(99,102,241,.18)', borderRadius:12 } }

  function StarRating({ n }) {
    return (
      <span>
        {[1,2,3,4,5].map(i => (
          <span key={i} style={{ color: i<=n ? '#f59e0b' : '#334155', fontSize:12 }}>★</span>
        ))}
      </span>
    )
  }

  return (
    <div style={{ display:'flex', height:'100vh', overflow:'hidden', background:'#0a0918' }}>

      {/* Toast */}
      {toast && (
        <div style={{ position:'fixed', top:20, right:20, zIndex:9999, padding:'10px 18px', borderRadius:8,
          background: toast.ok ? 'rgba(16,185,129,.9)' : 'rgba(239,68,68,.9)',
          color:'#fff', fontSize:13, fontWeight:600, boxShadow:'0 4px 20px rgba(0,0,0,.4)' }}>
          {toast.msg}
        </div>
      )}

      {/* Generation progress overlay */}
      {genSteps && (
        <div style={{ position:'fixed', inset:0, zIndex:9998, background:'rgba(10,9,24,.85)',
          display:'flex', alignItems:'center', justifyContent:'center' }}>
          <div style={{ ...CC.card, padding:'32px 40px', minWidth:340 }}>
            <div style={{ fontSize:16, fontWeight:800, color:'#fff', marginBottom:6 }}>Creating Content Pack</div>
            <div style={{ fontSize:12, color:'#475569', marginBottom:24 }}>Generating with TaxRes CRM brand voice…</div>
            {genSteps.map((step, i) => (
              <div key={i} style={{ display:'flex', alignItems:'center', gap:12, marginBottom:14 }}>
                <div style={{ width:22, textAlign:'center', fontSize:14 }}>
                  {step.status==='done'   ? '✅' :
                   step.status==='active' ? <span style={{ animation:'spin 1s linear infinite', display:'inline-block' }}>⟳</span> :
                   '⏳'}
                </div>
                <div style={{ fontSize:13, color: step.status==='done'?'#10b981':step.status==='active'?'#e2e8f0':'#475569',
                  fontWeight: step.status==='active' ? 700 : 400 }}>
                  {step.icon} {step.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Left: list panel */}
      <div style={{ width:300, borderRight:'1px solid rgba(99,102,241,.15)', overflowY:'auto', padding:'24px 0', flexShrink:0 }}>

        <div style={{ padding:'0 20px 16px' }}>
          <div style={{ fontSize:18, fontWeight:900, color:'#fff', marginBottom:2 }}>✍️ Content Center</div>
          <div style={{ fontSize:11, color:'#475569' }}>Approve drafts before publishing</div>
        </div>

        {/* Generate button */}
        <div style={{ padding:'0 20px 12px', display:'flex', gap:8 }}>
          <button onClick={() => generate(false)} disabled={!!genSteps} style={{
            flex:1, padding:'9px 0', borderRadius:8, border:'none', cursor:'pointer',
            background: genSteps ? 'rgba(99,102,241,.3)' : 'rgba(99,102,241,.85)',
            color:'#fff', fontWeight:700, fontSize:12,
          }}>✨ Create Content Pack</button>
          <button onClick={() => generate(true)} disabled={!!genSteps} title="Force regenerate this week"
            style={{ padding:'9px 12px', borderRadius:8, border:'1px solid rgba(99,102,241,.3)',
              background:'transparent', color:'#6366f1', cursor:'pointer', fontSize:12 }}>↺</button>
        </div>

        {/* CRM data toggle */}
        <div style={{ padding:'0 20px 16px', display:'flex', alignItems:'center', gap:8 }}>
          <div onClick={() => setUseCrmData(v=>!v)} style={{ width:32, height:18, borderRadius:9, cursor:'pointer',
            background: useCrmData ? '#6366f1' : '#334155', position:'relative', transition:'background .2s', flexShrink:0 }}>
            <div style={{ position:'absolute', top:2, left: useCrmData?14:2, width:14, height:14,
              borderRadius:'50%', background:'#fff', transition:'left .2s' }} />
          </div>
          <span style={{ fontSize:11, color: useCrmData ? '#a5b4fc' : '#475569' }}>
            Use recent CRM activity
          </span>
        </div>

        {/* Filters */}
        <div style={{ padding:'0 20px 8px', display:'flex', gap:3, flexWrap:'wrap' }}>
          {['all','draft','approved','published','archived'].map(s => (
            <button key={s} onClick={() => setFilter(s)} style={{
              padding:'3px 9px', borderRadius:20, border:'none', cursor:'pointer', fontSize:11, fontWeight:600,
              background: filter===s ? 'rgba(99,102,241,.4)' : 'rgba(255,255,255,.05)',
              color: filter===s ? '#a5b4fc' : '#64748b',
            }}>{s==='all'?'All':s.charAt(0).toUpperCase()+s.slice(1)}</button>
          ))}
        </div>

        {/* Week filter (content history) */}
        {allWeeks.length > 1 && (
          <div style={{ padding:'4px 20px 12px' }}>
            <div style={{ fontSize:10, fontWeight:700, color:'#334155', textTransform:'uppercase', letterSpacing:'.06em', marginBottom:6 }}>
              History
            </div>
            <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
              <button onClick={() => setWeekFilter('all')} style={{
                padding:'3px 9px', borderRadius:20, border:'none', cursor:'pointer', fontSize:10, fontWeight:600,
                background: weekFilter==='all' ? 'rgba(99,102,241,.3)' : 'rgba(255,255,255,.04)',
                color: weekFilter==='all' ? '#a5b4fc' : '#475569',
              }}>All weeks</button>
              {allWeeks.map(w => (
                <button key={w} onClick={() => setWeekFilter(w)} style={{
                  padding:'3px 9px', borderRadius:20, border:'none', cursor:'pointer', fontSize:10, fontWeight:600,
                  background: weekFilter===w ? 'rgba(99,102,241,.3)' : 'rgba(255,255,255,.04)',
                  color: weekFilter===w ? '#a5b4fc' : '#475569',
                }}>{new Date(w+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})}</button>
              ))}
            </div>
          </div>
        )}

        {/* Draft list */}
        {loading ? (
          <div style={{ padding:'20px', color:'#475569', fontSize:13 }}>Loading…</div>
        ) : Object.keys(weekGroups).length === 0 ? (
          <div style={{ padding:'20px', color:'#475569', fontSize:13 }}>
            No drafts yet. Click "✨ Create Content Pack" to generate this week's content.
          </div>
        ) : Object.entries(weekGroups).sort((a,b) => b[0].localeCompare(a[0])).map(([week, items]) => (
          <div key={week}>
            <div style={{ padding:'6px 20px', fontSize:9, fontWeight:800, color:'#334155',
              textTransform:'uppercase', letterSpacing:'.08em', background:'rgba(255,255,255,.015)' }}>
              Week of {new Date(week+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
            </div>
            {items.map((d) => {
              const meta = CONTENT_LABELS[d.content_type] || { label:d.content_type, icon:'📄', color:'#64748b' }
              const isSel = selected?.id === d.id
              return (
                <div key={d.id} onClick={() => { setSelected(d); setEditing(false); setEditBody(d.body) }}
                  style={{ padding:'10px 20px', cursor:'pointer',
                    borderLeft: isSel ? '2px solid #6366f1' : '2px solid transparent',
                    background: isSel ? 'rgba(99,102,241,.1)' : 'transparent',
                    borderBottom:'1px solid rgba(99,102,241,.06)' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:3 }}>
                    <span style={{ fontSize:13 }}>{meta.icon}</span>
                    <span style={{ fontSize:12, fontWeight:700, color:'#e2e8f0' }}>{meta.label}</span>
                    <span style={{ marginLeft:'auto', fontSize:9, fontWeight:700, padding:'2px 7px', borderRadius:20,
                      background:`${STATUS_COLORS[d.status]}18`, color:STATUS_COLORS[d.status] }}>
                      {d.status}
                    </span>
                  </div>
                  <div style={{ fontSize:10, color:'#475569', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {d.title}
                  </div>
                </div>
              )
            })}
          </div>
        ))}
      </div>

      {/* Right: detail panel */}
      <div style={{ flex:1, overflowY:'auto', padding:'28px 32px' }}>
        {!selected ? (
          <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'60vh', flexDirection:'column', gap:12 }}>
            <div style={{ fontSize:40 }}>✍️</div>
            <div style={{ fontSize:15, color:'#475569' }}>Select a draft to review</div>
            <div style={{ fontSize:12, color:'#334155' }}>or click "✨ Create Content Pack" to generate</div>
          </div>
        ) : (
          <div style={{ maxWidth:780 }}>

            {/* Header */}
            <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', marginBottom:20, gap:16 }}>
              <div>
                <div style={{ fontSize:11, fontWeight:700, color: CONTENT_LABELS[selected.content_type]?.color || '#64748b',
                  textTransform:'uppercase', letterSpacing:'.08em', marginBottom:4 }}>
                  {CONTENT_LABELS[selected.content_type]?.icon} {CONTENT_LABELS[selected.content_type]?.label}
                </div>
                <div style={{ fontSize:20, fontWeight:800, color:'#fff', marginBottom:4 }}>{selected.title}</div>
                <div style={{ fontSize:11, color:'#475569' }}>
                  Status: <span style={{ color:STATUS_COLORS[selected.status], fontWeight:700 }}>{selected.status}</span>
                  {selected.approved_by && ` · Approved by ${selected.approved_by}`}
                  {selected.published_at && ` · Published ${new Date(selected.published_at).toLocaleDateString()}`}
                </div>
              </div>

              {/* Actions */}
              <div style={{ display:'flex', gap:6, flexShrink:0, flexWrap:'wrap', justifyContent:'flex-end' }}>
                <button onClick={() => copyToClipboard(selected.body)} style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px' }}>Copy</button>
                {!editing && <button onClick={() => { setEditing(true); setEditBody(selected.body) }} style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px' }}>Edit</button>}
                {editing && <>
                  <button onClick={() => setEditing(false)} style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px' }}>Cancel</button>
                  <button onClick={saveEdit} disabled={saving} style={{ ...S.btn('primary'), fontSize:11, padding:'6px 12px' }}>{saving?'Saving…':'Save'}</button>
                </>}
                <button onClick={() => regenerateOne(selected)} disabled={regenId===selected.id}
                  style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px', color:'#6366f1', border:'1px solid rgba(99,102,241,.3)' }}>
                  {regenId===selected.id ? '⟳ Regenerating…' : '↺ Regenerate'}
                </button>
                {selected.status === 'draft' && (
                  <button onClick={() => updateStatus(selected.id,'approved')}
                    style={{ ...S.btn('primary'), fontSize:11, padding:'6px 12px', background:'rgba(16,185,129,.8)' }}>✓ Approve</button>
                )}
                {selected.status === 'approved' && (
                  <button onClick={() => updateStatus(selected.id,'published')}
                    style={{ ...S.btn('primary'), fontSize:11, padding:'6px 12px' }}>Mark Published</button>
                )}
                {selected.status !== 'archived' && (
                  <button onClick={() => updateStatus(selected.id,'archived')}
                    style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px', color:'#475569' }}>Archive</button>
                )}
                <button onClick={() => deleteDraft(selected.id)}
                  style={{ ...S.btn('ghost'), fontSize:11, padding:'6px 12px', color:'#ef4444', border:'1px solid rgba(239,68,68,.2)' }}>Delete</button>
              </div>
            </div>

            {/* Content score */}
            {scores[selected.id] && (
              <div style={{ ...CC.card, padding:'16px 20px', marginBottom:16 }}>
                <div style={{ fontSize:10, fontWeight:800, color:'#475569', textTransform:'uppercase', letterSpacing:'.08em', marginBottom:10 }}>
                  Content Score
                </div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:12 }}>
                  {Object.entries(scores[selected.id]).map(([label, n]) => (
                    <div key={label}>
                      <div style={{ fontSize:10, color:'#64748b', marginBottom:3 }}>{label}</div>
                      <StarRating n={n} />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Body */}
            <div style={{ ...CC.card, padding:'24px 28px', marginBottom:16 }}>
              {editing ? (
                <textarea value={editBody} onChange={e => setEditBody(e.target.value)}
                  style={{ width:'100%', minHeight:400, background:'transparent', border:'none', outline:'none',
                    color:'#e2e8f0', fontSize:14, lineHeight:1.7, resize:'vertical', fontFamily:'inherit' }} />
              ) : (
                <pre style={{ whiteSpace:'pre-wrap', wordBreak:'break-word', color:'#e2e8f0',
                  fontSize:14, lineHeight:1.7, fontFamily:'inherit', margin:0 }}>
                  {selected.body}
                </pre>
              )}
            </div>

            {/* Calendar + phase 2 */}
            <div style={{ display:'grid', gridTemplateColumns:'1fr auto', gap:12, alignItems:'start' }}>
              <div style={{ ...CC.card, padding:'14px 18px' }}>
                <div style={{ fontSize:10, fontWeight:800, color:'#475569', textTransform:'uppercase', letterSpacing:'.08em', marginBottom:10 }}>
                  Publishing Calendar
                </div>
                <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                  {['draft','approved','scheduled','published','archived'].map(s => (
                    <div key={s} style={{ padding:'5px 12px', borderRadius:20,
                      background:`${STATUS_COLORS[s]}12`, border:`1px solid ${STATUS_COLORS[s]}28` }}>
                      <span style={{ fontSize:11, fontWeight:700, color:STATUS_COLORS[s] }}>
                        {s.charAt(0).toUpperCase()+s.slice(1)} ({drafts.filter(d=>d.status===s).length})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ padding:'12px 16px', borderRadius:10, background:'rgba(99,102,241,.05)',
                border:'1px dashed rgba(99,102,241,.2)', fontSize:11, color:'#475569', maxWidth:220 }}>
                Phase 2: Scheduled publishing, queue management, analytics
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ── LinkedIn Publisher ─────────────────────────────────────────────────────
const LI_STATUS_COLORS = {
  draft:'#475569', approved:'#f59e0b', scheduled:'#6366f1',
  publishing:'#8b5cf6', published:'#10b981', failed:'#ef4444', canceled:'#334155'
}
const LI_CATEGORIES = [
  { value:'educational',    label:'Educational' },
  { value:'pain_point',     label:'Pain Point' },
  { value:'feature_demo',   label:'Feature Demo' },
  { value:'before_after',   label:'Before / After' },
  { value:'founder_story',  label:'Founder Story' },
  { value:'workflow_tip',   label:'Workflow Tip' },
  { value:'product_update', label:'Product Update' },
  { value:'demo_invite',    label:'Demo Invite' },
  { value:'comparison',     label:'Comparison' },
  { value:'case_study',     label:'Case Study' },
]

function LinkedInPublisher({ embeddedMode = false }) {
  // ── Product selector state ─────────────────────────────────────────────
  const STORAGE_KEY = 'romylabs_li_product'
  const [products, setProducts]         = React.useState([])
  const [selectedPid, setSelectedPid]   = React.useState(() =>
    localStorage.getItem(STORAGE_KEY) || 'taxres_crm')
  const [productSearch, setProductSearch] = React.useState('')
  const [selectorOpen, setSelectorOpen] = React.useState(false)

  // ── LinkedIn workspace state ───────────────────────────────────────────
  const [liTab, setLiTab]             = React.useState(() => sessionStorage.getItem('romylabs_li_active_tab') || 'queue')
  const [connection, setConnection]   = React.useState(null)
  const [posts, setPosts]             = React.useState([])
  const [loading, setLoading]         = React.useState(true)
  const [selected, setSelected]       = React.useState(null)
  const [filter, setFilter]           = React.useState('all')
  const [composing, setComposing]     = React.useState(() => sessionStorage.getItem('romylabs_li_composing') === '1')
  const [composeBody, setComposeBody] = React.useState(() => sessionStorage.getItem('romylabs_li_draft_body') || '')
  const [composeTitle, setComposeTitle] = React.useState(() => sessionStorage.getItem('romylabs_li_draft_title') || '')
  const [composeCategory, setComposeCategory] = React.useState(() => sessionStorage.getItem('romylabs_li_draft_category') || 'educational')
  const [scheduleDate, setScheduleDate] = React.useState(() => sessionStorage.getItem('romylabs_li_draft_schedule') || '')
  const [publishing, setPublishing]   = React.useState(null)
  const [saving, setSaving]           = React.useState(false)
  const [toast, setToast]             = React.useState(null)
  const [settings, setSettings]       = React.useState(null)
  const [savingSettings, setSavingSettings] = React.useState(false)
  const [reports, setReports]         = React.useState([])
  const [selectedReport, setSelectedReport] = React.useState(null)
  const [nextSlots, setNextSlots]     = React.useState([])

  const LINKEDIN_CLIENT_IDS = { taxres_crm: '788n5oz5zrmb1o', taxres_biz: '788n5oz5zrmb1o', arcvena: '78qm6ur34krhzr' }
  const TAXRES_LINKEDIN_REDIRECT_URI = 'https://taxrescrm.app/crm-admin/linkedin/callback'
  const ADMIN_LINKEDIN_CALLBACK = 'https://admin.romylabs.com/crm-admin/linkedin/callback'
  // Use the original LinkedIn-registered redirect for every product. The original
  // host forwards the code and state to the authenticated Admin Portal session.
  const linkedinRedirectFor = (pid) => pid === 'arcvena' ? ADMIN_LINKEDIN_CALLBACK : TAXRES_LINKEDIN_REDIRECT_URI

  // Preserve the workspace if authorization is cancelled or the browser navigates back.
  React.useEffect(() => { sessionStorage.setItem('romylabs_li_active_tab', liTab) }, [liTab])
  React.useEffect(() => { sessionStorage.setItem('romylabs_li_composing', composing ? '1' : '0') }, [composing])
  React.useEffect(() => {
    sessionStorage.setItem('romylabs_li_draft_body', composeBody)
    sessionStorage.setItem('romylabs_li_draft_title', composeTitle)
    sessionStorage.setItem('romylabs_li_draft_category', composeCategory)
    sessionStorage.setItem('romylabs_li_draft_schedule', scheduleDate)
  }, [composeBody, composeTitle, composeCategory, scheduleDate])
  React.useEffect(() => {
    const listener = async (event) => {
      if (event.origin !== window.location.origin || event.source === window || event.data?.type !== 'romylabs-linkedin-oauth-code') return
      const result = event.data
      const transaction = (() => { try { return JSON.parse(localStorage.getItem('linkedin_oauth_transaction') || 'null') } catch { return null } })()
      if (!transaction || Date.now() - Number(transaction.createdAt) > 10 * 60 * 1000 || transaction.state !== result.state) {
        showToast('LinkedIn authorization rejected: expired or invalid state. Reconnect.', false)
        return
      }
      const product = transaction.product
      const expectedRedirect = linkedinRedirectFor(product)
      if (transaction.redirect !== expectedRedirect || (result.oauth_redirect_uri && result.oauth_redirect_uri !== expectedRedirect)) {
        showToast('LinkedIn redirect mismatch; reconnect.', false)
        return
      }
      localStorage.removeItem('linkedin_oauth_transaction')
      if (result.error || !result.code) {
        showToast('LinkedIn authorization failed: ' + (result.error_description || result.error || 'Missing authorization code'), false)
        return
      }
      try {
        const {data, error} = await supabase.functions.invoke('linkedin-publish', {
          body:{action:'oauth_callback',code:result.code,redirect_uri:expectedRedirect,state:result.state,product_id:product}
        })
        if (error || !data?.ok) {
          showToast('LinkedIn connection failed: ' + (data?.error || error?.message || 'Token exchange failed'), false)
          return
        }
        showToast(data.publish_target_type === 'ORGANIZATION' ? 'Company page connected ✓' : 'Personal profile connected ✓')
        if (product !== selectedPid) selectProduct(product)
        else load()
      } catch (e) {
        showToast('LinkedIn connection failed: ' + (e?.message || 'Unexpected error'), false)
      }
    }
    window.addEventListener('message', listener)
    // LinkedIn can isolate a popup using Cross-Origin-Opener-Policy. Keep
    // an authenticated same-origin channel as the popup callback fallback.
    const channel = typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('romylabs-linkedin-oauth') : null
    if (channel) channel.onmessage = (event) => listener({
      origin:window.location.origin, source:null, data:event.data,
    })
    return () => {
      window.removeEventListener('message', listener)
      channel?.close()
    }
  }, [selectedPid])

  // Derived: the selected product object
  const selectedProduct = products.find(p => p.product_id === selectedPid) || null

  function showToast(msg, ok=true) {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 3500)
  }

  // Persist selected product
  function selectProduct(pid) {
    setSelectedPid(pid)
    localStorage.setItem(STORAGE_KEY, pid)
    setSelectorOpen(false)
    setProductSearch('')
    // Reset workspace
    setConnection(null); setPosts([]); setSettings(null)
    setSelected(null); setComposing(false); setLiTab('queue')
  }

  // Load active products from registry
  React.useEffect(() => {
    supabase.from('romylabs_products').select('product_id,name,active,lifecycle,public')
      .order('name').then(({ data }) => {
        const registryActive = (data || []).filter(p => p.active && p.product_id !== 'phl' && !/^PHL(?:\s|$)/i.test(p.name || '') && String(p.lifecycle || '').toLowerCase() !== 'internal')
        // RomyLabs is the corporate parent, not a romylabs_products row. Keep it
        // as a first-class LinkedIn workspace without polluting the product registry.
        const corporate = { product_id:'romylabs', name:'RomyLabs Corporate', active:true, lifecycle:'corporate', public:true }
        // Separate destinations: the legacy taxres_crm token belongs to a PERSON,
        // never label it as the business page.
        const personal = { product_id:'taxres_crm', name:'My Personal LinkedIn (TaxRes legacy)', active:true, lifecycle:'personal', public:false }
        const business = { product_id:'taxres_biz', name:'TaxRes Biz', active:true, lifecycle:'business', public:true }
        const active = [corporate, personal, business, ...registryActive.filter(p => !['romylabs','taxres_crm','taxres_biz'].includes(p.product_id))]
        setProducts(active)
        // Validate stored pid against active products
        if (active.length && !active.find(p => p.product_id === selectedPid)) {
          selectProduct(active[0].product_id)
        }
      })
  }, [])

  // Handle OAuth callback.
  // LinkedIn's trusted redirect remains on taxrescrm.app (the original OAuth host).
  // When LinkedIn returns there, bridge the code/state back to admin.romylabs.com
  // where the authenticated RomyLabs session and product selection live.
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const linkedInError = params.get('error')
    // The OAuth provider may return errors on the original trusted TaxRes host.
    // Relay to the Admin Portal before removing the query parameters.
    if (linkedInError && window.location.hostname.toLowerCase() === 'taxrescrm.app') {
      const bridge = new URL(ADMIN_LINKEDIN_CALLBACK)
      bridge.searchParams.set('error', linkedInError)
      bridge.searchParams.set('error_description', params.get('error_description') || linkedInError)
      window.location.replace(bridge.toString())
      return
    }
    if (linkedInError) {
      const reason = params.get('error_description') || linkedInError
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type:'romylabs-linkedin-oauth-complete', ok:false, error:reason }, window.location.origin)
        window.close()
      }
      showToast('LinkedIn authorization failed: ' + reason, false)
      window.history.replaceState({}, '', window.location.pathname)
      return
    }
    if (!code) return

    const returnedState = params.get('state') || ''

    if (window.location.hostname.toLowerCase() === 'taxrescrm.app') {
      const bridge = new URL(ADMIN_LINKEDIN_CALLBACK)
      bridge.searchParams.set('code', code)
      bridge.searchParams.set('state', returnedState)
      bridge.searchParams.set('oauth_redirect_uri', TAXRES_LINKEDIN_REDIRECT_URI)
      window.location.replace(bridge.toString())
      return
    }

    const transaction = (() => { try { return JSON.parse(localStorage.getItem('linkedin_oauth_transaction') || 'null') } catch { return null } })()
    const expectedState = transaction && Date.now() - transaction.createdAt < 10 * 60 * 1000 ? transaction.state : ''
    const oauthProduct = transaction?.product || selectedPid
    const storedRedirectUri = transaction?.redirect || ''
    const oauthRedirectUri = params.get('oauth_redirect_uri') || storedRedirectUri || linkedinRedirectFor(oauthProduct)
    localStorage.removeItem('linkedin_oauth_transaction')
    sessionStorage.removeItem('linkedin_oauth_state')
    sessionStorage.removeItem('linkedin_oauth_product')
    sessionStorage.removeItem('linkedin_oauth_redirect_uri')
    window.history.replaceState({}, '', window.location.pathname)

    if (!expectedState || returnedState !== expectedState) {
      showToast('LinkedIn connection rejected — invalid OAuth state', false)
      return
    }
    if (oauthRedirectUri !== linkedinRedirectFor(oauthProduct)) {
      showToast('LinkedIn connection rejected — invalid OAuth redirect', false)
      return
    }

    const attempt = async () => {
      let session = null
      for (let i = 0; i < 5; i++) {
        const { data } = await supabase.auth.getSession()
        if (data?.session) { session = data.session; break }
        await new Promise(r => setTimeout(r, 500))
      }
      if (!session) { showToast('Session expired — please log in again', false); return }

      const { data, error } = await supabase.functions.invoke('linkedin-publish', {
        body: {
          action: 'oauth_callback',
          code,
          redirect_uri: oauthRedirectUri,
          state: returnedState,
          product_id: oauthProduct,
        }
      })

      if (data?.ok) {
        if (oauthProduct !== selectedPid) selectProduct(oauthProduct)
        showToast(data.publish_target_type === 'ORGANIZATION' ? `${oauthProduct} company page verified ✓` : `Personal profile connected as ${data.name} ✓`)
        load()
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type:'romylabs-linkedin-oauth-complete', ok:true, product_id:oauthProduct }, window.location.origin)
          window.close()
        }
      } else {
        const reason = data?.error || error?.message || 'LinkedIn authorization could not be completed'
        showToast('LinkedIn connection failed: ' + reason, false)
        console.error('[linkedin-oauth]', error || data)
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage({ type:'romylabs-linkedin-oauth-complete', ok:false, error:reason, product_id:oauthProduct }, window.location.origin)
          window.close()
        }
      }
    }
    attempt()
  }, [selectedPid])

  async function load() {
    setLoading(true)
    try {
      const [{ data: connData }, { data: postsData }] = await Promise.all([
        supabase.functions.invoke('linkedin-publish', {
          body: { action: 'status', product_id: selectedPid }
        }),
        supabase.functions.invoke('linkedin-publish', {
          body: { action: 'list_posts', limit: 200, product_id: selectedPid }
        }),
      ])
      setConnection(connData?.ok ? connData : false)
      setPosts(postsData?.posts || [])
    } catch (_) { setConnection(false); setPosts([]) }
    setLoading(false)
  }

  async function loadSettings() {
    const { data } = await supabase.functions.invoke('linkedin-scheduler', {
      body: { action: 'get_settings', product_id: selectedPid }
    })
    setSettings(data?.settings || { autopilot: false, timezone: 'America/New_York' })
    const { data: sd } = await supabase.functions.invoke('linkedin-scheduler', {
      body: { action: 'next_slots', product_id: selectedPid }
    })
    setNextSlots(sd?.slots || [])
  }

  async function loadReports() {
    const { data } = await supabase.functions.invoke('linkedin-scheduler', {
      body: { action: 'list_reports', product_id: selectedPid }
    })
    setReports(data?.reports || [])
  }

  // Reload when product or tab changes
  React.useEffect(() => { if (selectedPid) load() }, [selectedPid])

  React.useEffect(() => {
    if (!selectedPid) return
    if (liTab === 'settings' || liTab === 'calendar') { loadSettings(); loadReports() }
    if (liTab === 'reports') loadReports()
  }, [liTab, selectedPid])

  function connectLinkedIn() {
    const state = crypto.randomUUID() + crypto.randomUUID()
    localStorage.setItem('linkedin_oauth_transaction', JSON.stringify({state, product:selectedPid, redirect:linkedinRedirectFor(selectedPid), createdAt:Date.now()}))
    sessionStorage.setItem('linkedin_oauth_state', state)
    sessionStorage.setItem('linkedin_oauth_product', selectedPid)
    const redirectUri = linkedinRedirectFor(selectedPid)
    sessionStorage.setItem('linkedin_oauth_redirect_uri', redirectUri)
    // arcvena must post as its LinkedIn company page — org scope required.
    // taxres_crm publishes from the personal profile of the authorizing user;
    // the company-page destination is a separate future product ID once the
    // LinkedIn app has w_organization_social approved for that brand.
    // rw_organization_admin is not a valid LinkedIn v2 scope; use r_organization_admin.
    const scope = selectedPid === 'taxres_biz' || selectedPid === 'arcvena'
      ? 'openid profile w_organization_social r_organization_admin'
      : 'openid profile w_member_social'
    if (!LINKEDIN_CLIENT_IDS[selectedPid]) {
      showToast('This CRM does not have a configured LinkedIn application yet.', false)
      return
    }
    const params = new URLSearchParams({
      response_type: 'code', client_id: LINKEDIN_CLIENT_IDS[selectedPid],
      redirect_uri: redirectUri, scope, state,
    })
    const authorizationUrl = `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`
    // OAuth stays in a separate window so Back never destroys the user's CRM workspace.
    const popup = window.open(authorizationUrl, 'romylabs-linkedin-auth', 'popup=yes,width=680,height=760')
    if (!popup) window.location.assign(authorizationUrl)
  }

  async function disconnect() {
    await supabase.functions.invoke('linkedin-publish', {
      body: { action: 'disconnect', product_id: selectedPid }
    })
    setConnection(false)
    showToast('LinkedIn disconnected')
  }

  async function savePost(status='draft') {
    if (!composeBody.trim()) { showToast('Post body is required', false); return }
    setSaving(true)
    const { data, error } = await supabase.functions.invoke('linkedin-publish', {
      body: {
        action: 'save_draft', body: composeBody, status,
        title: composeTitle || composeBody.slice(0, 60),
        category: composeCategory,
        scheduled_at: status==='scheduled' && scheduleDate ? new Date(scheduleDate).toISOString() : null,
        product_id: selectedPid,
      }
    })
    if (data?.ok && data?.post) {
      setPosts(prev => [data.post, ...prev])
      setSelected(data.post); setComposing(false)
      setComposeBody(''); setComposeTitle(''); setScheduleDate('')
      showToast(status==='scheduled' ? 'Scheduled ✓' : status==='approved' ? 'Approved ✓' : 'Saved as draft ✓')
    } else {
      showToast('Failed to save — try again', false)
      console.error(error || data)
    }
    setSaving(false)
  }

  async function approvePost(post) {
    const { data } = await supabase.functions.invoke('linkedin-publish', {
      body: { action: 'save_draft', id: post.id, body: post.body, status: 'approved',
        title: post.title, category: post.category, product_id: selectedPid }
    })
    if (data?.ok) {
      setPosts(prev => prev.map(p => p.id===post.id ? {...p, status:'approved'} : p))
      if (selected?.id===post.id) setSelected(s => ({...s, status:'approved'}))
      showToast('Approved — will publish on next scheduled slot ✓')
    }
  }

  async function publishNow(post) {
    if (!connection?.connected) { showToast('Connect LinkedIn first', false); return }
    setPublishing(post.id)
    const { data, error } = await supabase.functions.invoke('linkedin-publish', {
      body: { action: 'publish', post_id: post.id, product_id: selectedPid }
    })
    if (data?.ok) {
      setPosts(prev => prev.map(p => p.id===post.id ? {...p, status:'published', linkedin_url:data.url, published_at:new Date().toISOString()} : p))
      if (selected?.id===post.id) setSelected(s => ({...s, status:'published', linkedin_url:data.url}))
      showToast('Published to LinkedIn ✓')
    } else {
      setPosts(prev => prev.map(p => p.id===post.id ? {...p, status:'failed'} : p))
      showToast('Publish failed — check LinkedIn connection', false)
    }
    setPublishing(null)
  }

  async function deletePost(id) {
    await supabase.functions.invoke('linkedin-publish', {
      body: { action: 'delete_post', post_id: id, product_id: selectedPid }
    })
    setPosts(prev => prev.filter(p => p.id!==id))
    if (selected?.id===id) setSelected(null)
    showToast('Deleted')
  }

  async function saveSettings() {
    if (!settings) return
    setSavingSettings(true)
    try {
      const { data, error } = await supabase.functions.invoke('linkedin-scheduler', {
        body: { action: 'save_settings', product_id: selectedPid, settings }
      })
      if (error || data?.ok === false) throw error || new Error(data?.error || 'Scheduler rejected settings')
      showToast('LinkedIn settings saved')
      await loadSettings()
    } catch (error) {
      showToast('LinkedIn settings were not saved: ' + (error?.message || 'unknown error'), false)
    } finally {
      setSavingSettings(false)
    }
  }

  async function generateReport() {
    showToast('Generating report…')
    const { data } = await supabase.functions.invoke('linkedin-scheduler', {
      body: { action: 'generate_report', product_id: selectedPid }
    })
    if (data?.ok) { loadReports(); showToast('Report generated ✓') }
    else showToast('Report generation failed', false)
  }

  const filtered = filter==='all' ? posts : posts.filter(p => p.status===filter)
  const CC2 = { card: { background:'rgba(255,255,255,.04)', border:'1px solid rgba(99,102,241,.18)', borderRadius:8 } }
  const charCount = composeBody.length
  const charOk = charCount <= 3000

  const LI_TABS = [
    { key:'queue',     label:'Content Queue' },
    { key:'published', label:'Published' },
    { key:'calendar',  label:'Calendar' },
    { key:'reports',   label:'Reports' },
    { key:'settings',  label:'Settings' },
  ]

  // Status badges for selected product
  // Only arcvena requires a company-page connection; taxres_crm publishes from
  // the authorizing user's personal profile until its company page is ready.
  const companyPageRequired = selectedPid === 'arcvena' || selectedPid === 'taxres_biz'
  const companyPageReady = !companyPageRequired || (connection?.connected === true && connection?.publish_target_type === 'ORGANIZATION' && !!connection?.linkedin_organization_id && String(connection?.scopes || '').split(/[ ,]+/).includes('w_organization_social'))
  const autopilotOn = settings?.autopilot === true && connection?.connected === true && companyPageReady
  const liConnected = connection?.connected === true && connection?.expired !== true && (!connection?.expires_at || new Date(connection.expires_at).getTime() > Date.now())
  // Integration status: always 'pending' by default — live connections override in the integration layer
  const seoStatus = 'pending'
  const mktStatus = 'pending'

  // Filtered product list for selector
  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    p.product_id.toLowerCase().includes(productSearch.toLowerCase())
  )

  return (
    <div style={{ display:'flex', flexDirection:'column', height: embeddedMode ? 'calc(100vh - 120px)' : '100vh', overflow:'hidden', background:'#0f172a' }}>

      {toast && (
        <div style={{ position:'fixed', top:20, right:20, zIndex:9999, padding:'10px 18px', borderRadius:8,
          background: toast.ok ? 'rgba(16,185,129,.9)' : 'rgba(239,68,68,.9)',
          color:'#fff', fontSize:13, fontWeight:600, boxShadow:'0 4px 20px rgba(0,0,0,.4)' }}>
          {toast.msg}
        </div>
      )}

      {/* ── Product selector bar ─────────────────────────────────────────── */}
      <div style={{ background:'rgba(99,102,241,.07)', borderBottom:'1px solid rgba(99,102,241,.15)',
        padding:'10px 20px', display:'flex', alignItems:'center', gap:12, flexShrink:0 }}>

        {/* Dropdown */}
        <div style={{ position:'relative' }}>
          <button onClick={() => setSelectorOpen(o => !o)} style={{
            display:'flex', alignItems:'center', gap:8,
            background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.3)',
            borderRadius:8, padding:'6px 12px', cursor:'pointer', color:'#e2e8f0', fontSize:13,
            fontWeight:600, minWidth:180,
          }}>
            <span style={{ fontSize:15 }}>📦</span>
            <span style={{ flex:1, textAlign:'left' }}>
              {selectedProduct?.name || selectedPid}
            </span>
            <span style={{ color:'#6366f1', fontSize:10 }}>▼</span>
          </button>

          {selectorOpen && (
            <div style={{
              position:'absolute', top:'calc(100% + 4px)', left:0, zIndex:200,
              background:'#1e293b', border:'1px solid rgba(99,102,241,.3)',
              borderRadius:10, padding:8, minWidth:220, boxShadow:'0 8px 32px rgba(0,0,0,.5)',
            }}>
              <input
                autoFocus
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
                placeholder="Search products…"
                style={{
                  width:'100%', boxSizing:'border-box',
                  background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.2)',
                  borderRadius:6, padding:'6px 10px', color:'#e2e8f0', fontSize:12, marginBottom:6,
                  outline:'none',
                }}
              />
              {filteredProducts.length === 0 && (
                <div style={{ fontSize:11, color:'#475569', padding:'4px 8px' }}>No products found</div>
              )}
              {filteredProducts.map(p => (
                <button key={p.product_id} onClick={() => selectProduct(p.product_id)} style={{
                  display:'flex', alignItems:'center', gap:8, width:'100%', textAlign:'left',
                  padding:'7px 10px', borderRadius:6, cursor:'pointer', fontSize:12,
                  background: p.product_id === selectedPid ? 'rgba(99,102,241,.2)' : 'transparent',
                  color: p.product_id === selectedPid ? '#a5b4fc' : '#cbd5e1',
                  border:'none', fontWeight: p.product_id === selectedPid ? 700 : 400,
                }}>
                  {p.name}
                  {p.product_id === selectedPid && <span style={{ marginLeft:'auto', fontSize:10, color:'#6366f1' }}>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Status badges */}
        <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
          {settings !== null && (
            <span style={{
              fontSize:10, fontWeight:700, padding:'3px 9px', borderRadius:20,
              background: autopilotOn ? 'rgba(16,185,129,.15)' : 'rgba(100,116,139,.15)',
              color: autopilotOn ? '#10b981' : '#64748b',
              border: `1px solid ${autopilotOn ? 'rgba(16,185,129,.3)' : 'rgba(100,116,139,.3)'}`,
            }}>Autopilot {autopilotOn ? 'On' : 'Off'}</span>
          )}
          {connection !== null && (
            <span style={{
              fontSize:10, fontWeight:700, padding:'3px 9px', borderRadius:20,
              background: liConnected && companyPageReady ? 'rgba(99,102,241,.15)' : 'rgba(239,68,68,.1)',
              color: liConnected && companyPageReady ? '#a5b4fc' : '#ef4444',
              border: `1px solid ${liConnected && companyPageReady ? 'rgba(99,102,241,.3)' : 'rgba(239,68,68,.2)'}`,
            }}>
              LinkedIn {liConnected ? (companyPageRequired ? (companyPageReady ? 'Company Page Connected' : 'Wrong Publish Target') : 'Profile Connected') : connection?.reconnect_required ? 'Reconnect Required' : 'Not Connected'}
            </span>
          )}
          {seoStatus && seoStatus !== 'unknown' && (
            <span style={{
              fontSize:10, fontWeight:700, padding:'3px 9px', borderRadius:20,
              background: seoStatus==='connected' ? 'rgba(16,185,129,.1)' : 'rgba(245,158,11,.1)',
              color: seoStatus==='connected' ? '#10b981' : '#f59e0b',
              border: `1px solid ${seoStatus==='connected' ? 'rgba(16,185,129,.25)' : 'rgba(245,158,11,.25)'}`,
            }}>SEO {seoStatus==='connected' ? 'Connected' : 'Pending'}</span>
          )}
          {mktStatus && mktStatus !== 'unknown' && (
            <span style={{
              fontSize:10, fontWeight:700, padding:'3px 9px', borderRadius:20,
              background: mktStatus==='connected' ? 'rgba(99,102,241,.12)' : 'rgba(245,158,11,.1)',
              color: mktStatus==='connected' ? '#a5b4fc' : '#f59e0b',
              border: `1px solid ${mktStatus==='connected' ? 'rgba(99,102,241,.3)' : 'rgba(245,158,11,.25)'}`,
            }}>Mktg {mktStatus==='connected' ? 'Connected' : 'Pending'}</span>
          )}
        </div>

        {/* Click-outside close */}
        {selectorOpen && (
          <div style={{ position:'fixed', inset:0, zIndex:199 }}
            onClick={() => { setSelectorOpen(false); setProductSearch('') }} />
        )}
      </div>

      {/* ── LinkedIn workspace ───────────────────────────────────────────── */}
      <div style={{ display:'flex', flex:1, overflow:'hidden' }}>

        {/* Left panel */}
        <div style={{ width:280, borderRight:'1px solid rgba(99,102,241,.15)', overflowY:'auto', padding:'20px 0' }}>

          {/* Header + connection */}
          <div style={{ padding:'0 18px 14px' }}>
            <div style={{ fontSize:15, fontWeight:900, color:'#fff', marginBottom:2 }}>
              💼 LinkedIn
            </div>
            <div style={{ fontSize:11, color:'#475569', marginBottom:10 }}>
              {selectedProduct?.name || selectedPid}
            </div>

            {loading ? <div style={{ fontSize:12, color:'#475569' }}>Checking…</div>
            : connection?.connected ? (
              <div style={{ ...CC2.card, padding:'10px 14px', marginBottom:10 }}>
                <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                  <span style={{ width:7, height:7, borderRadius:'50%', background:liConnected && companyPageReady ? '#10b981' : '#ef4444', display:'inline-block' }} />
                  <span style={{ fontSize:11, fontWeight:700, color:liConnected && companyPageReady ? '#10b981' : '#fca5a5' }}>{companyPageRequired && liConnected && companyPageReady ? `${selectedProduct?.name || selectedPid} company page` : connection.display_name} {(!liConnected || (companyPageRequired && !companyPageReady)) ? '— reconnect required' : ''}</span>
                </div>
                <div style={{ fontSize:10, color:'#475569', marginBottom:4 }}>
                  {companyPageRequired && companyPageReady && liConnected ? `Verified organization ID: ${connection.linkedin_organization_id} · ` : ''}{!companyPageRequired && liConnected ? 'Personal profile · ' : ''}Publishing token expires {new Date(connection.expires_at).toLocaleDateString()}
                </div>
                <div style={{ fontSize:9, color:'#64748b', marginBottom:8, lineHeight:1.4 }}>
                  Scope: {connection.scopes || 'publishing only'} · LinkedIn direct messages are not included in this connection.
                </div>
                <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                  {companyPageRequired && (!liConnected || !companyPageReady) && (
                    <button onClick={connectLinkedIn} style={{ ...S.btn('primary'), fontSize:10, padding:'4px 10px' }}>
                      Reconnect Company Page
                    </button>
                  )}
                  <button onClick={disconnect} style={{ ...S.btn('ghost'), fontSize:10, padding:'4px 10px', color:'#ef4444', borderColor:'rgba(239,68,68,.3)' }}>
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ ...CC2.card, padding:'12px', marginBottom:10 }}>
                <div style={{ fontSize:11, color:'#94a3b8', marginBottom:8 }}>
                  Connect LinkedIn to publish posts
                </div>
                <button onClick={connectLinkedIn} style={{ ...S.btn('primary'), fontSize:11, padding:'7px 14px', width:'100%' }}>
                  Connect LinkedIn
                </button>
              </div>
            )}

            <button onClick={() => { setComposing(true); setSelected(null); setLiTab('queue') }}
              style={{ ...S.btn('primary'), width:'100%', padding:'8px 0', fontSize:12 }}>
              + New Post
            </button>
            <a href="https://www.linkedin.com/messaging/" target="_blank" rel="noopener noreferrer"
              style={{...S.btn('ghost'),display:'block',textAlign:'center',textDecoration:'none',width:'100%',boxSizing:'border-box',marginTop:7,padding:'7px 0',fontSize:11}}>
              Open LinkedIn Inbox ↗
            </a>
            <div style={{fontSize:9,color:'#f59e0b',lineHeight:1.45,marginTop:7}}>
              Inbox monitoring is not active in RomyLabs. The current LinkedIn API grant is for publishing, so DMs must still be checked in LinkedIn.
            </div>
          </div>

          {/* Sub-tabs */}
          <div style={{ padding:'0 18px 10px', display:'flex', gap:4, flexWrap:'wrap' }}>
            {LI_TABS.map(t => (
              <button key={t.key} onClick={() => { setLiTab(t.key); setComposing(false) }} style={{
                padding:'4px 10px', borderRadius:20, border:'none', cursor:'pointer', fontSize:10, fontWeight:700,
                background: liTab===t.key ? 'rgba(99,102,241,.4)' : 'rgba(255,255,255,.05)',
                color: liTab===t.key ? '#a5b4fc' : '#64748b',
              }}>{t.label}</button>
            ))}
          </div>

          {/* Filter (queue/published tabs) */}
          {(liTab==='queue' || liTab==='published') && (
            <div style={{ padding:'0 18px 10px' }}>
              {['all','draft','approved','scheduled','published','failed'].map(f => (
                <button key={f} onClick={() => setFilter(f)} style={{
                  display:'block', width:'100%', textAlign:'left', padding:'5px 8px',
                  borderRadius:6, border:'none', cursor:'pointer', fontSize:11,
                  background: filter===f ? 'rgba(99,102,241,.15)' : 'transparent',
                  color: filter===f ? '#a5b4fc' : '#64748b', fontWeight: filter===f ? 700 : 400,
                  marginBottom:1, textTransform:'capitalize',
                }}>{f}</button>
              ))}
            </div>
          )}

          {/* Post list */}
          {(liTab==='queue' || liTab==='published') && (
            <div style={{ padding:'0 10px' }}>
              {loading ? <div style={{ padding:10, fontSize:11, color:'#475569' }}>Loading…</div>
              : filtered.length === 0 ? <div style={{ padding:10, fontSize:11, color:'#475569' }}>No posts</div>
              : filtered.map(post => (
                <button key={post.id} onClick={() => { setSelected(post); setComposing(false) }}
                  style={{
                    display:'block', width:'100%', textAlign:'left', padding:'8px 10px',
                    borderRadius:6, border:'none', cursor:'pointer', marginBottom:2,
                    background: selected?.id===post.id ? 'rgba(99,102,241,.2)' : 'rgba(255,255,255,.03)',
                  }}>
                  <div style={{ fontSize:11, fontWeight:600, color:'#cbd5e1', marginBottom:2,
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                    {post.title || post.body?.slice(0, 50) || '(untitled)'}
                  </div>
                  <div style={{ display:'flex', gap:4, alignItems:'center' }}>
                    <span style={{
                      fontSize:9, fontWeight:700, padding:'1px 5px', borderRadius:10,
                      background: post.status==='published' ? 'rgba(16,185,129,.15)'
                        : post.status==='approved' ? 'rgba(99,102,241,.15)'
                        : post.status==='scheduled' ? 'rgba(245,158,11,.15)'
                        : post.status==='failed' ? 'rgba(239,68,68,.15)'
                        : 'rgba(100,116,139,.15)',
                      color: post.status==='published' ? '#10b981'
                        : post.status==='approved' ? '#a5b4fc'
                        : post.status==='scheduled' ? '#f59e0b'
                        : post.status==='failed' ? '#ef4444' : '#64748b',
                    }}>{post.status}</span>
                    {post.scheduled_at && (
                      <span style={{ fontSize:9, color:'#475569' }}>
                        {new Date(post.scheduled_at).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Main content area */}
        <div style={{ flex:1, overflowY:'auto', padding:24 }}>

          {/* Calendar tab */}
          {liTab === 'calendar' && (
            <div>
              <div style={{ fontSize:16, fontWeight:800, color:'#fff', marginBottom:16 }}>📅 Calendar</div>
              {settings ? (
                <div style={{ ...CC2.card, padding:20, marginBottom:16, maxWidth:500 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:'#a5b4fc', marginBottom:8 }}>
                    Schedule — {selectedProduct?.name}
                  </div>
                  <div style={{ fontSize:12, color:'#94a3b8', marginBottom:4 }}>
                    Autopilot: <strong style={{ color: settings.autopilot ? '#10b981' : '#64748b' }}>
                      {settings.autopilot ? 'On' : 'Off'}
                    </strong>
                  </div>
                  <div style={{ fontSize:12, color:'#94a3b8', marginBottom:12 }}>
                    Timezone: {settings.timezone || 'America/New_York'}
                  </div>
                  {nextSlots.length > 0 && (
                    <>
                      <div style={{ fontSize:11, fontWeight:700, color:'#64748b', marginBottom:6 }}>NEXT SLOTS</div>
                      {nextSlots.slice(0,5).map((s,i) => (
                        <div key={i} style={{ fontSize:11, color:'#94a3b8', marginBottom:3 }}>
                          {new Date(s).toLocaleString()}
                        </div>
                      ))}
                    </>
                  )}
                </div>
              ) : (
                <div style={{ fontSize:12, color:'#475569' }}>Loading schedule…</div>
              )}
            </div>
          )}

          {/* Reports tab */}
          {liTab === 'reports' && (
            <div>
              <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:16 }}>
                <div style={{ fontSize:16, fontWeight:800, color:'#fff' }}>📊 Reports</div>
                <button onClick={generateReport} style={{ ...S.btn('secondary'), fontSize:11, padding:'5px 12px' }}>
                  Generate Report
                </button>
              </div>
              {reports.length === 0 ? (
                <div style={{ fontSize:12, color:'#475569' }}>No reports yet for {selectedProduct?.name}.</div>
              ) : reports.map(r => (
                <div key={r.id} style={{ ...CC2.card, padding:14, marginBottom:8, cursor:'pointer',
                  background: selectedReport?.id===r.id ? 'rgba(99,102,241,.08)' : undefined }}
                  onClick={() => setSelectedReport(selectedReport?.id===r.id ? null : r)}>
                  <div style={{ fontSize:12, fontWeight:700, color:'#a5b4fc', marginBottom:4 }}>
                    Week of {new Date(r.week_start).toLocaleDateString()}
                  </div>
                  <div style={{ fontSize:11, color:'#64748b' }}>
                    Published: {r.published_count || 0} · Impressions: {r.total_impressions || 0}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Settings tab */}
          {liTab === 'settings' && (
            <div style={{ maxWidth:480 }}>
              <div style={{ fontSize:16, fontWeight:800, color:'#fff', marginBottom:16 }}>⚙️ Settings</div>
              {settings ? (
                <div style={{ ...CC2.card, padding:20 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:'#a5b4fc', marginBottom:16 }}>
                    {selectedProduct?.name} — Autopilot Settings
                  </div>
                  <div style={{ marginBottom:12 }}>
                    <label style={{ fontSize:12, color:'#94a3b8', display:'flex', alignItems:'center', gap:8, cursor:'pointer' }}>
                      <input type="checkbox" checked={settings.autopilot && companyPageReady}
                        disabled={!companyPageReady}
                        onChange={e => setSettings(s => ({...s, autopilot: e.target.checked}))} />
                      <span>{companyPageReady ? 'Autopilot enabled' : 'Connect the product company page before enabling autopilot'}</span>
                    </label>
                  </div>
                  <div style={{ marginBottom:12 }}>
                    <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>TIMEZONE</div>
                    <select value={settings.timezone||'America/New_York'}
                      onChange={e => setSettings(s => ({...s, timezone:e.target.value}))}
                      style={{ background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.2)',
                        color:'#e2e8f0', borderRadius:6, padding:'5px 10px', fontSize:12, width:'100%' }}>
                      {['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','UTC'].map(tz => (
                        <option key={tz} value={tz}>{tz}</option>
                      ))}
                    </select>
                  </div>
                  <button onClick={saveSettings} disabled={savingSettings}
                    style={{ ...S.btn('primary'), fontSize:12, padding:'8px 20px' }}>
                    {savingSettings ? 'Saving…' : 'Save Settings'}
                  </button>
                </div>
              ) : (
                <div style={{ fontSize:12, color:'#475569' }}>Loading settings…</div>
              )}
            </div>
          )}

          {/* Queue / Published — compose or detail */}
          {(liTab==='queue' || liTab==='published') && (
            <>
              {composing ? (
                <div style={{ maxWidth:640 }}>
                  <div style={{ fontSize:15, fontWeight:800, color:'#fff', marginBottom:16 }}>✍️ New Post — {selectedProduct?.name}</div>
                  <div style={{ marginBottom:10 }}>
                    <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>TITLE (OPTIONAL)</div>
                    <input value={composeTitle} onChange={e => setComposeTitle(e.target.value)}
                      placeholder="Post title…"
                      style={{ width:'100%', boxSizing:'border-box', background:'rgba(255,255,255,.05)',
                        border:'1px solid rgba(99,102,241,.2)', borderRadius:6,
                        padding:'8px 12px', color:'#e2e8f0', fontSize:12 }} />
                  </div>
                  <div style={{ marginBottom:10 }}>
                    <div style={{ display:'flex', justifyContent:'space-between', marginBottom:4 }}>
                      <span style={{ fontSize:11, color:'#64748b' }}>POST BODY</span>
                      <span style={{ fontSize:10, color: charOk ? '#475569' : '#ef4444' }}>
                        {charCount}/3000
                      </span>
                    </div>
                    <textarea value={composeBody} onChange={e => setComposeBody(e.target.value)}
                      rows={10} placeholder="Write your LinkedIn post…"
                      style={{ width:'100%', boxSizing:'border-box', background:'rgba(255,255,255,.05)',
                        border:`1px solid ${charOk ? 'rgba(99,102,241,.2)' : 'rgba(239,68,68,.4)'}`,
                        borderRadius:6, padding:'10px 12px', color:'#e2e8f0', fontSize:13,
                        resize:'vertical', fontFamily:'inherit' }} />
                  </div>
                  <div style={{ display:'flex', gap:8, marginBottom:10 }}>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>CATEGORY</div>
                      <select value={composeCategory} onChange={e => setComposeCategory(e.target.value)}
                        style={{ width:'100%', background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.2)',
                          color:'#e2e8f0', borderRadius:6, padding:'5px 10px', fontSize:12 }}>
                        {['educational','product','founder_story','practitioner','general'].map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div style={{ flex:1 }}>
                      <div style={{ fontSize:11, color:'#64748b', marginBottom:4 }}>SCHEDULE DATE (OPTIONAL)</div>
                      <input type="datetime-local" value={scheduleDate}
                        onChange={e => setScheduleDate(e.target.value)}
                        style={{ width:'100%', background:'rgba(255,255,255,.06)', border:'1px solid rgba(99,102,241,.2)',
                          color:'#e2e8f0', borderRadius:6, padding:'5px 10px', fontSize:12, boxSizing:'border-box' }} />
                    </div>
                  </div>
                  <div style={{ display:'flex', gap:8 }}>
                    <button onClick={() => savePost('draft')} disabled={saving||!charOk}
                      style={{ ...S.btn('ghost'), fontSize:12, padding:'8px 16px' }}>Save Draft</button>
                    <button onClick={() => savePost('approved')} disabled={saving||!charOk}
                      style={{ ...S.btn('secondary'), fontSize:12, padding:'8px 16px' }}>Approve</button>
                    {scheduleDate && (
                      <button onClick={() => savePost('scheduled')} disabled={saving||!charOk}
                        style={{ ...S.btn('primary'), fontSize:12, padding:'8px 16px' }}>Schedule</button>
                    )}
                    <button onClick={() => { setComposing(false); setComposeBody(''); setComposeTitle('') }}
                      style={{ ...S.btn('ghost'), fontSize:12, padding:'8px 16px', marginLeft:'auto' }}>Cancel</button>
                  </div>
                </div>
              ) : selected ? (
                <div style={{ maxWidth:640 }}>
                  <div style={{ display:'flex', gap:8, marginBottom:16, alignItems:'center' }}>
                    <button onClick={() => setSelected(null)} style={{ ...S.btn('ghost'), fontSize:11, padding:'4px 10px' }}>← Back</button>
                    <span style={{ fontSize:11, fontWeight:700, padding:'2px 8px', borderRadius:10,
                      background: selected.status==='published' ? 'rgba(16,185,129,.15)'
                        : selected.status==='approved' ? 'rgba(99,102,241,.15)'
                        : selected.status==='scheduled' ? 'rgba(245,158,11,.15)'
                        : selected.status==='failed' ? 'rgba(239,68,68,.15)'
                        : 'rgba(100,116,139,.15)',
                      color: selected.status==='published' ? '#10b981'
                        : selected.status==='approved' ? '#a5b4fc'
                        : selected.status==='scheduled' ? '#f59e0b'
                        : selected.status==='failed' ? '#ef4444' : '#64748b',
                    }}>{selected.status}</span>
                  </div>
                  <div style={{ fontSize:16, fontWeight:700, color:'#fff', marginBottom:12 }}>
                    {selected.title || '(untitled)'}
                  </div>
                  <div style={{ fontSize:13, color:'#94a3b8', lineHeight:1.7, marginBottom:16,
                    whiteSpace:'pre-wrap', background:'rgba(255,255,255,.03)', borderRadius:8,
                    padding:16, border:'1px solid rgba(99,102,241,.1)' }}>
                    {selected.body}
                  </div>
                  {selected.linkedin_url && (
                    <a href={selected.linkedin_url} target="_blank" rel="noopener noreferrer"
                      style={{ display:'inline-block', fontSize:11, color:'#6366f1', marginBottom:12 }}>
                      View on LinkedIn →
                    </a>
                  )}
                  <div style={{ display:'flex', gap:8 }}>
                    {selected.status !== 'published' && selected.status !== 'approved' && (
                      <button onClick={() => approvePost(selected)} style={{ ...S.btn('secondary'), fontSize:12, padding:'7px 14px' }}>
                        Approve
                      </button>
                    )}
                    {selected.status === 'approved' && connection?.connected && (
                      <button onClick={() => publishNow(selected)} disabled={publishing===selected.id}
                        style={{ ...S.btn('primary'), fontSize:12, padding:'7px 14px' }}>
                        {publishing===selected.id ? 'Publishing…' : 'Publish Now'}
                      </button>
                    )}
                    <button onClick={() => { if (window.confirm('Delete this post?')) deletePost(selected.id) }}
                      style={{ ...S.btn('ghost'), fontSize:12, padding:'7px 14px', color:'#ef4444',
                        borderColor:'rgba(239,68,68,.3)', marginLeft:'auto' }}>
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ color:'#475569', fontSize:13, marginTop:40, textAlign:'center' }}>
                  Select a post from the list or create a new one<br/>
                  <span style={{ fontSize:11, color:'#334155', marginTop:6, display:'block' }}>
                    Showing {selectedProduct?.name || selectedPid} content only
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}


  // Parse product badge from calendar event title prefix [Product Name]
  function parseEventBadge(title) {
    const BADGE_COLORS = {
      'RomyLabs':   { bg:'#1a1a1a', text:'#C6FF00' },
      'TaxRes CRM': { bg:'#1e3a5f', text:'#60a5fa', logo:'/taxrescrm-favicon.png' },
      'Camvella':   { bg:'#0b2748', text:'#55B96A', logo:'/camvella-logo.svg' },
      'Arcvena':    { bg:'#1a0a2e', text:'#a78bfa', logo:'/arcvena-favicon-64.png' },
      'BocaSync':   { bg:'#1a2e1a', text:'#34d399', logo:'/bocasync-logo.svg' },
    }
    const m = (title||'').match(/^\[([^\]]+)\]/)
    if (!m) return null
    const label = m[1]
    const colors = BADGE_COLORS[label] || { bg:'#1e293b', text:'#94a3b8' }
    return { label, ...colors }
  }

export default function AdminPortal() {
  const navigate = useNavigate()
  const location = useLocation()
  const { logout } = useApp()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [emailMounted, setEmailMounted] = useState(() => location.pathname === '/crm-admin/email')

  useEffect(() => {
    if (location.pathname === '/crm-admin/email') setEmailMounted(true)
  }, [location.pathname])

  // Route changes must never preserve the previous admin page's scroll offset.
  // Billing in particular has global actions at the top that must be visible on entry.
  useEffect(() => {
    const reset = () => {
      const host = document.querySelector('.rl-admin-main')
      if (host) host.scrollTo({ top:0, left:0, behavior:'auto' })
    }
    reset()
    const frame = requestAnimationFrame(reset)
    return () => cancelAnimationFrame(frame)
  }, [location.pathname])

  // Swap favicon + title to RomyLabs brand while in the admin portal
  useEffect(() => {
    const prev = document.title
    document.title = 'RomyLabs — Command Center'
    const setFavicon = (href) => {
      document.querySelectorAll("link[rel*='icon']").forEach(el => el.remove())
      const link = document.createElement('link')
      link.rel = 'icon'
      link.type = 'image/png'
      link.href = href
      document.head.appendChild(link)
    }
    setFavicon('/romylabs-favicon.png')
    return () => {
      document.title = prev
      // Always restore RomyLabs favicon — never restore a tenant favicon
      setFavicon('/romylabs-favicon.png')
    }
  }, [])

  async function handleSignOut() {
    await supabase.auth.signOut()
    logout?.()
    navigate('/login')
  }

  return (
    <ScreenShareProvider>
    <CallProvider phoneContext="romylabs">
    <AdminCommsNotifications />
    <div className="rl-admin-shell" style={{display:'flex',minHeight:'100vh',background:'#0d0c1a',fontFamily:'system-ui,Arial,sans-serif',width:'100%',overflowX:'hidden'}}>
      <style>{`
        .rl-admin-mobile-bar,.rl-admin-mobile-overlay{display:none}
        .rl-admin-desktop-sidebar{display:flex;flex-shrink:0}
        .rl-admin-main{min-width:0;width:auto;flex:1 1 0%;max-width:calc(100vw - 220px)}
        @media (max-width:768px){
          .rl-admin-shell{display:block!important;min-height:100dvh!important}
          .rl-admin-desktop-sidebar{display:none!important}
          .rl-admin-mobile-bar{display:flex!important;position:sticky;top:0;z-index:9000;min-height:58px;align-items:center;gap:12px;padding:env(safe-area-inset-top) 14px 0;background:#0f0e1a;border-bottom:1px solid rgba(99,102,241,.22)}
          .rl-admin-mobile-menu-btn{width:42px;height:42px;border-radius:10px;border:1px solid rgba(99,102,241,.28);background:rgba(99,102,241,.10);color:#e2e8f0;font-size:21px;display:flex;align-items:center;justify-content:center;flex-shrink:0}
          .rl-admin-mobile-overlay{display:flex!important;position:fixed;inset:0;z-index:9500;background:rgba(2,6,23,.72);backdrop-filter:blur(3px)}
          .rl-admin-mobile-drawer{height:100%;overflow-y:auto;box-shadow:16px 0 40px rgba(0,0,0,.45);background:#0f0e1a}
          .rl-admin-mobile-scrim{flex:1;height:100%}
          .rl-admin-main{height:calc(100dvh - 58px)!important;width:100%!important;max-width:100vw!important;overflow-y:auto!important;overflow-x:hidden!important;-webkit-overflow-scrolling:touch}
          .rl-admin-main>div:not([style*="position: absolute"]){max-width:100%;box-sizing:border-box}
          .rl-admin-main table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;white-space:nowrap}
          .rl-admin-main input,.rl-admin-main select,.rl-admin-main textarea{max-width:100%;box-sizing:border-box}
          .rl-admin-main button,.rl-admin-main a{touch-action:manipulation}
          .rl-admin-main [style*="padding: 32px 36px"]{padding:18px 14px!important}
          .rl-admin-main [style*="padding: 28px 32px"]{padding:18px 14px!important}
          .rl-admin-main [style*="repeat(6, 1fr)"],.rl-admin-main [style*="repeat(6,1fr)"]{grid-template-columns:repeat(2,minmax(0,1fr))!important}
          .rl-admin-main [style*="repeat(4, 1fr)"],.rl-admin-main [style*="repeat(4,1fr)"]{grid-template-columns:repeat(2,minmax(0,1fr))!important}
          .rl-admin-main [style*="repeat(3, 1fr)"],.rl-admin-main [style*="repeat(3,1fr)"]{grid-template-columns:1fr!important}
        }
        /* MOBILE_POLISH_V1_20260830 */
        @media (max-width: 768px){
          .rl-admin-mobile-bar{height:60px!important;padding-left:12px!important;padding-right:12px!important;background:rgba(15,14,26,.96)!important;backdrop-filter:blur(14px);box-shadow:0 8px 24px rgba(0,0,0,.18)}
          .rl-admin-mobile-bar img{height:27px!important;max-width:138px!important}
          .rl-admin-mobile-menu-btn{width:42px!important;height:42px!important;border-radius:12px!important;font-size:20px!important}
          .rl-admin-mobile-drawer{width:min(88vw,310px)!important;border-radius:0 18px 18px 0;overflow:hidden;background:#0f0e1a}
          .rl-admin-main{background:linear-gradient(180deg,#0d0c1a 0%,#0b0a16 100%);padding-bottom:max(20px,env(safe-area-inset-bottom))}
          .rl-sms-grid{grid-template-columns:minmax(0,1fr)!important}
          .rl-admin-main > div{max-width:100%!important;box-sizing:border-box}
          .rl-admin-main [style*="padding: 32px 36px"],
          .rl-admin-main [style*="padding: 28px 36px"],
          .rl-admin-main [style*="padding: 28px 32px"],
          .rl-admin-main [style*="padding: 32px 32px"],
          .rl-admin-main [style*="padding: 24px 32px"]{padding:18px 14px!important}
          .rl-admin-main [style*="grid-template-columns: 1fr 420px"],
          .rl-admin-main [style*="grid-template-columns: 420px 1fr"],
          .rl-admin-main [style*="grid-template-columns: 1fr 1fr"]{grid-template-columns:1fr!important}
          .rl-admin-main [style*="font-size: 28px"]{font-size:24px!important;line-height:1.1!important}
          .rl-admin-main [style*="font-size: 26px"]{font-size:22px!important;line-height:1.18!important}
          .rl-admin-main [style*="font-size: 24px"]{font-size:21px!important;line-height:1.2!important}
          .rl-admin-main [style*="font-size: 22px"]{font-size:20px!important;line-height:1.22!important}
          .rl-admin-main [style*="border-radius: 14px"]{border-radius:12px!important}
          .rl-admin-main button{min-height:40px;touch-action:manipulation}
          .rl-admin-main input,.rl-admin-main select,.rl-admin-main textarea{font-size:16px!important;min-height:42px}
          .rl-admin-main textarea{min-height:84px}
          .rl-admin-main table{font-size:12px!important;border-spacing:0}
          .rl-admin-main th,.rl-admin-main td{padding:9px 10px!important}
          .rl-admin-main [style*="margin-bottom: 32px"]{margin-bottom:22px!important}
          .rl-admin-main [style*="margin-bottom: 28px"]{margin-bottom:20px!important}
          .rl-admin-main [style*="gap: 20px"]{gap:14px!important}
          .rl-admin-main [style*="gap: 18px"]{gap:12px!important}
          .rl-admin-main [style*="gap: 16px"]{gap:12px!important}
          .rl-admin-main iframe{max-width:100vw!important}
        }
        @media (max-width:430px){
          .rl-admin-main [style*="repeat(2, 1fr)"],.rl-admin-main [style*="repeat(2,1fr)"]{grid-template-columns:1fr!important}
        }
      `}</style>
      <div className="rl-admin-desktop-sidebar"><Sidebar onSignOut={handleSignOut} /></div>
      <div className="rl-admin-mobile-bar">
        <button className="rl-admin-mobile-menu-btn" onClick={()=>setMobileMenuOpen(true)} aria-label="Open navigation">☰</button>
        <img src="/romylabs-logo.png" alt="RomyLabs" style={{height:30,maxWidth:150,objectFit:'contain'}} />
        <span style={{marginLeft:'auto',fontSize:10,fontWeight:800,color:'#C6FF00',letterSpacing:'.05em'}}>ADMIN</span>
      </div>
      {mobileMenuOpen && <div className="rl-admin-mobile-overlay">
        <div className="rl-admin-mobile-drawer"><Sidebar mobile onClose={()=>setMobileMenuOpen(false)} onSignOut={handleSignOut} /></div>
        <div className="rl-admin-mobile-scrim" onClick={()=>setMobileMenuOpen(false)} />
      </div>}
      <div className="rl-admin-main" style={{flex:1,position:'relative',height:'100vh',overflowY:'auto'}}>
        {emailMounted && <div style={{
          position:'absolute', inset:0, zIndex:1,
          display: location.pathname === '/crm-admin/email' ? 'flex' : 'none',
          flexDirection:'column'
        }}>
          <div style={{padding:'16px 28px 10px',borderBottom:'1px solid #1e293b',display:'flex',alignItems:'center',gap:10,flexShrink:0}}>
            <span style={{fontSize:18,fontWeight:800,color:'#fff'}}>📧 Email</span>
            <span style={{fontSize:13,color:'#475569'}}>romy@taxrescrm.net — powered by Stalwart</span>
            <a href={WEBMAIL_URL} target="_blank" rel="noreferrer"
              style={{marginLeft:'auto',fontSize:12,color:'#6366f1',textDecoration:'none'}}>Open in new tab ↗</a>
          </div>
          <iframe src={WEBMAIL_URL} title="SnappyMail"
            style={{flex:1,border:'none',width:'100%',background:'#0f172a'}}
            allow="clipboard-read; clipboard-write" />
        </div>}
        <Suspense fallback={<Spinner/>}>
          <Routes>
            <Route path="/command-center" element={<AdminRouteErrorBoundary><CommandCenter/></AdminRouteErrorBoundary>}/>
            <Route path="/traffic"        element={<AdminRouteErrorBoundary><TrafficCoverage/></AdminRouteErrorBoundary>}/>
            <Route path="/vault"          element={<AdminRouteErrorBoundary><CredentialVault/></AdminRouteErrorBoundary>}/>
            <Route path="/content"         element={<AdminRouteErrorBoundary><ContentCenter/></AdminRouteErrorBoundary>}/>
            <Route path="/linkedin"          element={<AdminRouteErrorBoundary><LinkedInPublisher/></AdminRouteErrorBoundary>}/>
            <Route path="/linkedin/callback" element={<AdminRouteErrorBoundary><LinkedInPublisher/></AdminRouteErrorBoundary>}/>
            <Route index                   element={<Overview key={window.location.pathname + window.location.search}/>}/>
            <Route path="/offices"        element={<OfficesList/>}/>
            <Route path="/departments"    element={<AdminRouteErrorBoundary><AdminOfficeDepartments/></AdminRouteErrorBoundary>}/>
            <Route path="/esign"          element={<AdminRouteErrorBoundary><ESignaturesHub/></AdminRouteErrorBoundary>}/>
            <Route path="/offices/:id"    element={<OfficePageRouter/>}/>
            <Route path="/provision"      element={<div style={{padding:8}}><NewOffice loadCompanyDirectory={loadPlatformOfficeRows}/></div>}/>
            <Route path="/billing"        element={<AdminRouteErrorBoundary><RomyLabsBilling/></AdminRouteErrorBoundary>}/>
            <Route path="/search"         element={<Search/>}/>
            <Route path="/demo"           element={<AdminRouteErrorBoundary><DemoMgmt/></AdminRouteErrorBoundary>}/>
            <Route path="/demo-setup"     element={<AdminRouteErrorBoundary><DemoSetup/></AdminRouteErrorBoundary>}/>
            <Route path="/live-demo"      element={<AdminRouteErrorBoundary><LiveDemo/></AdminRouteErrorBoundary>}/>
            <Route path="/health"         element={<AdminRouteErrorBoundary><SystemHealth/></AdminRouteErrorBoundary>}/>
            <Route path="/employees"      element={<AdminRouteErrorBoundary><EmployeeLookup/></AdminRouteErrorBoundary>}/>
            <Route path="/audit"          element={<AdminRouteErrorBoundary><AuditLog/></AdminRouteErrorBoundary>}/>
            <Route path="/support"        element={<div style={{padding:8}}><Support/></div>}/>
            <Route path="/email"          element={<div/>}/>
            <Route path="/dialer"         element={<AdminRouteErrorBoundary><AdminDialer/></AdminRouteErrorBoundary>}/>
            <Route path="/calendar"       element={<AdminRouteErrorBoundary><AdminCalendar/></AdminRouteErrorBoundary>}/>
            <Route path="/tasks"          element={<AdminRouteErrorBoundary><div style={{padding:20}}><h1 style={{color:"#f1f5f9",fontSize:24,margin:"0 0 8px"}}>Demo Leads & Tasks</h1><p style={{color:"#94a3b8",margin:"0 0 16px"}}>Manage assigned demo follow-ups, deadlines, contact outcomes and completed tasks across RomyLabs products.</p><AdminOculivoDemoRequests/><AdminBookingAlerts workspace /></div></AdminRouteErrorBoundary>}/>
            <Route path="/meet"           element={<AdminRouteErrorBoundary><AdminTraining/></AdminRouteErrorBoundary>}/>
            <Route path="/training"       element={<AdminRouteErrorBoundary><AdminTraining/></AdminRouteErrorBoundary>}/>
            <Route path="/chat"           element={<AdminRouteErrorBoundary><AdminChatPage/></AdminRouteErrorBoundary>}/>
            <Route path="*"               element={<Overview key={window.location.pathname + window.location.search + "_fallback"}/>}/>
          </Routes>
        </Suspense>
      </div>
      <AIAssistant adminMode />
    </div>
    <ActiveCallBar />
    </CallProvider>
    </ScreenShareProvider>
  )
}
