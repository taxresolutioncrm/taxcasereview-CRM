// hub-proxy — RomyLabs Command Center metrics proxy
//
// Security architecture:
//   Browser → hub-proxy (authenticated via Supabase JWT) → product platform-metrics
//
//   The browser NEVER holds HUB_METRICS_SECRET.
//   hub-proxy verifies the caller's Supabase JWT server-side and confirms
//   platform_admin role before proxying to any product endpoint.
//
//   Product endpoints are in a SERVER-SIDE allowlist — the browser cannot
//   request an arbitrary URL to proxy. Only named product keys are accepted.
//
//   HUB_METRICS_SECRET exists only in this function's Supabase environment.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Allowed origins for the Command Center
// Both domains serve the same CF Pages build (taxcasereview-crm project)
const ALLOWED_ORIGINS = new Set([
  'https://admin.romylabs.com',
  'https://taxrescrm.app',
])

function getCors(req: Request) {
  const origin = req.headers.get('Origin') || ''
  const allowed = ALLOWED_ORIGINS.has(origin) ? origin : 'https://admin.romylabs.com'
  return {
    'Access-Control-Allow-Origin':  allowed,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-internal-cron-token',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}

// ── Server-side product routing ───────────────────────────────────────────
// Special products keep fixed endpoints/auth below. Standard RomyLabs products
// are resolved from the trusted central romylabs_products registry so adding a
// new CRM does not require another hub-proxy code change.
const PRODUCT_ENDPOINTS: Record<string, string> = {
  // Keys must match PRODUCT_REGISTRY key values in AdminPortal.jsx
  taxres_crm:        'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=saas',
  tax_case_review:   'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=tcr',
  nashville:         'https://ydrvncdedgjtcprczwpu.supabase.co/functions/v1/platform-metrics',
  demo:              'https://mpxgxfqdbquzkrvvejkh.supabase.co/functions/v1/platform-metrics?view=demo',
  camvella:          'https://vgflyyazjvsdtoecvega.supabase.co/functions/v1/platform-metrics',
  arcvena:           'https://wzalqfxovxxszojfbnis.supabase.co/functions/v1/platform-metrics',
  bocasync:          'https://zmejbkttzvaqzzbmjclz.supabase.co/functions/v1/platform-metrics',
  groundivo:         'https://azclhgzfmppcgldmxmuu.supabase.co/functions/v1/platform-metrics',
  oculivo:           'https://czejdbdwaumbdepiswcu.supabase.co/functions/v1/platform-metrics',
  restore_relay:     'https://yuwxzuybzuqnnldvdenx.supabase.co/functions/v1/platform-metrics',
}

Deno.serve(async (req) => {
  const cors = getCors(req)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405, headers: { ...cors, 'Content-Type': 'application/json' }
    })
  }

  const serviceClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  // Browser requests use the authenticated platform-admin session. Internal
  // verification can use the existing cron token so this exact proxy path can
  // be acceptance-tested server-to-server without exposing HUB_METRICS_SECRET.
  const internalToken = req.headers.get('x-internal-cron-token') || ''
  let internalAuthorized = false
  if (internalToken) {
    const { data: validInternal } = await serviceClient.rpc('verify_internal_cron_token', { provided: internalToken })
    internalAuthorized = validInternal === true
  }

  const authHeader = req.headers.get('Authorization') || ''
  let jwt = ''
  if (!internalAuthorized) {
    if (!authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), {
        status: 401, headers: { ...cors, 'Content-Type': 'application/json' }
      })
    }
    jwt = authHeader.slice(7)

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: `Bearer ${jwt}` } } }
    )
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired session' }), {
        status: 401, headers: { ...cors, 'Content-Type': 'application/json' }
      })
    }

    const { data: authUser } = await serviceClient.auth.admin.getUserById(user.id)
    const role = authUser?.user?.app_metadata?.role
    const email = String(authUser?.user?.email || user.email || '').toLowerCase()
    const ownerEmails = new Set([
      'info@romylabs.com',
      'romy@romylabs.com',
      'romy@taxrescrm.net',
      'romy@taxcasereview.org',
    ])
    if (role !== 'platform_admin' && !ownerEmails.has(email)) {
      return new Response(JSON.stringify({ error: 'Forbidden: RomyLabs platform admin required' }), {
        status: 403, headers: { ...cors, 'Content-Type': 'application/json' }
      })
    }
  }

  async function getInternalSecret(key: string) {
    const { data, error } = await serviceClient
      .from('platform_internal_secrets')
      .select('secret')
      .eq('key', key)
      .limit(1)
      .maybeSingle()
    if (error) {
      console.error('hub-proxy: internal secret lookup failed', key, error.message)
      return ''
    }
    return String(data?.secret || '')
  }

  async function readMetricsCache(productKey: string) {
    const { data, error } = await serviceClient
      .from('romylabs_metrics_cache')
      .select('payload,fetched_at')
      .eq('product_key', productKey)
      .limit(1)
      .maybeSingle()
    if (error || !data?.payload) return null
    return { data:data.payload, fetched_at:data.fetched_at }
  }

  // ── Step 3: Parse product key from request body ──────────────────────────
  let body: { product?: string; products?: string[]; action?: string; payload?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), {
      status: 400, headers: { ...cors, 'Content-Type': 'application/json' }
    })
  }

  if (body.action === 'onboard_arcvena') {
    const supportSecret = Deno.env.get('ARCVENA_SUPPORT_SECRET')
    if (!supportSecret) {
      return new Response(JSON.stringify({ error: 'Arcvena onboarding is not configured' }), {
        status: 503, headers: { ...cors, 'Content-Type': 'application/json' }
      })
    }

    try {
      const onboardingRes = await fetch(
        'https://wzalqfxovxxszojfbnis.supabase.co/functions/v1/platform-onboard-office',
        {
          method: 'POST',
          headers: {
            'x-arcvena-support-secret': supportSecret,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body.payload ?? {}),
        },
      )
      const onboardingData = await onboardingRes.json()
      return new Response(JSON.stringify(onboardingData), {
        status: onboardingRes.status,
        headers: { ...cors, 'Content-Type': 'application/json' },
      })
    } catch (err) {
      console.error('hub-proxy: Arcvena onboarding failed', err)
      return new Response(JSON.stringify({ error: 'Arcvena onboarding service unavailable' }), {
        status: 502, headers: { ...cors, 'Content-Type': 'application/json' },
      })
    }
  }

  // ── Step 4: Proxy product metrics with one authenticated caller check ─────
  const hubSecret = Deno.env.get('HUB_METRICS_SECRET') || ''
  // HUB_METRICS_SECRET is an optional legacy fallback. Authenticated portal
  // requests carry the central platform-admin JWT, and product endpoints
  // validate that JWT or their configured product secret. Do not fail the
  // entire metrics proxy merely because the legacy hub secret is absent.

  async function resolveProductEndpoint(productKey: string) {
    const fixed = PRODUCT_ENDPOINTS[productKey]
    if (fixed) return { url: fixed, standardExternal: !['taxres_crm','tax_case_review','nashville','demo','arcvena'].includes(productKey) }

    const { data: product, error } = await serviceClient
      .from('romylabs_products')
      .select('product_id,active,lifecycle,supabase_url')
      .eq('product_id', productKey)
      .eq('active', true)
      .limit(1)
      .maybeSingle()

    if (error || !product) return { url: '', standardExternal: false }
    if (String(product.lifecycle || '').toLowerCase() === 'internal') return { url: '', standardExternal: false }

    const base = String(product.supabase_url || '').replace(/\/$/, '')
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base)) {
      return { url: '', standardExternal: false }
    }
    return { url: `${base}/functions/v1/platform-metrics`, standardExternal: true }
  }

  async function fetchProductMetricsFresh(productKey: string) {
    const resolved = await resolveProductEndpoint(productKey)
    const targetUrl = resolved.url
    if (!targetUrl) {
      return { status: 400, data: null, error: `Unknown or unconfigured product: ${productKey}` }
    }

    try {
      const productHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
      }
      const supportEnv: Record<string,string> = {
        camvella: 'CAMVELLA_SUPPORT_SECRET',
        arcvena: 'ARCVENA_SUPPORT_SECRET',
        groundivo: 'GROUNDIVO_SUPPORT_SECRET',
        oculivo: 'OCULIVO_SUPPORT_SECRET',
        restore_relay: 'RESTORE_RELAY_SUPPORT_SECRET',
      }
      if (productKey === 'nashville') {
        const nashvilleToken = await getInternalSecret('nashville_metrics_token')
        if (!nashvilleToken) {
          return { status: 503, data: null, error: 'Nashville internal metrics token is not configured' }
        }
        productHeaders['x-romylabs-internal-token'] = nashvilleToken
        if (jwt) productHeaders['Authorization'] = `Bearer ${jwt}`
      } else if (supportEnv[productKey]) {
        const supportSecret = Deno.env.get(supportEnv[productKey]) || ''
        const fallbackSecret = hubSecret
        // Camvella accepts either support or hub credentials; send the hub credential
        // even when a possibly stale product-specific support secret is configured.
        if (productKey === 'camvella') {
          if (supportSecret) productHeaders['x-romylabs-support-secret'] = supportSecret
          if (fallbackSecret) productHeaders['x-hub-secret'] = fallbackSecret
        } else if (productKey === 'arcvena') {
          if (supportSecret) productHeaders['x-arcvena-support-secret'] = supportSecret
          else productHeaders['x-hub-secret'] = fallbackSecret
        } else {
          if (supportSecret) productHeaders['x-romylabs-support-secret'] = supportSecret
          else productHeaders['x-hub-secret'] = fallbackSecret
        }
      } else {
        productHeaders['x-hub-secret'] = hubSecret
      }

      if (jwt && !productHeaders['Authorization']) productHeaders['Authorization'] = `Bearer ${jwt}`

      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 10000)
      const productRes = await fetch(targetUrl, {
        method: 'GET',
        headers: productHeaders,
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout))
      const productData = await productRes.json().catch(() => null)
      if (productKey === 'camvella' && (!productRes.ok || productData?.ok === false)) console.error('Camvella metrics response', productRes.status, String(productData?.error || 'unspecified').slice(0,180))
      const productError = productRes.ok && productData?.ok !== false
        ? null
        : (productData?.error || `Metrics request failed (${productRes.status})`)
      if (productKey === 'settlelift') {
        console.log('SettleLift metrics response', productRes.status, productError || 'ok')
      }
      return { status: productRes.status, data: productData, error: productError }
    } catch (err) {
      console.error(`hub-proxy: failed to fetch ${productKey}:`, err)
      return { status: 502, data: null, error: 'Product endpoint unavailable' }
    }
  }

  async function refreshProductCache(productKey: string) {
    const fresh = await fetchProductMetricsFresh(productKey)
    if (fresh.status >= 200 && fresh.status < 300 && fresh.data && fresh.data?.ok !== false) {
      const fetchedAt = fresh.data?.fetched_at || new Date().toISOString()
      const { error: cacheError } = await serviceClient
        .from('romylabs_metrics_cache')
        .upsert({
          product_key:productKey,
          payload:fresh.data,
          fetched_at:fetchedAt,
          updated_at:new Date().toISOString(),
        }, { onConflict:'product_key' })
      if (cacheError) console.error('hub-proxy: metrics cache write failed', productKey, cacheError.message)
    }
    return fresh
  }

  async function fetchProductMetrics(productKey: string) {
    const cached = await readMetricsCache(productKey)
    const fetchedMs = cached?.fetched_at ? new Date(cached.fetched_at).getTime() : 0
    const cacheAgeMs = fetchedMs ? Date.now() - fetchedMs : Number.POSITIVE_INFINITY
    if (cached?.data && cacheAgeMs <= 120000) {
      return {
        status:200,
        data:cached.data,
        error:null,
        cached:true,
        cached_at:cached.fetched_at,
      }
    }

    const fresh = await refreshProductCache(productKey)
    if ((fresh.status < 200 || fresh.status >= 300 || fresh.error) && cached?.data) {
      return {
        status:200,
        data:cached.data,
        error:null,
        cached:true,
        stale:true,
        cached_at:cached.fetched_at,
      }
    }
    return fresh
  }

  if (body.action === 'refresh_product_metrics' || body.action === 'refresh_nashville_metrics') {
    if (!internalAuthorized) {
      return new Response(JSON.stringify({ error:'Internal authorization required' }), {
        status:403, headers:{ ...cors, 'Content-Type':'application/json' },
      })
    }
    const requested = body.action === 'refresh_nashville_metrics'
      ? 'nashville'
      : String(body.product || '')
    if (!requested) {
      return new Response(JSON.stringify({ error:'Missing product key' }), {
        status:400, headers:{ ...cors, 'Content-Type':'application/json' },
      })
    }
    const targets = requested === 'taxres_crm'
      ? ['taxres_crm','tax_case_review','demo']
      : [requested]
    EdgeRuntime.waitUntil(Promise.all(targets.map(productKey => refreshProductCache(productKey))))
    return new Response(JSON.stringify({ ok:true, accepted:true, products:targets }), {
      status:202, headers:{ ...cors, 'Content-Type':'application/json' },
    })
  }

  if (body.action === 'refresh_stale_metrics') {
    if (!internalAuthorized) {
      return new Response(JSON.stringify({ error:'Internal authorization required' }), {
        status:403, headers:{ ...cors, 'Content-Type':'application/json' },
      })
    }

    const { data: registryRows } = await serviceClient
      .from('romylabs_products')
      .select('product_id,lifecycle,active')
      .eq('active', true)
    const productKeys = new Set(Object.keys(PRODUCT_ENDPOINTS))
    for (const row of registryRows || []) {
      if (String(row.lifecycle || '').toLowerCase() !== 'internal' && row.product_id) {
        productKeys.add(String(row.product_id))
      }
    }

    const { data: cacheRows } = await serviceClient
      .from('romylabs_metrics_cache')
      .select('product_key,fetched_at')
    const cacheByProduct = new Map((cacheRows || []).map((row:any) => [String(row.product_key), row.fetched_at]))
    const stale = Array.from(productKeys).filter(productKey => {
      const fetchedAt = cacheByProduct.get(productKey)
      if (!fetchedAt) return true
      return Date.now() - new Date(String(fetchedAt)).getTime() > 120000
    })

    EdgeRuntime.waitUntil(Promise.all(stale.map(productKey => refreshProductCache(productKey))))
    return new Response(JSON.stringify({ ok:true, accepted:true, products:stale }), {
      status:202, headers:{ ...cors, 'Content-Type':'application/json' },
    })
  }

  if (body.action === 'metrics_batch') {
    const requested = Array.from(new Set(Array.isArray(body.products) ? body.products : []))
    if (!requested.length || requested.length > 20) {
      return new Response(JSON.stringify({ error: 'Batch requires 1-20 product keys' }), {
        status: 400, headers: { ...cors, 'Content-Type': 'application/json' }
      })
    }
    // Camvella and SettleLift calculate multiple live counts and may legitimately need
    // more than the standard 3s batch budget; do not mark them disconnected prematurely.
    const standardBatchBudgetMs = 3000
    const pairs = await Promise.all(requested.map(async productKey => [
      productKey,
      await Promise.race([
        fetchProductMetrics(productKey),
        new Promise(resolve => setTimeout(() => resolve({
          status:504,data:null,error:`${productKey} metrics exceeded batch budget`
        }), ['camvella', 'settlelift'].includes(productKey) ? 11000 : standardBatchBudgetMs)),
      ]),
    ] as const))
    return new Response(JSON.stringify({
      ok: true,
      results: Object.fromEntries(pairs),
    }), {
      status: 200,
      headers: { ...cors, 'Content-Type': 'application/json' },
    })
  }

  const productKey = body.product
  if (!productKey) {
    return new Response(JSON.stringify({ error: 'Missing product key' }), {
      status: 400, headers: { ...cors, 'Content-Type': 'application/json' }
    })
  }

  const result = await fetchProductMetrics(productKey)
  return new Response(JSON.stringify(result.data ?? { ok: false, error: result.error }), {
    status: result.status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
})
