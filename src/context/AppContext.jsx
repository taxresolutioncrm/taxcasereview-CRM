import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { playSound } from '../lib/notifySound'
import { loadFirmBranding , clearFirmBrandingCache } from '../lib/firmBranding'
import { normalizePlanTier } from '../lib/planTiers'

const AppContext = createContext(null)

// ── Section → DB column map ──────────────────────────────────────────────
// Each route/section maps to a perm_* column on the employees table.
// 0 = No Access, 1 = View Only, 2 = Edit, 3 = Full Admin
export const SECTION_COLS = {
  leads:       'perm_leads',
  clients:     'perm_clients',
  cases:       'perm_clients',
  tasks:       'perm_clients',
  deadlines:   'perm_clients',
  estimates:   'perm_billing',
  invoices:    'perm_billing',
  payments:    'perm_billing',
  books:       'perm_billing',
  calendar:    'perm_schedule',
  documents:   'perm_documents',
  esign:       'perm_documents',
  transcripts: 'perm_irs',
  irsforms:    'perm_irs',
  irsreference:'perm_irs',
  taxreturns:  'perm_irs',
  reports:     'perm_reports',
  timeclock:   'perm_hr',
  payroll:     'perm_hr',
  employees:   'perm_hr',
  timeoff:     'perm_hr',
  sms:         'perm_comms',
  email:       'perm_comms',
  fax:         'perm_comms',
  dialer:      'perm_comms',
  chat:        'perm_comms',
  settings:    'perm_settings',
  workflows:   'perm_settings',   // workflows use settings perm — Admin/Super Admin only
  formacorp:   'perm_billing',
  dashboard:   null,   // always visible
  kiosk:       null,
}

// Access levels (match Employees.jsx UI)
export const ACCESS_LEVELS = {
  'Super Admin': { label: 'Super Admin', color: '#ef4444' },
  'Admin':       { label: 'Admin',       color: '#f59e0b' },
  'Tax Associate': { label: 'Tax Associate', color: '#3b82f6' },
  'Tax Preparer': { label: 'Tax Preparer', color: '#0d9488' },
  'EA':            { label: 'EA',            color: '#14b8a6' },
  'CPA':           { label: 'CPA',           color: '#22c55e' },
  'Attorney':      { label: 'Attorney',      color: '#a855f7' },
  'View Only':   { label: 'View Only',   color: '#64748b' },
  'Tax Advisor': { label: 'Tax Advisor', color: '#10b981' },
  'Sales Rep':   { label: 'Sales Rep',   color: '#8b5cf6' },
  'Manager':     { label: 'Manager',     color: '#06b6d4' },
  'Sales Manager': { label: 'Sales Manager', color: '#0d9488' },
}

// Role-based defaults (used when no per-section perms exist)
const ROLE_DEFAULTS = {
  'Super Admin': { canView: ['*'], canEdit: ['*'] },
  'Admin': {
    canView: ['*'],
    canEdit: ['leads','clients','cases','tasks','calendar','deadlines','transcripts',
              'irsforms','irsreference','taxreturns','estimates','invoices','payments','sms','email',
              'documents','esign','timeclock','reports','dialer','chat','books','irs'],
  },
  'Tax Associate': {
    canView: ['dashboard','leads','clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','settings'],
    canEdit: ['tasks','chat','settings'],
  },
  'Tax Preparer': {
    canView: ['dashboard','clients','cases','tasks','calendar','deadlines','documents','esign','irsforms','irsreference','taxreturns','transcripts'],
    canEdit: ['clients','cases','tasks','calendar','documents','esign','irsforms','taxreturns'],
  },
  'EA': {
    canView: ['dashboard','leads','clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','reports','settings'],
    canEdit: ['clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','settings'],
  },
  'CPA': {
    canView: ['dashboard','leads','clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','reports','settings'],
    canEdit: ['clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','settings'],
  },
  'Attorney': {
    canView: ['dashboard','leads','clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','reports','settings'],
    canEdit: ['clients','cases','tasks','calendar','deadlines','documents','chat','irsforms','irsreference','taxreturns','settings'],
  },
  'View Only': {
    canView: ['dashboard','leads','clients','cases','tasks','calendar','deadlines','documents','irsforms','irsreference'],
    canEdit: [],
  },
  // Sales rep / Tax Advisor — lead pipeline only. No Clients/Cases (that's
  // post-conversion work), no Billing/IRS/HR/Reports/Settings. Row-level
  // scoping to "my own assigned leads" is handled in Leads.jsx, not here.
  'Tax Advisor': {
    canView: ['dashboard','leads','calendar','sms','email','dialer','documents','esign','chat','tasks','settings'],
    canEdit: ['leads','calendar','sms','email','dialer','documents','esign','chat','tasks','settings'],
  },
  'Sales Rep': {
    canView: ['dashboard','leads','calendar','sms','email','dialer','documents','esign','chat','tasks'],
    canEdit: ['leads','calendar','sms','email','dialer','documents','esign','chat','tasks'],
  },
  'Sales Manager': {
    canView: ['dashboard','leads','clients','cases','calendar','sms','email','dialer','documents','esign','chat','reports','tasks'],
    canEdit: ['leads','calendar','sms','email','dialer','documents','esign','chat','tasks'],
  },
  'Manager': {
    canView: ['dashboard','leads','calendar','sms','email','dialer','documents','esign','chat','reports','tasks','settings'],
    canEdit: ['leads','calendar','sms','email','dialer','documents','esign','chat','tasks','settings'],
  },
}

// Read impersonation context set by ImpersonateGate
function getImpersonation() {
  try {
    const stored = sessionStorage.getItem('admin_impersonation')
    return stored ? JSON.parse(stored) : null
  } catch (_) { return null }
}

export function AppProvider({ children }) {
  const [user, setUser]         = useState(null)
  const [role, setRole]         = useState('Admin')
  const [perms, setPerms]       = useState(null)   // per-section perm object from DB
  const [employeeName, setEmployeeName] = useState('')   // employees.name for the logged-in user — used to scope "my own leads" for Tax Advisor
  const [checking, setChecking] = useState(true)
  const [realtimeOk, setRealtimeOk] = useState(true)
  const wakeInFlightRef = useRef(false)
  const lastWakeAtRef = useRef(0)
  const hiddenAtRef = useRef(0)
  const [toast, setToast]       = useState({ msg: '', type: 'ok', show: false })
  const [modal, setModal]       = useState({ open: false, title: '', body: null })
  const [searchQ, setSearchQ]   = useState('')
  // Tenant lead pipeline model — read from settings at session start.
  // 'investigation-resolution' (default) or 'direct-resolution'.
  // Resolved from the authenticated tenant's own settings row (RLS-scoped),
  // so it is always the current tenant's value — not FIRM which can be stale.
  const [leadWorkflowModel, setLeadWorkflowModel] = useState('investigation-resolution')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [planTier, setPlanTier] = useState('enterprise') // canonical top tier until tenant plan loads
  const toastTimer = useRef(null)

  // Browser notifications must be granted per browser/profile. Browsers may
  // ignore permission prompts fired without a user gesture, so request it on
  // the first real interaction after login instead of relying on a page-specific
  // automatic prompt. This covers Chrome, Edge and other Notification-API browsers.
  useEffect(() => {
    if (!user || !('Notification' in window) || Notification.permission !== 'default') return
    let done = false
    const request = async () => {
      if (done) return
      done = true
      cleanup()
      try { await Notification.requestPermission() } catch (_) {}
    }
    const cleanup = () => {
      window.removeEventListener('pointerdown', request, true)
      window.removeEventListener('keydown', request, true)
    }
    window.addEventListener('pointerdown', request, true)
    window.addEventListener('keydown', request, true)
    return cleanup
  }, [user?.id])


  function applyBrandColor(hex) {
    if (!hex || !hex.startsWith('#')) return
    const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16)
    const rgb = `${r},${g},${b}`
    const root = document.documentElement
    root.style.setProperty('--blue', hex)
    root.style.setProperty('--b2', hex)
    root.style.setProperty('--blt', `rgba(${rgb},.18)`)
    root.style.setProperty('--b2c', `rgba(${rgb},.14)`)
    localStorage.setItem('tcr_brand_color', hex)
    localStorage.setItem('tcr_brand_rgb', rgb)
    let s = document.getElementById('tcr-brand-override')
    if (!s) { s = document.createElement('style'); s.id = 'tcr-brand-override'; document.head.appendChild(s) }
    s.textContent = `
      .nav-item.active { background: rgba(${rgb},.18) !important; color: ${hex} !important; border-left-color: ${hex} !important; }
      .btn.pri { background: ${hex} !important; border-color: ${hex} !important; }
      .btn.pri:hover { filter: brightness(1.15) !important; }
      .bdg.blue, .bdg.bb { background: rgba(${rgb},.18) !important; color: ${hex} !important; }
      .chip.active, .chip.on { background: rgba(${rgb},.18) !important; color: ${hex} !important; border-color: ${hex} !important; }
      .cal-event { background: ${hex} !important; }
      .cal-day.today { border-color: ${hex} !important; }
    `
  }

  async function loadBrandColor() {
    try {
      const { data: tenantId } = await supabase.rpc('current_tenant_id')
      if (!tenantId) return
      const q = supabase.from('settings')
        .select('primary_color,lead_workflow_model')
        .eq('tenant_id', tenantId)
      const { data } = await q.maybeSingle()
      if (data?.primary_color) applyBrandColor(data.primary_color)
      if (data?.lead_workflow_model) setLeadWorkflowModel(data.lead_workflow_model)
    } catch(e) {}
  }

  useEffect(() => {
    let authGateActive = true
    // Supabase Auth may emit SIGNED_IN with an aal1 token while MFA is pending.
    // Do not hydrate CRM state or privileged owner role until the factor is verified.
    async function verifiedSessionOrRedirect() {
      const {data, error}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if(error)throw error
      if(data?.nextLevel==='aal2' && data?.currentLevel!=='aal2') {
        setUser(null);setPerms(null);setRole('View Only');setEmployeeName('')
        if(window.location.pathname!=='/login' && window.location.pathname!=='/account-security'
          && window.location.pathname!=='/family-password') window.location.replace('/login?mfa=1')
        return false
      }
      return true
    }
    loadBrandColor()
    loadFirmBranding()   // fills FIRM for email/document templates
    supabase.auth.getSession()
      .then(async ({ data, error }) => {
        if (error) throw error
        if (data?.session?.user && authGateActive) {
          const inviteSetup = new URLSearchParams(window.location.search).get('invite') === '1'
          if (inviteSetup) {
            window.location.href = '/settings?reset_password=1'
            return
          }
          if (new URLSearchParams(window.location.search).get('reset_password') === '1') {
            setUser(data.session.user);setRole('View Only');setPerms(null);setEmployeeName('')
            return
          }
          if(!await verifiedSessionOrRedirect() || !authGateActive)return
          setUser(data.session.user)
          loadRole(data.session.user.email).catch(err => {
            console.error('[auth] Employee role hydration failed', err)
          })
        }
      })
      .catch(err => {
        // A rejected initial Auth request must not strand all three offices on
        // an indefinite "Loading…" screen. Leave the Login available to retry.
        console.error('[auth] Initial session check failed', err)
      })
      .finally(() => setChecking(false))
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if(!session?.user) {setUser(null);setRole('Tax Associate');setPerms(null);setEmployeeName('');return}
      if (_event === 'PASSWORD_RECOVERY' && session?.user) {
        // Password recovery is a short-lived authenticated setup flow.
        // Render only with view-only UI defaults; do not hydrate staff roles.
        setUser(session.user);setRole('View Only');setPerms(null);setEmployeeName('')
        if (window.location.pathname === '/family-password') return
        window.location.href = '/settings?reset_password=1'
        return
      }
      if (_event === 'SIGNED_IN' && session?.user && new URLSearchParams(window.location.search).get('invite') === '1') {
        // Invited employees need authenticated access to their setup screen,
        // before regular CRM tenant permissions become available.
        setUser(session.user);setRole('View Only');setPerms(null);setEmployeeName('')
        window.location.href = '/settings?reset_password=1'
        return
      }
      if (new URLSearchParams(window.location.search).get('reset_password') === '1') {
        // Invite/recovery token is authorized for setup only, not staff role hydration.
        setUser(session.user);setRole('View Only');setPerms(null);setEmployeeName('')
        return
      }
      // Defer Auth API calls until after the Auth state-change callback returns.
      // Do not start tenant RPCs or set owner state for an unverified MFA session.
      window.setTimeout(async () => {
        if(!authGateActive)return
        try {if(!await verifiedSessionOrRedirect() || !authGateActive)return}
        catch(err){
          console.error('[auth] MFA assurance verification failed',err)
          setUser(null);setPerms(null);setRole('View Only');setEmployeeName('')
          return
        }
        setUser(session.user)
        // If this is an admin impersonation session (arrived via ImpersonateGate),
        // set the tenant override so current_tenant_id() returns the impersonated tenant.
        // On a NORMAL login (SIGNED_IN without the ?imp=1 marker), always clear any
        // stale impersonation so Nashville branding never bleeds into TCR's own session.
        try {
          const isImpersonated = new URLSearchParams(window.location.search).get('imp') === '1'
          const imp = sessionStorage.getItem('admin_impersonation')
          if (imp && isImpersonated) {
            const { tenant_id } = JSON.parse(imp)
            if (tenant_id) {
              supabase.rpc('set_admin_tenant_override', { p_tenant_id: tenant_id })
                .then(() => { loadRole(session.user.email); loadBrandColor(); loadFirmBranding(); checkTenantStatus() })
              return
            }
          }
          // Normal login — wipe any leftover impersonation context
          if (_event === 'SIGNED_IN') {
            sessionStorage.removeItem('admin_impersonation')
          }
        } catch (_) {}
        loadRole(session.user.email); loadBrandColor(); loadFirmBranding(); checkTenantStatus()
        // Log login event
        if (_event === 'SIGNED_IN') {
          const name = session.user.user_metadata?.name || session.user.email?.split('@')[0] || 'Staff'
          import('../lib/activityLog').then(({ logActivity }) => {
            logActivity(supabase, {
              employeeName: name, employeeEmail: session.user.email,
              action: 'session_login', category: 'session',
              description: `${name} logged in`, meta: { event: _event }
            }).catch(() => {})
          })
        }
      },0)
    })
    return () => {authGateActive=false;listener.subscription.unsubscribe()}
  }, [])

  // Recover cleanly when Chrome wakes a backgrounded/idle tab. Browser timer
  // throttling can leave Auth looking signed-in while the underlying token or
  // Realtime websocket is stale. Revalidate the existing session and tenant,
  // then wake the shared Realtime client without reloading the current page.
  useEffect(() => {
    let cancelled = false

    async function recoverFromIdle(reason = 'focus') {
      if (!user?.email || cancelled || wakeInFlightRef.current) return

      const now = Date.now()
      const backgroundedMs = hiddenAtRef.current ? now - hiddenAtRef.current : 0

      // A normal Chrome tab switch must be completely non-destructive.
      // Do not re-read role/tenant/branding or dispatch a wake event for a
      // short background interval; those state writes can cause page-level
      // effects to refetch and overwrite in-progress form/note drafts.
      // Full recovery is reserved for a genuinely idle/sleeping tab.
      if ((reason === 'focus' || reason === 'visibility') && backgroundedMs > 0 && backgroundedMs < 60_000) {
        hiddenAtRef.current = 0
        try { supabase.realtime.connect() } catch (_) {}
        return
      }

      // focus + visibilitychange commonly fire together; coalesce them.
      if (now - lastWakeAtRef.current < 1500) return
      lastWakeAtRef.current = now
      wakeInFlightRef.current = true

      try {
        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession()
        if (sessionErr) throw sessionErr
        let session = sessionData?.session || null

        if (!session) {
          setUser(null)
          setRealtimeOk(false)
          return
        }

        // If the access token is already expired or close to expiry, refresh it
        // explicitly. Auto-refresh timers can be throttled while a tab sleeps.
        const expiresAtMs = Number(session.expires_at || 0) * 1000
        if (!expiresAtMs || expiresAtMs - Date.now() < 2 * 60 * 1000) {
          const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession()
          if (refreshErr) throw refreshErr
          session = refreshed?.session || session
        }

        if (!session?.user) {
          setUser(null)
          setRealtimeOk(false)
          return
        }

        setUser(session.user)

        // Re-establish the tenant-dependent state before page queries resume.
        await Promise.allSettled([
          loadRole(session.user.email),
          loadBrandColor(),
          loadFirmBranding(),
          checkTenantStatus(),
        ])

        // Do not tear down the shared Realtime socket on wake. Existing
        // channels are owned by their subscription effects; disconnecting the
        // socket here makes every channel emit CLOSED and can race their own
        // reconnect handlers, multiplying channels until the project limit is
        // reached. A normal connect() is idempotent and lets the client recover
        // the existing channel set without creating replacements.
        const recoveredBackgroundedMs = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : backgroundedMs
        try { supabase.realtime.connect() } catch (_) {}

        setRealtimeOk(true)
        window.dispatchEvent(new CustomEvent('taxres:wake', {
          detail: { reason, backgroundedMs: recoveredBackgroundedMs }
        }))
      } catch (e) {
        console.error('[idle-wake] recovery failed:', e?.message || e)
        setRealtimeOk(false)
        // Do not destroy a still-valid visible session because of a temporary
        // network failure. The next focus/visibility event retries recovery.
      } finally {
        wakeInFlightRef.current = false
        hiddenAtRef.current = 0
      }
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now()
        return
      }
      recoverFromIdle('visibility')
    }
    const onFocus = () => recoverFromIdle('focus')
    const onOnline = () => recoverFromIdle('online')

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
    }
  }, [user?.email])

  // ── Team Chat visual notifications ────────────────────────────────────
  // A DM's channel is 'dm_<recipient employee id>', so a direct message is
  // only ours when the channel carries our own employee id. Channel messages
  // notify everyone. Muted conversations are skipped, matching the mute
  // toggle already stored in chat_conv_prefs.
  const myEmpIdRef  = useRef(null)
  const [myTenantId, setMyTenantId] = useState(null)
  const [myEmpId, setMyEmpId] = useState(null)
  const myRealNameRef = useRef(null)
  const mutedRef    = useRef(new Set())

  useEffect(() => {
    if (!user?.email) return
    let cancelled = false
    // Real display name from employees, not Auth metadata — user_metadata.name
    // isn't reliably set, so this was silently falling back to the email's
    // local-part (e.g. "romy" instead of "Romy Cruz"), which broke both the
    // chat-mute lookup below (keyed by name) and the sender!==myName check in
    // the realtime handler (new-message sound never fired reliably).
    const fallbackName = user?.user_metadata?.name || user?.email?.split('@')[0] || 'You'
    ;(async () => {
      const { data: tenantId } = await supabase.rpc('current_tenant_id')
      if (cancelled) return
      setMyTenantId(tenantId || null)
      if (!tenantId) {
        setMyEmpId(null)
        myEmpIdRef.current = null
        return
      }
      const { data } = await supabase.from('employees')
        .select('id, name, tenant_id')
        .eq('tenant_id', tenantId)
        .eq('email', user.email)
        .maybeSingle()
      if (cancelled || !data) {
        setMyEmpId(null)
        myEmpIdRef.current = null
        return
      }
      myEmpIdRef.current = data.id
      setMyEmpId(data.id || null)
      myRealNameRef.current = data.name?.trim() || null
      // Re-run the mute-prefs load now that we may have a corrected name.
      supabase.from('chat_conv_prefs').select('conv_id, muted').eq('viewer_name', data.name?.trim() || fallbackName)
        .then(({ data: prefs }) => {
          if (cancelled || !prefs) return
          mutedRef.current = new Set(prefs.filter(r => r.muted).map(r => r.conv_id))
        })
    })()
    supabase.from('chat_conv_prefs').select('conv_id, muted').eq('viewer_name', fallbackName)
      .then(({ data }) => {
        if (cancelled || !data) return
        mutedRef.current = new Set(data.filter(r => r.muted).map(r => r.conv_id))
      })
    return () => { cancelled = true }
  }, [user?.email])

  function openChatConversation(channel) {
    // BrowserRouter picks up a pushState + popstate without a full reload.
    const base = '/'
    window.history.pushState({}, '', `${base}/chat?c=${encodeURIComponent(channel || '')}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  // Declared as a function so it hoists above the realtime effect, and it
  // drives the toast state directly — showToast is defined further down this
  // file, so calling it from here would hit the temporal dead zone.
  function notifyChatMessage(msg, myName) {
    if (!msg || msg.sender === myName) return
    const channel = msg.channel || ''
    // DMs now live in a symmetric channel 'dm_<a>__<b>'. A message is ours when
    // our own employee id is one of the two ids; the deep link opens the OTHER
    // person's roster entry (still keyed 'dm_<otherId>'). Legacy one-sided
    // 'dm_<recipient>' walls are still recognised for our own inbox.
    let deepLinkTarget = channel
    if (channel.startsWith('dm_')) {
      const me = myEmpIdRef.current ? String(myEmpIdRef.current) : null
      if (!me) return
      const parts = channel.slice(3).split('__')
      if (parts.length === 2) {
        if (!parts.includes(me)) return
        const otherId = parts.find(p => p !== me) || parts[0]
        deepLinkTarget = 'dm_' + otherId
      } else {
        if (channel !== 'dm_' + me) return
        deepLinkTarget = channel
      }
    }
    if (mutedRef.current.has(deepLinkTarget)) return
    // Already looking at chat? The page itself shows the message.
    if (window.location.pathname.includes('/chat') && document.visibilityState === 'visible') return

    const who  = msg.sender || 'Team Chat'
    const body = (msg.text || msg.attachment_name || 'Sent an attachment').slice(0, 140)

    if (document.visibilityState !== 'visible') {
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(`💬 ${who}`, {
          body,
          icon: '/icon-192.png',
          tag: `chat-${deepLinkTarget}`, // collapses a burst from one conversation
        })
        n.onclick = () => { window.focus(); openChatConversation(deepLinkTarget); n.close() }
      }
    } else {
      if (toastTimer.current) clearTimeout(toastTimer.current)
      setToast({ msg: `💬 ${who}: ${body}`, type: 'ok', show: true, onClick: () => openChatConversation(deepLinkTarget) })
      toastTimer.current = setTimeout(() => setToast(t => ({ ...t, show: false })), 6000)
    }
  }

  // Global notification delivery for central TaxRes-family offices.
  // Runtime notifications use Supabase Realtime only — never GitHub Actions.
  // Central TCR / CloudCPA / Centurion use ONE managed Realtime channel for
  // notification events. Nashville retains its existing paths unchanged.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    const pendingTimeouts = []
    const channelCleanups = []
    const host = window.location.hostname.toLowerCase()
    const isCentralNotificationRuntime = host !== 'nashville.taxrescrm.app'

    function openNotificationTarget(target) {
      if (!target) return
      window.history.pushState({}, '', target)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }

    function notifyAction({ title, body, target, tag, suppressPath = '' }) {
      const onSuppressedPage = suppressPath && window.location.pathname.startsWith(suppressPath)
      if (document.visibilityState !== 'visible') {
        if ('Notification' in window && Notification.permission === 'granted') {
          const n = new Notification(title, {
            body,
            icon: FIRM.logoUrl || '/icon-192.png',
            tag,
            requireInteraction: false,
          })
          n.onclick = () => {
            window.focus()
            openNotificationTarget(target)
            n.close()
          }
        }
        return
      }
      if (onSuppressedPage) return
      if (toastTimer.current) clearTimeout(toastTimer.current)
      setToast({
        msg: `${title}: ${body}`,
        type: 'ok',
        show: true,
        onClick: () => openNotificationTarget(target),
      })
      toastTimer.current = setTimeout(() => setToast(t => ({ ...t, show: false })), 7000)
    }

    function withReconnect(name, table, handler, event = 'INSERT') {
      let fallbackChannel = null
      let fallbackReconnectTimer = null

      async function disposeFallback() {
        const current = fallbackChannel
        fallbackChannel = null
        if (!current) return
        try { await supabase.removeChannel(current) } catch (_) {}
      }

      function scheduleFallbackReconnect() {
        if (cancelled || fallbackReconnectTimer) return
        fallbackReconnectTimer = setTimeout(async () => {
          fallbackReconnectTimer = null
          if (cancelled) return
          await disposeFallback()
          createFallback()
        }, 1500)
        pendingTimeouts.push(fallbackReconnectTimer)
      }

      function createFallback() {
        if (cancelled || fallbackChannel) return
        try {
          const ch = supabase.channel(name)
          fallbackChannel = ch
          ch.on('postgres_changes', { event, schema: 'public', table }, handler)
            .subscribe(status => {
              if (cancelled || fallbackChannel !== ch) return
              if (status === 'SUBSCRIBED') {
                setRealtimeOk(true)
                return
              }
              if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
                setRealtimeOk(false)
                scheduleFallbackReconnect()
              }
            })
        } catch (e) {
          setRealtimeOk(false)
          console.error(`[realtime] ${name} failed to subscribe:`, e?.message || e)
          scheduleFallbackReconnect()
        }
      }

      createFallback()

      const wake = () => {
        if (cancelled) return
        if (document.visibilityState === 'visible') scheduleFallbackReconnect()
      }
      const online = () => scheduleFallbackReconnect()
      document.addEventListener('visibilitychange', wake)
      window.addEventListener('focus', wake)
      window.addEventListener('online', online)

      return async () => {
        document.removeEventListener('visibilitychange', wake)
        window.removeEventListener('focus', wake)
        window.removeEventListener('online', online)
        if (fallbackReconnectTimer) {
          clearTimeout(fallbackReconnectTimer)
          fallbackReconnectTimer = null
        }
        await disposeFallback()
      }
    }

    // Preserve the existing Nashville notification subscriptions exactly.
    if (!isCentralNotificationRuntime) {
      channelCleanups.push(withReconnect('global-chat-notify', 'chat_messages', ({ new: msg }) => {
        // Read fresh at message-arrival time, not once at effect-mount — the
        // employees lookup that fills myRealNameRef resolves asynchronously,
        // so capturing myName once here risked a stale "romy" fallback baked
        // in for the whole channel's lifetime even after the real name loaded.
        const liveName = myRealNameRef.current || user?.user_metadata?.name || user?.email?.split('@')[0] || 'You'
        if (msg.huddle_id && msg.sender === '🔔 System') {
          // Huddle visual/browser notifications are handled by GlobalTeamChatNotifier
          // so the Join action carries the room id and we do not emit duplicates.
          playSound('huddle')
          return
        } else if (msg.sender === '🔔 System') {
          playSound('lead') // new lead / appointment / payment notifications from LeadFlow etc.
        } else if (msg.sender !== liveName) {
          playSound('message')
        }
        // Visual notification. Chat.jsx only mounts on /chat, so without this a rep
        // sitting on any other page never sees an incoming message.
        notifyChatMessage(msg, liveName)
      }))
  
      channelCleanups.push(withReconnect('global-email-notify', 'emails', ({ new: row }) => {
        if ((row.triage || 'Inbox') === 'Inbox' && row.status !== 'Sent') playSound('email')
      }))
  
      channelCleanups.push(withReconnect('global-sms-notify', 'sms_messages', ({ new: row }) => {
        if (row.direction === 'inbound') playSound('sms')
      }))
  
      channelCleanups.push(withReconnect('global-fax-notify', 'fax_logs', ({ new: row }) => {
        if (row.direction === 'inbound') playSound('fax')
      }))
  
      channelCleanups.push(withReconnect('global-voicemail-notify', 'voicemails', ({ new: row }) => {
        if (!row.is_read) playSound('voicemail')
      }))
  
      channelCleanups.push(withReconnect('global-task-notify', 'tasks', ({ new: row }) => {
        playSound('task')
      }))
  
      channelCleanups.push(withReconnect('global-esign-notify', 'esigns', ({ new: row }) => {
        if (row.status === 'Awaiting') playSound('esign')
      }))

      return () => {
        cancelled = true
        pendingTimeouts.forEach(t => clearTimeout(t))
        channelCleanups.forEach(cleanup => { try { cleanup() } catch (_) {} })
      }
    }

    // Central TaxRes-family offices use independent managed channels again.
    // One failed/stalled subscription must never take down every CRM alert.
    channelCleanups.push(withReconnect('central-chat-notify-'+user.id, 'chat_messages', ({ new: msg }) => {
      const liveName = myRealNameRef.current || user?.user_metadata?.name || user?.email?.split('@')[0] || 'You'
      if (!msg || msg.sender === liveName) return
      if (msg.huddle_id && msg.sender === '🔔 System') {
        playSound('huddle')
        window.dispatchEvent(new CustomEvent('taxres:huddle-invite', { detail: { msg } }))
        return
      }
      if (msg.sender === '🔔 System' && String(msg.text || '').startsWith('📅 New appointment booked online:')) return
      if (msg.sender === '🔔 System') playSound('lead')
      else playSound('message')
      notifyChatMessage(msg, liveName)
    }))

    channelCleanups.push(withReconnect('central-email-notify-'+user.id, 'emails', ({ new: row }) => {
      if ((row.triage || 'Inbox') !== 'Inbox' || row.status === 'Sent' || row.direction === 'outbound') return

      // Automated infrastructure/security mail should remain visible in Email
      // history, but it must never impersonate a client message by firing the
      // global "New Email" sound/toast/browser notification.
      const from = String(
        row.from_address || row.sender || row.clientName || row.clientname || row.recipient || ''
      ).trim().toLowerCase()
      const subject = String(row.subject || '').trim().toLowerCase()
      const automatedSender = [
        /(^|@)([^@.]+\.)*mimecastreport\.com$/,
        /(^|@)(mailer-daemon|postmaster)@?/,
      ].some(re => re.test(from))
      const automatedSubject = [
        /^report domain:/,
        /\bdmarc\b.*\breport\b/,
        /\baggregate report\b/,
        /\bdelivery status notification\b/,
        /\bundeliverable\b/,
        /\bmail delivery (subsystem|failed)\b/,
      ].some(re => re.test(subject))
      if (automatedSender || automatedSubject) return

      playSound('email')
      notifyAction({
        title: '📧 New Email',
        body: `${from || 'Unknown sender'} — ${row.subject || '(no subject)'}`,
        target: '/email',
        tag: `email-${row.id}`,
      })
    }))

    channelCleanups.push(withReconnect('central-task-notify-'+user.id, 'tasks', ({ new: row }) => {
      const assignee = String(row.assignedTo || row.assignedto || '').trim().toLowerCase()
      const liveName = String(myRealNameRef.current || user?.user_metadata?.name || user?.email?.split('@')[0] || '').trim().toLowerCase()
      const liveEmail = String(user?.email || '').trim().toLowerCase()
      if (!assignee || (assignee !== liveName && assignee !== liveEmail)) return
      playSound('task')
      notifyAction({
        title: '✅ New Task Assigned',
        body: `${row.title || 'New task'}${row.clientName ? ' · ' + row.clientName : ''}`,
        target: '/tasks',
        tag: `task-${row.id}`,
      })
    }))

    channelCleanups.push(withReconnect('central-calendar-notify-'+user.id, 'calevents', ({ new: row }) => {
      if (row.source !== 'booking_widget' && row.source !== 'online') return
      playSound('reminder')
      const who = row.clientName || row.title || 'New appointment'
      notifyAction({
        title: '📅 New Appointment Booked',
        body: `${who}${row.date ? ' · ' + row.date : ''}${row.time ? ' ' + row.time : ''}`,
        target: '/calendar',
        tag: `calendar-${row.id}`,
        suppressPath: '/calendar',
      })
    }))

    channelCleanups.push(withReconnect('central-sms-notify-'+user.id, 'sms_messages', ({ new: row }) => {
      if (row.direction !== 'inbound') return
      playSound('sms')
      notifyAction({
        title: '💬 New SMS',
        body: row.from_number || row.sender || row.phone || 'New inbound message',
        target: '/sms',
        tag: `sms-${row.id}`,
        suppressPath: '/sms',
      })
    }))

    channelCleanups.push(withReconnect('central-fax-notify-'+user.id, 'fax_logs', ({ new: row }) => {
      if (row.direction !== 'inbound') return
      playSound('fax')
      notifyAction({
        title: '📠 New Fax',
        body: row.from_number || row.sender || 'New inbound fax',
        target: '/fax',
        tag: `fax-${row.id}`,
        suppressPath: '/fax',
      })
    }))

    channelCleanups.push(withReconnect('central-voicemail-notify-'+user.id, 'voicemails', ({ new: row }) => {
      if (row.is_read) return
      playSound('voicemail')
      notifyAction({
        title: '📞 New Voicemail',
        body: row.from_number || row.caller || row.caller_name || 'New voicemail',
        target: '/dialer',
        tag: `voicemail-${row.id}`,
        suppressPath: '/dialer',
      })
    }))

    channelCleanups.push(withReconnect('central-esign-new-notify-'+user.id, 'esigns', ({ new: row }) => {
      if (row.status !== 'Awaiting') return
      playSound('esign')
      notifyAction({
        title: '✍️ E-Signature Sent',
        body: row.client_name || row.clientname || 'Signature request awaiting completion',
        target: '/esign',
        tag: `esign-awaiting-${row.id}`,
        suppressPath: '/esign',
      })
    }))

    channelCleanups.push(withReconnect('central-esign-signed-notify-'+user.id, 'esigns', ({ new: row }) => {
      if (row.status !== 'Signed') return
      playSound('esign')
      notifyAction({
        title: '✅ E-Signature Completed',
        body: row.client_name || row.clientname || 'Signed document received',
        target: '/esign',
        tag: `esign-signed-${row.id}`,
        suppressPath: '/esign',
      })
    }, 'UPDATE'))

    return () => {
      cancelled = true
      pendingTimeouts.forEach(t => clearTimeout(t))
      channelCleanups.forEach(cleanup => { try { cleanup() } catch (_) {} })
    }
  }, [user])

  // Appointment reminders — browser notification + sound ~30 min before a
  // scheduled appointment. notifiedIds lives outside the effect so it
  // persists across re-renders and doesn't re-fire the same notification.
  const REMINDER_MINUTES_BEFORE = 30
  const notifiedIdsRef = useRef(new Set())
  const snoozedIdsRef  = useRef({}) // id → snooze-until timestamp

  useEffect(() => {
    if (!user) return
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission()
    }

    async function checkUpcoming() {
      const now = new Date()
      const windowEnd = new Date(now.getTime() + REMINDER_MINUTES_BEFORE * 60000)
      const { data, error } = await supabase
        .from('calevents')
        .select('id, title, "clientName", date, time, "eventType"')
        .eq('status', 'scheduled')
        .eq('date', now.toISOString().slice(0, 10))
      if (error || !data) return
      for (const ev of data) {
        if (!ev.time || notifiedIdsRef.current.has(ev.id)) continue
        // Check snooze
        const snoozedUntil = snoozedIdsRef.current[ev.id]
        if (snoozedUntil && now < new Date(snoozedUntil)) continue
        const evTime = new Date(`${ev.date}T${ev.time}:00`)
        if (evTime < now || evTime > windowEnd) continue
        notifiedIdsRef.current.add(ev.id)
        playSound('reminder')
        const who  = ev.clientName || ev.title || 'Appointment'
        const type = ev.eventType ? ` — ${ev.eventType}` : ''
        // Format time in 12-hour
        const fmtTime = evTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
        if ('Notification' in window && Notification.permission === 'granted') {
          const notifIcon = FIRM.logoUrl || '/icon-192.png'
          const n = new Notification('📅 Upcoming Appointment', {
            body: `${who} at ${fmtTime}${type} (in ~${REMINDER_MINUTES_BEFORE} min)\nClick to snooze 10 min`,
            icon: notifIcon,
            tag: `appt-${ev.id}`, // prevents duplicate OS-level popups
            requireInteraction: false,
          })
          n.onclick = () => {
            // Snooze: allow re-notification in 10 minutes, reset the fired flag
            snoozedIdsRef.current[ev.id] = new Date(Date.now() + 10 * 60000).toISOString()
            notifiedIdsRef.current.delete(ev.id)
            n.close()
          }
        }
      }
    }

    checkUpcoming()
    const poll = setInterval(checkUpcoming, 60000)
    return () => clearInterval(poll)
  }, [user])

  // Check if the tenant account is suspended or cancelled — block login if so
  async function checkTenantStatus() {
    try {
      const { data: tenantId } = await supabase.rpc('current_tenant_id')
      if (!tenantId) return
      const { data } = await supabase
        .from('tenants')
        .select('status, firm_name, plan_tier')
        .eq('id', tenantId)
        .maybeSingle()
      if (!data) return
      if (data.plan_tier) setPlanTier(normalizePlanTier(data.plan_tier))
      const blocked = ['suspended', 'cancelled']
      if (blocked.includes(data.status)) {
        await supabase.auth.signOut({ scope: 'local' })
        // Show a clear message
        const msg = data.status === 'suspended'
          ? `Your account (${data.firm_name}) has been suspended. Please contact TaxRes CRM support at romy@taxrescrm.net.`
          : `Your account (${data.firm_name}) has been cancelled. Please contact TaxRes CRM support at romy@taxrescrm.net.`
        alert(msg)
        window.location.href = '/login'
      }
    } catch (_) {}
  }

  async function loadRole(email) {
    if (!email) return
    // Defense in depth: this runs for profile refresh and impersonation as well
    // as login. An aal1 session with a verified factor must never gain owner role.
    const {data:mfaLevel,error:mfaError}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if(mfaError || (mfaLevel?.nextLevel==='aal2' && mfaLevel?.currentLevel!=='aal2')){
      setRole('View Only');setPerms(null);setEmployeeName('')
      return
    }
    const normalizedEmail = String(email).trim().toLowerCase()

    // During impersonation, always Super Admin regardless of actual employee record
    const imp = getImpersonation()
    if (imp) {
      setRole('Super Admin')
      setPerms(null)
      setEmployeeName('Admin (Impersonating)')
      return
    }

    if (['romy@taxcasereview.org', 'romy@taxrescrm.net', 'romy@romylabs.com', 'info@romylabs.com'].includes(normalizedEmail)) {
      setRole('Super Admin')
      setPerms(null)
      setEmployeeName('')
      return
    }
    const { data: tenantId, error: tenantError } = await supabase.rpc('current_tenant_id')
    if (tenantError) {
      // A temporary RPC/network failure does not mean the user lost membership.
      // Keep their Auth session, but do not give access until office verification works.
      console.error('[auth] Could not verify office membership', tenantError)
      setRole('View Only')
      setEmployeeName('')
      setPerms(null)
      return
    }
    if (!tenantId) {
      await supabase.auth.signOut({ scope: 'local' })
      setUser(null)
      setRole('Tax Associate')
      setEmployeeName('')
      setPerms(null)
      alert('This account does not have an active TaxRes-family office in this CRM.')
      window.location.href = '/login'
      return
    }
    const { data, error: employeeError } = await supabase
      .from('employees')
      .select('name, access, status, perm_leads, perm_clients, perm_billing, perm_schedule, perm_documents, perm_reports, perm_hr, perm_settings, perm_comms, perm_irs')
      .eq('tenant_id', tenantId)
      .ilike('email', normalizedEmail)
      .maybeSingle()

    if (employeeError) {
      console.error('[auth] Could not verify employee access', employeeError)
      setRole('View Only')
      setEmployeeName('')
      setPerms(null)
      return
    }

    if (data) {
      if (String(data.status || 'Active').toLowerCase() !== 'active') {
        await supabase.auth.signOut({ scope: 'local' })
        setUser(null)
        setRole('Tax Associate')
        setEmployeeName('')
        setPerms(null)
        alert('Your employee profile is inactive. Please contact your office administrator.')
        window.location.href = '/login'
        return
      }
      setRole(data.access || 'Tax Associate')
      setEmployeeName(data.name || '')
      const hasCustomPerms = Object.keys(data).some(k => k.startsWith('perm_') && data[k] !== null)
      setPerms(hasCustomPerms ? data : null)
    } else {
      // Missing employee membership is never an Admin authorization fallback.
      await supabase.auth.signOut({ scope: 'local' })
      setUser(null)
      setRole('View Only')
      setEmployeeName('')
      setPerms(null)
      alert('No active employee profile was found for this CRM office. Contact your office administrator.')
      window.location.href = '/login'
    }
  }

  const can = useCallback((action, section) => {
    // Super Admin always yes
    if (role === 'Super Admin') return true

    // Dashboard/kiosk always visible
    if (section === 'dashboard' || section === 'kiosk') return true

    // If we have per-section perms, use them
    if (perms) {
      const col = SECTION_COLS[section]
      if (col && perms[col] !== null && perms[col] !== undefined) {
        const level = perms[col] // 0=none, 1=view, 2=edit, 3=full
        if (action === 'view') return level >= 1
        if (action === 'edit') return level >= 2
        return false
      }
    }

    // Fall back to role-based defaults
    const defaults = ROLE_DEFAULTS[role] || ROLE_DEFAULTS['Tax Associate']
    if (action === 'view') return defaults.canView.includes('*') || defaults.canView.includes(section)
    if (action === 'edit') return defaults.canEdit.includes('*') || defaults.canEdit.includes(section)
    return false
  }, [role, perms])

  const showToast = useCallback((msg, type = 'ok', onClick = null) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ msg, type, show: true, onClick })
    // Chat toasts hang around a little longer — they're meant to be clicked.
    const ms = onClick ? 6000 : 3000
    toastTimer.current = setTimeout(() => setToast(t => ({ ...t, show: false })), ms)
  }, [])

  const openModal  = useCallback((title, body) => setModal({ open: true, title, body }), [])
  const closeModal = useCallback(() => setModal({ open: false, title: '', body: null }), [])
  const login  = useCallback((u) => setUser(u), [])
  const logout = useCallback(async () => {
    clearFirmBrandingCache()
    await supabase.auth.signOut({ scope: 'local' })
    setUser(null)
    setRole('Tax Associate')
    setPerms(null)
    setEmployeeName('')
  }, [])

  return (
    <AppContext.Provider value={{
      user, login, logout, checking, realtimeOk,
      planTier,
      role, perms, can, employeeName,
      toast, showToast,
      modal, openModal, closeModal,
      searchQ, setSearchQ,
      leadWorkflowModel,
      mobileNavOpen, setMobileNavOpen,
      myTenantId, myEmpId,
    }}>
      {children}
    </AppContext.Provider>
  )
}

export const useApp = () => {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be inside AppProvider')
  return ctx
}

