import React from 'react'
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { Suspense, lazy, useEffect } from 'react'
import { AppProvider, useApp } from './context/AppContext'
import { CallProvider } from './context/CallContext'
import { GmailSyncProvider } from './context/GmailSyncContext'
import { ScreenShareProvider } from './context/ScreenShareContext'
import Sidebar  from './components/layout/Sidebar'
import AIAssistant from './components/AIAssistant'
import TopBar   from './components/layout/TopBar'
import GlobalTeamChatNotifier from './components/GlobalTeamChatNotifier'
import { Modal, Toast } from './components/ui'
import ActiveCallBar from './components/calling/ActiveCallBar'
import AIGovernmentCallNotifier from './components/calling/AIGovernmentCallNotifier'
import ImpersonationBanner from './components/ImpersonationBanner'
import EsignAuditBridge from './components/EsignAuditBridge'
import { ROUTE_PLAN_MINIMUM, planAtLeast, planLabel } from './lib/planTiers'
import { usesMobileParity } from './lib/mobileParityTenants'
import { useOfficeWorkspace } from './hooks/useOfficeDepartments'
import { isRouteInDepartments } from './lib/departmentWorkspaces'


const TAXRES_FAMILY_BUILD = __TAXRES_BUILD__
const LAZY_RETRY_PREFIX = 'tcr_lazy_retry:'

function isLazyChunkFailure(error) {
  const msg = String(error?.message || error || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk .* failed|error loading dynamically imported module/i.test(msg)
}

function lazyWithRecovery(name, importer) {
  return lazy(async () => {
    const key = LAZY_RETRY_PREFIX + name
    try {
      const mod = await importer()
      try { sessionStorage.removeItem(key) } catch (_) {}
      return mod
    } catch (error) {
      if (typeof window !== 'undefined' && isLazyChunkFailure(error)) {
        let retried = false
        try { retried = sessionStorage.getItem(key) === '1' } catch (_) {}
        if (!retried) {
          try { sessionStorage.setItem(key, '1') } catch (_) {}
          const url = new URL(window.location.href)
          url.searchParams.set('__tcr_refresh', Date.now().toString())
          window.location.replace(url.toString())
          return new Promise(() => {})
        }
        try { sessionStorage.removeItem(key) } catch (_) {}
      }
      throw error
    }
  })
}

function LinkedInCallbackBridge() {
  useEffect(() => {
    const destination = new URL('https://admin.romylabs.com/crm-admin/linkedin/callback')
    const incoming = new URLSearchParams(window.location.search)
    for (const key of ['code', 'state', 'error', 'error_description']) {
      const value = incoming.get(key)
      if (value) destination.searchParams.set(key, value)
    }
    if (incoming.get('code')) {
      destination.searchParams.set('oauth_redirect_uri', 'https://taxrescrm.app/crm-admin/linkedin/callback')
    }
    if (window.location.hostname.toLowerCase() === 'admin.romylabs.com') {
      // The popup may not have the authenticated Admin Portal session. Return
      // the short-lived code to its same-origin opener, which validates state
      // and performs the token exchange using its existing authenticated session.
      const payload = {
        type: 'romylabs-linkedin-oauth-code',
        code: incoming.get('code') || '',
        state: incoming.get('state') || '',
        error: incoming.get('error') || '',
        error_description: incoming.get('error_description') || '',
        oauth_redirect_uri: incoming.get('oauth_redirect_uri') || '',
      }
      const opener = window.opener
      if (opener && !opener.closed) {
        opener.postMessage(payload, window.location.origin)
      } else if (typeof BroadcastChannel !== 'undefined') {
        // LinkedIn's cross-origin COOP policy can sever window.opener. A
        // same-origin channel returns the code to the existing signed-in tab.
        const channel = new BroadcastChannel('romylabs-linkedin-oauth')
        channel.postMessage(payload)
        channel.close()
      } else {
        // Never exchange an OAuth code here without its originating state.
        return
      }
      window.close()
      return
    }
    window.location.replace(destination.toString())
  }, [])
  return <div role="status">Returning to RomyLabs LinkedIn authorization… If this window stays open, return to the Admin Portal and reconnect.</div>
}

function clearBuildRefreshMarker() {
  try {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('__tcr_refresh')) return
    url.searchParams.delete('__tcr_refresh')
    window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash)
  } catch (_) {}
}

clearBuildRefreshMarker()


class PageErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }
  componentDidCatch(error, info) {
    console.error('[PageErrorBoundary] Page crash:', error, info)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center',
          justifyContent:'center', height:'60vh', gap:16, color:'var(--t3)',
          textAlign:'center', padding:32 }}>
          <div style={{ fontSize:36 }}>⚠️</div>
          <div style={{ fontWeight:800, fontSize:18, color:'var(--tx)' }}>Something went wrong</div>
          <div style={{ fontSize:13, color:'var(--t2)', maxWidth:340, lineHeight:1.6 }}>
            {String(this.state.error?.message || this.state.error || 'Unknown error')}
          </div>
          <button className="btn pri" onClick={() => { this.setState({ hasError:false, error:null }); window.location.reload() }}
            style={{ padding:'8px 20px', marginTop:8 }}>Reload page</button>
        </div>
      )
    }
    return this.props.children
  }
}

// Public, unauthenticated entry points stay eager — loaded immediately on
// first paint with no extra network round-trip, since these are the very
// first thing a visitor (employee or client) sees.
import Login      from './pages/Login'
import MfaSecuritySettings from './components/settings/MfaSecuritySettings'
import FamilyPassword from './pages/FamilyPassword'
const Kiosk = lazyWithRecovery('Kiosk', () => import('./pages/Kiosk'))
const BookAppointment = lazyWithRecovery('BookAppointment', () => import('./pages/BookAppointment'))
const ManageBooking = lazyWithRecovery('ManageBooking', () => import('./pages/ManageBooking'))
const SignPage = lazyWithRecovery('SignPage', () => import('./pages/SignPage'))
const RomyLabsAgreementSign = lazyWithRecovery('RomyLabsAgreementSign', () => import('./pages/RomyLabsAgreementSign'))
const OfficeDocumentSign = lazyWithRecovery('OfficeDocumentSign', () => import('./pages/OfficeDocumentSign'))
const MeetingRoom = lazyWithRecovery('MeetingRoom', () => import('./pages/MeetingRoom'))
const ScreenShareJoin = lazyWithRecovery('ScreenShareJoin', () => import('./pages/ScreenShareJoin'))
const ScreenShareHost = lazyWithRecovery('ScreenShareHost', () => import('./pages/ScreenShareHost'))
const ClockIn = lazyWithRecovery('ClockIn', () => import('./pages/ClockIn'))
const EmployeePortal = lazyWithRecovery('EmployeePortal', () => import('./pages/EmployeePortal'))
const ClientPortal = lazyWithRecovery('ClientPortal', () => import('./pages/ClientPortal'))
const OrganizerPage = lazyWithRecovery('OrganizerPage', () => import('./pages/OrganizerPage'))
const FinancialIntakePage = lazyWithRecovery('FinancialIntakePage', () => import('./pages/FinancialIntakePage'))
const AuthCallback = lazyWithRecovery('AuthCallback', () => import('./pages/AuthCallback'))
const QuickBooksCallback  = lazyWithRecovery('QuickBooksCallback', () => import('./pages/QuickBooksCallback'))
const XeroCallback = lazyWithRecovery('XeroCallback', () => import('./pages/XeroCallback'))
const NewOffice = lazyWithRecovery('NewOffice', () => import('./pages/NewOffice'))
const AdminConsole = lazyWithRecovery('AdminConsole', () => import('./pages/AdminConsole'))
const ImpersonateGate = lazyWithRecovery('ImpersonateGate', () => import('./pages/ImpersonateGate'))
const AdminPortalGuard = lazyWithRecovery('AdminPortalGuard', () => import('./pages/AdminPortalGuard'))
const Training = lazyWithRecovery('TrainingHub', () => import('./pages/TrainingHub'))
const Manual   = lazyWithRecovery('Manual', () => import('./pages/Manual'))
const Support = lazyWithRecovery('Support', () => import('./pages/Support'))

// Everything behind login is lazy-loaded — each page's code only downloads
// when you actually navigate to it, instead of all ~30 pages loading upfront
// in one giant bundle. This is what was making the whole CRM feel slow.
const Dashboard     = lazyWithRecovery('Dashboard', () => import('./pages/Dashboard'))
const TimeOff       = lazyWithRecovery('TimeOff', () => import('./pages/TimeOff'))
const Leads         = lazyWithRecovery('Leads', () => import('./pages/Leads'))
const SharedSalesDeals = lazyWithRecovery('SharedSalesDeals', () => import('./pages/SharedSalesDeals'))
const SharedSalesBoard = lazyWithRecovery('SharedSalesBoard', () => import('./pages/SharedSalesBoard'))
const SharedSalesCommissions = lazyWithRecovery('SharedSalesCommissions', () => import('./pages/SharedSalesCommissions'))
const SharedSalesAdmin = lazyWithRecovery('SharedSalesAdmin', () => import('./pages/SharedSalesAdmin'))
const Clients       = lazyWithRecovery('Clients', () => import('./pages/Clients'))
const Cases         = lazyWithRecovery('Cases', () => import('./pages/Cases'))
const Tasks         = lazyWithRecovery('Tasks', () => import('./pages/Tasks'))
const Calendar      = lazyWithRecovery('Calendar', () => import('./pages/Calendar'))
const Transcripts   = lazyWithRecovery('Transcripts', () => import('./pages/Transcripts'))
const IRSPortal     = lazyWithRecovery('IRSPortal', () => import('./pages/IRSPortal'))
const IrsForms      = lazyWithRecovery('IrsForms', () => import('./pages/IrsForms'))
const StateForms    = lazyWithRecovery('StateForms', () => import('./pages/StateForms'))
const IrsReference  = lazyWithRecovery('IrsReference', () => import('./pages/IrsReference'))
const TaxReturns    = lazyWithRecovery('TaxReturns', () => import('./pages/TaxReturns'))
const Deadlines     = lazyWithRecovery('Deadlines', () => import('./pages/Deadlines'))
const Estimates     = lazyWithRecovery('Estimates', () => import('./pages/Estimates'))
const Invoices      = lazyWithRecovery('Invoices', () => import('./pages/Invoices'))
const Payments      = lazyWithRecovery('Payments', () => import('./pages/Payments'))
const AccountsReceivable = lazyWithRecovery('AccountsReceivable', () => import('./pages/AccountsReceivable'))
const Transactions = lazyWithRecovery('Transactions', () => import('./pages/Transactions'))
const Sms           = lazyWithRecovery('Sms', () => import('./pages/Sms'))
const Email         = lazyWithRecovery('Email', () => import('./pages/Email'))
const EmailBlast    = lazyWithRecovery('EmailBlast', () => import('./pages/EmailBlast'))
const Documents     = lazyWithRecovery('Documents', () => import('./pages/Documents'))
const PreparedFile  = lazyWithRecovery('PreparedFile', () => import('./pages/PreparedFile'))
const Esign         = lazyWithRecovery('TaxOfficeEsign', () => import('./pages/TaxOfficeEsign'))
const TimeClock     = lazyWithRecovery('TimeClock', () => import('./pages/TimeClock'))
const Payroll       = lazyWithRecovery('Payroll', () => import('./pages/Payroll'))
const Employees     = lazyWithRecovery('Employees', () => import('./pages/Employees'))
const ActivityReport= lazyWithRecovery('ActivityReport', () => import('./pages/ActivityReport'))
const Reports       = lazyWithRecovery('Reports', () => import('./pages/Reports'))
const Settings      = lazyWithRecovery('Settings', () => import('./pages/Settings'))
const Dialer        = lazyWithRecovery('Dialer', () => import('./pages/Dialer'))
const AIGovernmentCalls = lazyWithRecovery('AIGovernmentCalls', () => import('./pages/AIGovernmentCalls'))
const loadTeamChat = () => import('./pages/Chat')
const Chat = lazyWithRecovery('Chat', loadTeamChat)
const ClientVisitAudit = lazyWithRecovery('ClientVisitAudit', () => import('./pages/ClientVisitAudit'))
const Books         = lazyWithRecovery('Books', () => import('./pages/Books'))
const FormaCorp     = lazyWithRecovery('FormaCorp', () => import('./pages/FormaCorp'))
const Fax           = lazyWithRecovery('Fax', () => import('./pages/Fax'))
const Workflows     = lazyWithRecovery('Workflows', () => import('./pages/Workflows'))
const TimeEntry     = lazyWithRecovery('TimeEntry', () => import('./pages/TimeEntry'))
const SharedBookWIP = lazyWithRecovery('SharedBookWIP', () => import('./pages/SharedBookWIP'))

const style = document.createElement('style')
style.textContent = `@keyframes spin { to { transform: rotate(360deg) } }`
document.head.appendChild(style)

function RequireAuth({ children }) {
  const { user, checking } = useApp()
  if (checking) return null
  if (!user) return <Navigate to="/login" replace />
  return children
}

// Blocks a route by role permission OR plan tier
function Guard({ section, children }) {
  const { can, planTier, myTenantId } = useApp()
  const {departments:officeDepartments,hrFeatures} = useOfficeWorkspace(myTenantId)
  const routeAllowedByOffice = isRouteInDepartments(window.location.pathname,officeDepartments,hrFeatures)
  const requiredTier = ROUTE_PLAN_MINIMUM[section]
  const tierBlocked = requiredTier && !planAtLeast(planTier, requiredTier)
  if (!routeAllowedByOffice) {
    return <div role="status" style={{padding:32,color:'var(--t2)',maxWidth:480,margin:'10vh auto',textAlign:'center'}}>
      <div style={{fontSize:19,fontWeight:800,marginBottom:10}}>Not part of this office workspace</div>
      This department is not enabled for your office. Your existing records have not been deleted.
    </div>
  }
  if (tierBlocked) {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        height: '60vh', gap: 16, color: 'var(--t3)', textAlign: 'center', padding: 32
      }}>
        <div style={{ fontSize: 48 }}>⭐</div>
        <div style={{ fontWeight: 800, fontSize: 20, color:'var(--tx)' }}>
          {planLabel(requiredTier)} Plan Required
        </div>
        <div style={{ fontSize:14, color:'var(--t2)', maxWidth:340, lineHeight:1.6 }}>
          This feature requires the <strong>{planLabel(requiredTier)}</strong> plan.
          Contact <strong>romy@taxrescrm.net</strong> to upgrade.
        </div>
      </div>
    )
  }
  if (!can('view', section)) {
    return (
      <div style={{
        display:'flex', flexDirection:'column',
        alignItems:'center', justifyContent:'center',
        height:'60vh', gap:12, color:'var(--t3)'
      }}>
        <div style={{ fontSize:40 }}>🔒</div>
        <div style={{ fontWeight:700, fontSize:16, color:'var(--tx)' }}>Access Restricted</div>
        <div style={{ fontSize:13 }}>You don't have permission to view this page.</div>
        <div style={{ fontSize:12 }}>Contact Romy Cruz to request access.</div>
      </div>
    )
  }
  return children
}

// Staff entry is determined by the database's authenticated tenant and role.
// This permits Manager team-view without granting client/document edit rights.
function ScopedWorkGate({kind,children}) {
  const {user,myTenantId}=useApp()
  const [allowed,setAllowed]=React.useState(null)
  useEffect(()=>{
    let active=true
    setAllowed(null)
    if(!user?.id||!myTenantId)return()=>{active=false}
    const rpc=kind==='tasks'?'shared_task_can_enter':'shared_esign_can_enter'
    supabase.rpc(rpc).then(({data,error})=>{
      if(active)setAllowed(!error&&data===true)
    }).catch(()=>{if(active)setAllowed(false)})
    return()=>{active=false}
  },[user?.id,myTenantId,kind])
  if(allowed===null)return <p role="status" style={{padding:24}}>Verifying office access…</p>
  if(!allowed)return <p role="alert" style={{padding:24}}>Access restricted to authorized office staff.</p>
  return children
}

function Shell() {
  const { openModal, closeModal, realtimeOk, myTenantId, user, can, planTier } = useApp()
  const {departments:officeDepartments,hrFeatures} = useOfficeWorkspace(myTenantId)
  const navigate = useNavigate()
  const [showRealtimeWarning, setShowRealtimeWarning] = React.useState(false)
  const [floatingPanel, setFloatingPanel] = React.useState(null)
  const [chatUnread, setChatUnread] = React.useState(0)
  const location = useLocation()
  const chatAllowed = Boolean(user?.id && myTenantId && can('view', 'chat') && isRouteInDepartments('/chat', officeDepartments, hrFeatures) && (!ROUTE_PLAN_MINIMUM.chat || planAtLeast(planTier, ROUTE_PLAN_MINIMUM.chat)))
  const showChatLauncher = chatAllowed && location.pathname !== '/chat'
  const preloadChat = React.useCallback(() => { void loadTeamChat().catch(() => {}) }, [])
  useEffect(() => { setFloatingPanel(null) }, [location.pathname, user?.id, myTenantId])
  useEffect(() => {
    if (!showChatLauncher) return
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preloadChat, { timeout: 2500 })
      return () => window.cancelIdleCallback(id)
    }
  }, [showChatLauncher, preloadChat])
  useEffect(() => {
    if (!floatingPanel) return
    const close = event => { if (event.key === 'Escape') setFloatingPanel(null) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [floatingPanel])

  // Supabase Realtime may briefly emit CLOSED / TIMED_OUT / CHANNEL_ERROR while
  // the websocket reconnects. Do not present that transient churn as a CRM-wide
  // outage. Only show the banner if realtime remains degraded for 8 seconds.
  useEffect(() => {
    if (realtimeOk) {
      setShowRealtimeWarning(false)
      return
    }
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') setShowRealtimeWarning(true)
    }, 8000)
    return () => clearTimeout(timer)
  }, [realtimeOk])

  function handleNew() {
    openModal('Quick Add', (
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
        {[
          ['👤 Lead',    '/leads'],
          ['🏢 Client',  '/clients'],
          ['📁 Case',    '/cases'],
          ['✅ Task',    '/tasks'],
          ['📄 Invoice', '/invoices'],
          ['💰 Payment', '/payments'],
        ].filter(([,path]) => isRouteInDepartments(path,officeDepartments,hrFeatures)).map(([label, path]) => (
          <button key={label} onClick={() => { closeModal(); navigate(path) }} className="btn lg full" style={{ justifyContent:'flex-start', gap:10 }}>
            {label}
          </button>
        ))}
      </div>
    ))
  }

  return (
    <ScreenShareProvider>
    <CallProvider>
    <GmailSyncProvider>
    <div className={usesMobileParity(myTenantId) ? "app-shell tax-mobile-parity" : "app-shell"}>
      <GlobalTeamChatNotifier />
      <AIGovernmentCallNotifier />
      <Sidebar onChatUnreadChange={setChatUnread} chatPanelOpen={floatingPanel === 'chat' && showChatLauncher} />
      <div className="main-area">
        <TopBar onNew={handleNew} />
        <div className="page-content">
          <PageErrorBoundary>
          <Suspense fallback={
            <div style={{ display:'flex', alignItems:'center', justifyContent:'center', minHeight:'40vh', color:'var(--t3)', fontSize:13 }}>
              Loading…
            </div>
          }>
          <Routes>
            <Route path="/"            element={<Dashboard />} />
            <Route path="/leads/:id"    element={<Guard section="leads"><Leads /></Guard>} />
            <Route path="/leads"       element={<Guard section="leads"><Leads /></Guard>} />
            <Route path="/sales-deals" element={officeDepartments.includes('sales') ? <SharedSalesDeals /> : <Navigate to="/" replace />} />
            <Route path="/sales-board" element={officeDepartments.includes('sales') ? <SharedSalesBoard /> : <Navigate to="/" replace />} />
            <Route path="/sales-commissions" element={officeDepartments.includes('sales') ? <SharedSalesCommissions /> : <Navigate to="/" replace />} />
            <Route path="/sales-settings" element={officeDepartments.includes('sales') ? <SharedSalesAdmin /> : <Navigate to="/" replace />} />
            <Route path="/visit-audit" element={<ClientVisitAudit />} />
            <Route path="/clients"     element={<Guard section="clients"><Clients /></Guard>} />
            <Route path="/clients/:id" element={<Guard section="clients"><Clients /></Guard>} />
            <Route path="/cases"       element={<Guard section="cases"><Cases /></Guard>} />
            <Route path="/cases/:id"   element={<Guard section="cases"><Cases /></Guard>} />
            <Route path="/tasks"       element={<ScopedWorkGate kind="tasks"><Tasks /></ScopedWorkGate>} />
            <Route path="/calendar"    element={<Guard section="calendar"><Calendar /></Guard>} />
            <Route path="/transcripts" element={<Navigate to="/irsportal" replace />} />
            <Route path="/irsportal" element={<Guard section="transcripts"><IRSPortal /></Guard>} />
            <Route path="/irsforms"    element={<Guard section="irsforms"><IrsForms /></Guard>} />
            <Route path="/stateforms"  element={<Guard section="stateforms"><StateForms /></Guard>} />
            <Route path="/irsreference" element={<Guard section="irsreference"><IrsReference /></Guard>} />
            <Route path="/taxreturns"  element={<Guard section="taxreturns"><TaxReturns /></Guard>} />
            <Route path="/taxreturns/:id" element={<Guard section="taxreturns"><TaxReturns /></Guard>} />
            <Route path="/deadlines"   element={<Guard section="deadlines"><Deadlines /></Guard>} />
            <Route path="/estimates"   element={<Guard section="estimates"><Estimates /></Guard>} />
            <Route path="/invoices"    element={<Guard section="invoices"><Invoices /></Guard>} />
            <Route path="/payments"    element={<Guard section="payments"><Payments /></Guard>} />
            <Route path="/ar"          element={<Guard section="payments"><AccountsReceivable /></Guard>} />
            <Route path="/transactions" element={<Guard section="payments"><Transactions /></Guard>} />
            <Route path="/sms"         element={<Guard section="sms"><Sms /></Guard>} />
            <Route path="/email"       element={<Guard section="email"><Email /></Guard>} />
            <Route path="/email-blast" element={<Guard section="email"><EmailBlast /></Guard>} />
            <Route path="/documents"   element={<Guard section="documents"><Documents /></Guard>} />
            <Route path="/ai-intelligence" element={<PreparedFile />} />
            <Route path="/ai-intelligence/:clientId" element={<PreparedFile />} />
            <Route path="/ai-documents" element={<PreparedFile />} />
            <Route path="/ai-documents/:clientId" element={<PreparedFile />} />
            <Route path="/ai-file-review" element={<Navigate to="/ai-intelligence" replace />} />
            <Route path="/ai-file-review/:clientId" element={<Guard section="documents"><PreparedFile /></Guard>} />
            <Route path="/prepared-file/:clientId" element={<Guard section="documents"><PreparedFile /></Guard>} />
            <Route path="/esign"       element={<ScopedWorkGate kind="esign"><Esign /></ScopedWorkGate>} />
            <Route path="/kiosk"       element={<Kiosk />} />
            <Route path="/employee"    element={<EmployeePortal />} />
            <Route path="/timeclock"   element={<TimeClock />} />
            <Route path="/payroll"     element={<Guard section="payroll"><Payroll /></Guard>} />
            <Route path="/timeoff"     element={<Guard section="timeoff"><TimeOff /></Guard>} />
            <Route path="/employees"   element={<Guard section="employees"><Employees /></Guard>} />
            <Route path="/activity-report" element={<Guard section="employees"><ActivityReport /></Guard>} />
            <Route path="/reports"     element={<Guard section="reports"><Reports /></Guard>} />
            <Route path="/settings"    element={<Guard section="settings"><Settings /></Guard>} />
            <Route path="/dialer"      element={<Guard section="dialer"><Dialer /></Guard>} />
            <Route path="/ai-government-calls" element={<Guard section="dialer"><AIGovernmentCalls /></Guard>} />
            <Route path="/chat"        element={<Guard section="chat"><Chat /></Guard>} />
            <Route path="/books"       element={<Guard section="books"><Books /></Guard>} />
            <Route path="/formacorp"   element={<Guard section="formacorp"><FormaCorp /></Guard>} />
            <Route path="/fax"         element={<Guard section="fax"><Fax /></Guard>} />
            <Route path="/workflows"   element={<Guard section="workflows"><Workflows /></Guard>} />
            <Route path="/timeentry"   element={<Guard section="payments"><TimeEntry /></Guard>} />
            <Route path="/book-wip" element={<Guard section="books"><SharedBookWIP /></Guard>} />
            <Route path="/new-office"  element={<NewOffice />} />
            <Route path="/admin"       element={<AdminConsole />} />
            <Route path="/training"    element={<Training />} />
            <Route path="/manual"      element={<Manual />} />
            <Route path="/support"     element={<Support />} />
            <Route path="*"            element={<Navigate to="/" />} />
          </Routes>
          </Suspense>
          </PageErrorBoundary>
        </div>
      </div>
      {showRealtimeWarning && (
        <div style={{
          position:'fixed', bottom:0, left:0, right:0, zIndex:9999,
          background:'#f59e0b', color:'#1c1917', padding:'8px 16px',
          fontSize:12, fontWeight:700, textAlign:'center', display:'flex',
          alignItems:'center', justifyContent:'center', gap:8,
        }}>
          ⚠️ Connection interrupted — real-time updates paused. Reconnecting...
        </div>
      )}
      <ActiveCallBar />
      <Modal />
      <Toast />
      {showChatLauncher && <>
        <button type="button" className="shared-chat-launcher" aria-label={floatingPanel === 'chat' ? "Close Team Chat" : chatUnread ? `Team Chat, ${chatUnread} unread messages` : "Team Chat"} aria-expanded={floatingPanel === 'chat'} aria-controls="shared-chat-panel" onPointerEnter={preloadChat} onPointerDown={preloadChat} onFocus={preloadChat} onClick={() => setFloatingPanel(v => v === 'chat' ? null : 'chat')}>{floatingPanel === 'chat' ? '×' : '💬'}{chatUnread > 0 && <span className="shared-chat-unread" aria-hidden="true">{chatUnread > 99 ? "99+" : chatUnread}</span>}</button>
        {floatingPanel === 'chat' && <section id="shared-chat-panel" className="shared-chat-panel" role="dialog" aria-label="Team Chat">
          <header className="shared-chat-header"><strong>Team Chat</strong><div><button type="button" className="btn" onClick={() => { setFloatingPanel(null); navigate('/chat', { state: { chatReturn: { pathname: location.pathname, search: location.search, hash: location.hash } } }) }}>Full Page</button> <button type="button" className="btn" aria-label="Close Team Chat" onClick={() => setFloatingPanel(null)}>×</button></div></header>
          <div className="shared-chat-content"><PageErrorBoundary><Suspense fallback={<p role="status" style={{padding:20}}>Opening Team Chat…</p>}><Chat embedded key={user.id + ':' + myTenantId} /></Suspense></PageErrorBoundary></div>
        </section>}
      </>}
      <style>{`
        .shared-chat-launcher{position:fixed;right:24px;bottom:24px;width:56px;height:56px;border-radius:18px;border:1px solid var(--br);background:#2563eb;color:white;z-index:10000;font-size:23px;cursor:pointer;box-shadow:0 10px 30px #0004}
        .shared-chat-panel{position:fixed;right:24px;bottom:92px;width:min(1300px,calc(100vw - 48px));height:min(84dvh,calc(100dvh - 108px));display:flex;flex-direction:column;z-index:9999;background:var(--bg);color:var(--tx);border:1px solid var(--br);border-radius:16px;overflow:hidden;box-shadow:0 20px 60px #0005}
         .shared-chat-unread{position:absolute;right:-6px;top:-6px;min-width:22px;height:22px;padding:0 5px;display:grid;place-items:center;border:2px solid var(--bg);border-radius:999px;background:#dc2626;color:#fff;font-size:11px;font-weight:800;line-height:1;box-sizing:border-box}
        .shared-chat-panel{z-index:10001}.shared-chat-header{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;background:var(--nav);border-bottom:1px solid var(--br)}
        .shared-chat-content{position:relative;flex:1;min-height:0;overflow:hidden}
        @media(max-width:640px){.shared-chat-launcher{right:14px;bottom:calc(72px + env(safe-area-inset-bottom))}.shared-chat-panel{inset:0;width:100%;height:100dvh;border-radius:0;z-index:10001}}
      `}</style>
    </div>
    </GmailSyncProvider>
    </CallProvider>
      <AIAssistant externalOpen={floatingPanel === 'ai'} onExternalToggle={() => setFloatingPanel(v => v === 'ai' ? null : 'ai')} stacked={showChatLauncher} />
    </ScreenShareProvider>
  )
}

const ADMIN_EMAILS = new Set(['info@romylabs.com','romy@romylabs.com','romy@taxrescrm.net','romy@taxcasereview.org'])
const isPlatformOwner = (email) => ADMIN_EMAILS.has((email || '').toLowerCase())
const NASHVILLE_TENANT_ID = '489ace07-1a6b-4864-833a-4f8420568b40'
const NASHVILLE_LOGIN_URL = 'https://nashville.taxrescrm.app/login?switch=1'

function NashvilleCentralHostBoundary({ children }) {
  const { user } = useApp()
  const [checkingNashvilleBoundary, setCheckingNashvilleBoundary] = React.useState(true)
  const host = window.location.hostname.toLowerCase()
  const centralHost = host === 'taxrescrm.app' || host === 'www.taxrescrm.app'

  useEffect(() => {
    let cancelled = false
    if (!centralHost || !user?.email) {
      setCheckingNashvilleBoundary(false)
      return () => { cancelled = true }
    }
    ;(async () => {
      try {
        const { data, error } = await supabase
          .from('employees')
          .select('id')
          .eq('tenant_id', NASHVILLE_TENANT_ID)
          .eq('status', 'Active')
          .ilike('email', user.email)
          .limit(1)
        if (!cancelled && !error && Array.isArray(data) && data.length > 0) {
          try { await supabase.auth.signOut({ scope: 'local' }) } catch (_) {}
          window.location.replace(NASHVILLE_LOGIN_URL)
          return
        }
      } finally {
        if (!cancelled) setCheckingNashvilleBoundary(false)
      }
    })()
    return () => { cancelled = true }
  }, [centralHost, user?.email])

  if (checkingNashvilleBoundary) return null
  return children
}

// Renders the admin portal for the product owner, regular CRM for everyone else.
// When ?imp=1 is in the URL, we're in an impersonation session — skip the
// redirect to /crm-admin and render the CRM shell with the tenant override.
function AdminGate() {
  const { user } = useApp()
  const navigate = useNavigate()
  const isAdminHost = window.location.hostname.toLowerCase() === 'admin.romylabs.com'

  // Impersonation is intentional only when the current URL explicitly carries
  // the impersonation marker. A stale sessionStorage flag from a prior Jump In
  // must never strand a platform owner in the tenant CRM on admin.romylabs.com.
  const impParam = new URLSearchParams(window.location.search).get('imp')
  const hasExplicitImpersonationIntent = impParam === '1' || impParam === 'true'
  const storedImpersonation = !!sessionStorage.getItem('admin_impersonation')
  const isImpersonating = hasExplicitImpersonationIntent && storedImpersonation

  useEffect(() => {
    // Admin routing is host-scoped. Product hosts always remain normal CRMs.
    if (!isAdminHost) return

    // SECURITY BOUNDARY: admin.romylabs.com must never render a tenant/demo CRM
    // merely because the browser still has a valid non-owner Supabase session.
    // Purge that stale session and force the dedicated admin login instead.
    if (user && !isPlatformOwner(user.email)) {
      try { sessionStorage.removeItem('admin_impersonation') } catch (_) {}
      supabase.auth.signOut({ scope: 'local' }).finally(() => navigate('/login', { replace: true }))
      return
    }

    if (!isPlatformOwner(user?.email)) return

    // Clear stale Jump In state when the owner arrives normally at the admin host.
    if (!hasExplicitImpersonationIntent && storedImpersonation) {
      sessionStorage.removeItem('admin_impersonation')
      supabase.rpc('set_admin_tenant_override', { p_tenant_id: null }).catch(() => {})
    }

    if (!hasExplicitImpersonationIntent) {
      navigate('/crm-admin', { replace: true })
    }
  }, [user, isAdminHost, hasExplicitImpersonationIntent, storedImpersonation, navigate])

  // Nashville is no longer allowed to run from the central TaxRes host.
  if (!isAdminHost) return <NashvilleCentralHostBoundary><Shell /></NashvilleCentralHostBoundary>
  if (isImpersonating) return <Shell />
  if (isPlatformOwner(user?.email)) return null
  // Never expose a tenant/demo shell on the RomyLabs admin hostname.
  return null
}

function AuthRouter() {
  const { user, checking } = useApp()
  const path = window.location.pathname

  // HARD PUBLIC BOUNDARY: meeting tabs on admin.romylabs.com must never enter
  // AdminGate/RequireAuth. Render the meeting room immediately from the URL,
  // regardless of the owner's existing admin session.
  if (/^\/meet\/[^/]+/.test(path)) {
    return (
      <Suspense fallback={<div style={{minHeight:'100vh',background:'#080b14'}} />}>
        <MeetingRoom />
      </Suspense>
    )
  }

  // Public routes must render immediately — never block them on the auth check.
  // /book, /sign, /portal etc are anonymous; showing a spinner loses prospects.
  const publicPaths = ['/book', '/sign', '/agreement', '/office-sign', '/portal', '/clockin', '/kiosk', '/family-password',
    '/employee', '/meet', '/screenshare', '/screenshare-host', '/financial-intake', '/organizer']
  const isPublicPath = publicPaths.some(p => path.startsWith(p))

  if (checking && !isPublicPath) return (
    <div style={{ minHeight:'100vh', display:'flex', alignItems:'center', justifyContent:'center', background:'var(--bg)' }}>
      <div style={{ color:'var(--t3)', fontSize:13 }}>Loading…</div>
    </div>
  )

  // Kiosk and Employee Portal are public when opened directly without a CRM
  // session, but when an authenticated user clicks them in the sidebar they
  // must remain on the SAME outer wildcard route as every other CRM page.
  // Keeping all authenticated sidebar navigation on one route branch prevents
  // Shell/contexts from unmounting and remounting (the residual "almost like a
  // refresh" behavior users could still see after the earlier routing fix).
  const publicHrPage = !user && path === '/kiosk'
    ? <Kiosk />
    : !user && path === '/employee'
      ? <EmployeePortal />
      : null

  return (
    <Routes>
      <Route path="/impersonate" element={<ImpersonateGate />} />
      <Route path="/family-password" element={<FamilyPassword />} />
      <Route path="/account-security" element={<div style={{minHeight:'100vh',padding:24,background:'var(--bg)',color:'var(--tx)'}}><MfaSecuritySettings standalone /></div>} />
      <Route path="/login" element={
        user &&
        new URLSearchParams(window.location.search).get('switch') !== '1' &&
        new URLSearchParams(window.location.search).get('mfa') !== '1' &&
        (window.location.hostname.toLowerCase() !== 'admin.romylabs.com' || isPlatformOwner(user?.email))
          ? <Navigate to="/" replace />
          : <Login />
      } />
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="/auth/quickbooks-callback" element={<QuickBooksCallback />} />
      <Route path="/auth/xero-callback" element={<XeroCallback />} />
      <Route path="/book" element={<BookAppointment />} />
      <Route path="/book/manage/:token" element={<ManageBooking />} />
      <Route path="/clockin" element={<ClockIn />} />
      <Route path="/sign/:id" element={<PageErrorBoundary><><EsignAuditBridge/><SignPage/></></PageErrorBoundary>} />
      <Route path="/agreement/:token" element={<RomyLabsAgreementSign />} />
      <Route path="/office-sign/:token" element={<OfficeDocumentSign />} />
      <Route path="/meet/:id"          element={<MeetingRoom />} />
      <Route path="/screenshare"       element={<ScreenShareJoin />} />
      <Route path="/screenshare-host"  element={<ScreenShareHost />} />
      <Route path="/portal/:id" element={<ClientPortal />} />
      <Route path="/organizer/:id" element={<OrganizerPage />} />
      <Route path="/financial-intake/:id" element={<FinancialIntakePage />} />
      <Route path="/crm-admin/linkedin/callback" element={<LinkedInCallbackBridge />} />
      <Route path="/crm-admin/*" element={
        window.location.hostname.toLowerCase() === 'admin.romylabs.com' ? (
          <RequireAuth>
            <Suspense fallback={<div style={{minHeight:'100vh',background:'#0d0c1a'}}/>}>
              <AdminPortalGuard />
            </Suspense>
          </RequireAuth>
        ) : <Navigate to="/" replace />
      } />
      <Route path="*" element={publicHrPage || (
        <RequireAuth>
          {/* Owner routing is host-scoped: product hosts remain in CRM. */}
          <AdminGate />
        </RequireAuth>
      )} />
    </Routes>
  )
}

// Keep the existing route tree under one stable data-router root so useBlocker
// has its required context without remounting the authenticated shell.
const appRouter = createBrowserRouter([{ path: '*', element: <AuthRouter /> }], { basename: '/' })

export default function App() {
  // Proactively evict a stale long-lived SPA after a production release.
  // This prevents one TaxRes-family office from continuing to run an older
  // lazy page chunk (the Nashville FormaCorp mismatch exposed this).
  useEffect(() => {
    let stopped = false
    const check = async () => {
      try {
        const res = await fetch('/taxres-build.json?ts=' + Date.now(), { cache:'no-store' })
        if (!res.ok) return
        const remote = await res.json()
        if (!stopped && remote?.build && remote.build !== TAXRES_FAMILY_BUILD) {
          const url = new URL(window.location.href)
          url.searchParams.set('__taxres_build', String(remote.build))
          url.searchParams.set('__taxres_ts', String(Date.now()))
          window.location.replace(url.toString())
        }
      } catch (_) {}
    }
    // Check only when the SPA first mounts. Never force a production-build
    // refresh merely because the user switched Chrome tabs and came back:
    // that destroys unsaved notes/forms. A fresh navigation/reload will pick
    // up the new build safely before the user starts editing.
    check()
    return () => {
      stopped = true
    }
  }, [])

  // Auto-logout after 3.5 hours of inactivity — all employees
  useEffect(() => {
    const IDLE_MS = 3.5 * 60 * 60 * 1000
    let timer = null
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        await supabase.auth.signOut({ scope: 'local' })
        window.location.href = '/'
      }, IDLE_MS)
    }
    const events = ['mousedown','mousemove','keydown','scroll','touchstart','click']
    events.forEach(e => window.addEventListener(e, reset, { passive: true }))
    reset()
    return () => {
      clearTimeout(timer)
      events.forEach(e => window.removeEventListener(e, reset))
    }
  }, [])

  return (
    <AppProvider>
      <RouterProvider router={appRouter} />
    </AppProvider>
  )
}