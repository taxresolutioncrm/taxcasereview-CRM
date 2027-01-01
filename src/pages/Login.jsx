import { useState, useEffect, useRef } from 'react'
import { useApp } from '../context/AppContext'
import { supabase, SUPABASE_URL } from '../lib/supabase'
import { CENTURION_TENANT_ID, CENTURION_LOGO_DATA_URL, CENTURION_FAVICON_DATA_URL } from '../lib/centurionBrand'
import { SHARED_SAAS_PROJECT_HOST, CENTURION_CRM_HOST, centurionBackendMismatch as isCenturionBackendMismatch } from '../lib/sharedSaasRouting'

const ROMYLABS_OWNERS = ['romy@romylabs.com', 'info@romylabs.com', 'romy@taxrescrm.net', 'romy@taxcasereview.org']
const ROMYLABS_ADMIN_HOST = 'admin.romylabs.com'
const NASHVILLE_HOST = 'nashville.taxrescrm.app'
const NASHVILLE_LOGIN = 'https://nashville.taxrescrm.app/login?switch=1'
const CENTURION_LOGIN_DOMAIN = 'centurionfirm.com'
// The Centurion domain uses the shared SaaS Auth project (tenant TRC-004).
// Only verify the configured endpoint; tenant membership remains server-enforced.
const centurionBackendMismatch = () => isCenturionBackendMismatch(window.location.hostname, SUPABASE_URL)

const NASHVILLE_EXACT_EMAILS = new Set([
  'art@nationwideprofessionals.com',
  'tomas@nationwideprofessionals.com',
])
function isNashvilleIdentity(value) {
  const email = String(value || '').trim().toLowerCase()
  return email.endsWith('@nashvilletaxsolutions.com') || NASHVILLE_EXACT_EMAILS.has(email)
}
function isCenturionIdentity(value) {
  const email = String(value || '').trim().toLowerCase()
  return email.endsWith('@' + CENTURION_LOGIN_DOMAIN)
}
function isCentralTaxResHost() {
  // TaxRes, TCR, and Centurion share one SaaS authentication project.
  // Centurion retains its own branded login URL; Nashville remains separate.
  const host = window.location.hostname.toLowerCase()
  if (host === ROMYLABS_ADMIN_HOST || host === 'centurionfirm.taxrescrm.app') return false
  return host === 'taxrescrm.app' || host === 'www.taxrescrm.app'
    || new URL(SUPABASE_URL).hostname === SHARED_SAAS_PROJECT_HOST
}


function applyLoginBrowserBranding(branding, isAdminHost) {
  try {
    const favicon = document.getElementById('app-favicon') || document.querySelector('link[rel="icon"]')
    const apple = document.getElementById('app-apple-touch-icon') || document.querySelector('link[rel="apple-touch-icon"]')
    if (isAdminHost) {
      document.title = 'RomyLabs Admin'
      if (favicon) {
        favicon.setAttribute('type', 'image/svg+xml')
        favicon.setAttribute('href', '/romylabs-favicon.svg?v=20260830-3')
      }
      if (apple) apple.setAttribute('href', '/romylabs-favicon.svg?v=20260830-3')
      return
    }

    if (branding?.firm_name) {
      document.title = branding.firm_name + ' CRM'
      const href = branding.favicon_url || branding.logo_url || '/taxrescrm-favicon.png'
      if (favicon) {
        favicon.removeAttribute('type')
        favicon.setAttribute('href', href)
      }
      if (apple) apple.setAttribute('href', href)
      return
    }

    document.title = 'TaxRes CRM'
    if (favicon) {
      favicon.setAttribute('type', 'image/png')
      favicon.setAttribute('href', '/taxrescrm-favicon.png')
    }
    if (apple) apple.setAttribute('href', '/taxrescrm-favicon.png')
  } catch (_) {}
}

const AUTH_RETRY_DELAYS_MS = [0, 700, 1500, 2500]
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
function authErrorText(err) {
  if (!err) return ''
  if (typeof err === 'string') return err
  const message = typeof err.message === 'string' ? err.message.trim() : ''
  if (message && message !== '{}' && message !== '[object Object]') return message
  const code = typeof err.code === 'string' ? err.code.trim() : ''
  if (code) return code.replaceAll('_',' ')
  try {
    const serialized = JSON.stringify(err)
    if (serialized && serialized !== '{}') return serialized
  } catch (_) {}
  return 'Authentication service did not return a valid response.'
}
function isTransientAuthError(err) {
  const status = Number(err?.status || err?.statusCode || 0)
  const code = String(err?.code || '').toLowerCase()
  const msg = authErrorText(err).toLowerCase()
  return [500,502,503,504].includes(status)
    || ['request_timeout','unexpected_failure','temporarily_unavailable'].includes(code)
    || /timeout|timed out|context deadline|unexpected failure|failed to fetch|network|upstream|service unavailable/.test(msg)
}
async function signInWithRecovery(email, password, onRetry) {
  let lastError = null
  for (let attempt = 0; attempt < AUTH_RETRY_DELAYS_MS.length; attempt++) {
    const delay = AUTH_RETRY_DELAYS_MS[attempt]
    if (delay) {
      onRetry?.(attempt + 1)
      await sleep(delay)
    }
    const result = await supabase.auth.signInWithPassword({ email, password })
    if (!result.error) return result
    lastError = result.error
    if (!isTransientAuthError(result.error)) return result
  }
  return { data:null, error:lastError }
}


const COPY = {
  en: {
    eyebrow: 'TAX RESOLUTION MANAGEMENT',
    headline: 'Your entire tax resolution practice, in sync.',
    body: 'Leads, clients, cases, IRS workflows, documents and communications in one secure workspace.',
    secure: 'Secure practice access',
    heading: 'Welcome back',
    sub: 'Sign in to manage your tax resolution practice.',
    email: 'Email',
    password: 'Password',
    signIn: 'Sign In',
    signingIn: 'Signing in…',
    required: 'Email and password required',
    powered: 'Powered by TaxRes CRM',
    platform: 'RomyLabs Platform',
  },
  es: {
    eyebrow: 'GESTIÓN DE RESOLUCIÓN TRIBUTARIA',
    headline: 'Toda su práctica de resolución tributaria, en sincronía.',
    body: 'Prospectos, clientes, casos, procesos del IRS, documentos y comunicaciones en un solo espacio seguro.',
    secure: 'Acceso seguro para la práctica',
    heading: 'Bienvenido de nuevo',
    sub: 'Inicie sesión para administrar su práctica de resolución tributaria.',
    email: 'Correo electrónico',
    password: 'Contraseña',
    signIn: 'Iniciar sesión',
    signingIn: 'Iniciando sesión…',
    required: 'Correo electrónico y contraseña requeridos',
    powered: 'Desarrollado con TaxRes CRM',
    platform: 'Plataforma RomyLabs',
  },
}

const CSS = `
.tcr-login-page{min-height:100vh;display:flex;align-items:center;justify-content:center;background:#060F1C;padding:20px;font-family:-apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif}
.tcr-login-card2{display:flex;width:100%;max-width:920px;min-height:560px;border-radius:20px;overflow:hidden;box-shadow:0 32px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.06)}
.tcr-login-left2{flex:0 0 420px;background:linear-gradient(160deg,#0A1929 0%,#0D2140 55%,#0A2550 100%);display:flex;flex-direction:column;padding:52px 44px 40px;position:relative;overflow:hidden}
.tcr-login-left2:before{content:'';position:absolute;top:-80px;right:-80px;width:280px;height:280px;border-radius:50%;background:radial-gradient(circle,rgba(26,127,212,.18) 0%,transparent 70%);pointer-events:none}
.tcr-login-left2:after{content:'';position:absolute;bottom:-60px;left:-40px;width:200px;height:200px;border-radius:50%;background:radial-gradient(circle,rgba(26,127,212,.10) 0%,transparent 70%);pointer-events:none}
.tcr-login-logo2{height:48px;max-width:220px;object-fit:contain;display:block;margin-bottom:40px;position:relative;z-index:1}
.tcr-centurion-logo2{width:280px;max-width:100%;height:68px;display:block;margin-bottom:20px;position:relative;z-index:1}
.tcr-login-copy2{position:relative;z-index:1;display:flex;flex-direction:column;flex:1}
.tcr-login-eyebrow2{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#1A7FD4;margin-bottom:12px}
.tcr-login-title2{font-size:28px;font-weight:800;color:#F0F6FF;line-height:1.18;margin:0 0 18px;letter-spacing:-.01em}
.tcr-login-divider2{width:36px;height:2px;background:linear-gradient(90deg,#1A7FD4,transparent);border-radius:2px;margin:10px 0 28px}
.tcr-login-body2{font-size:14px;color:#8BA8C4;line-height:1.7;margin:0;max-width:330px}
.tcr-login-secure2{display:flex;align-items:center;gap:8px;margin-top:auto;padding-top:32px;font-size:11.5px;color:#8BA8C4;font-weight:500}
.tcr-login-dot2{width:7px;height:7px;border-radius:50%;background:#22d3a5;box-shadow:0 0 6px rgba(34,211,165,.5)}
.tcr-login-right2{flex:1;background:#fff;display:flex;flex-direction:column;justify-content:center;padding:52px 48px;position:relative}
.tcr-login-lang2{position:absolute;top:24px;right:28px;display:flex;gap:2px;background:#E8EDF2;border-radius:8px;padding:3px}
.tcr-login-lang2 button{font-size:11px;font-weight:700;color:#8A9BAC;background:transparent;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font-family:inherit}
.tcr-login-lang2 button.active{background:#fff;color:#1A2A3A;box-shadow:0 1px 4px rgba(0,0,0,.10)}
.tcr-login-form2{width:100%;max-width:380px;margin:0 auto}
.tcr-login-form2 h2{font-size:24px;font-weight:800;color:#0A1929;margin:0 0 6px;letter-spacing:-.01em}
.tcr-login-sub2{font-size:13.5px;color:#64748B;margin:0 0 32px;line-height:1.5}
.tcr-login-error2{background:#FEF2F2;border:1.5px solid #FECACA;border-radius:10px;padding:10px 14px;font-size:13px;color:#DC2626;margin-bottom:20px;line-height:1.4}
.tcr-login-field2{margin-bottom:18px}
.tcr-login-field2 label{display:block;font-size:12px;font-weight:600;color:#334155;margin-bottom:5px}
.tcr-login-field2 input{width:100%;padding:11px 14px;font-size:14px;border:1.5px solid #E2E8F0;border-radius:10px;background:#F8FAFC;color:#0F172A;outline:none;box-sizing:border-box;transition:border-color .15s,box-shadow .15s,background .15s;font-family:inherit}
.tcr-login-field2 input:focus{border-color:#1A7FD4;box-shadow:0 0 0 3px rgba(26,127,212,.12);background:#fff}
.tcr-password-wrap2{position:relative}
.tcr-password-wrap2 input{padding-right:44px}
.tcr-password-eye2{position:absolute;right:10px;top:50%;transform:translateY(-50%);width:30px;height:30px;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:#64748B;cursor:pointer;border-radius:7px;padding:0}
.tcr-password-eye2:hover{background:#EEF4FA;color:#1A7FD4}
.tcr-password-eye2:focus-visible{outline:2px solid #1A7FD4;outline-offset:1px}
.tcr-password-eye2 svg{width:18px;height:18px;display:block}
.tcr-login-btn2{width:100%;padding:13px;font-size:14.5px;font-weight:700;background:#1A7FD4;color:#fff;border:0;border-radius:10px;cursor:pointer;margin-top:8px;transition:background .15s,transform .1s,box-shadow .15s;font-family:inherit;box-shadow:0 4px 14px rgba(26,127,212,.35)}
.tcr-login-btn2:hover:not(:disabled){background:#1567B8;box-shadow:0 6px 18px rgba(26,127,212,.45)}
.tcr-login-btn2:active:not(:disabled){transform:translateY(1px)}
.tcr-login-btn2:disabled{opacity:.65;cursor:not-allowed;box-shadow:none}
.tcr-login-footer2{margin-top:28px;font-size:11px;color:#94A3B8;text-align:center}
@media(max-width:700px){.tcr-login-card2{flex-direction:column;min-height:unset}.tcr-login-left2{flex:auto;padding:32px 28px 28px}.tcr-login-logo2{height:38px;margin-bottom:26px}.tcr-login-title2{font-size:23px}.tcr-login-body2{display:none}.tcr-login-secure2{padding-top:20px}.tcr-login-right2{padding:52px 28px 38px}.tcr-login-form2{max-width:none}}
@media(max-width:400px){.tcr-login-page{padding:12px}.tcr-login-left2{padding:24px 20px 22px}.tcr-login-right2{padding:52px 20px 30px}}
`

export default function Login() {
  const { login, showToast, checking } = useApp()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [loginStatus, setLoginStatus] = useState('')
  const [mfaPending,setMfaPending] = useState(null)
  const [mfaCode,setMfaCode] = useState('')
  const [mfaBusy,setMfaBusy] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [branding, setBranding] = useState(null)
  const [lang, setLang] = useState('en')
  const debounceRef = useRef(null)
  const emailInputRef = useRef(null)
  const isAdminHost = window.location.hostname.toLowerCase() === ROMYLABS_ADMIN_HOST
  const isCenturionHost = window.location.hostname.toLowerCase() === CENTURION_CRM_HOST
  const t = COPY[lang]

  useEffect(() => {
    const switchRequested = new URLSearchParams(window.location.search).get('switch') === '1'
    if (!switchRequested || isAdminHost) return
    let cancelled = false
    ;(async () => {
      try {
        await supabase.auth.signOut({ scope: 'local' })
        if (!cancelled) window.history.replaceState({}, '', '/login')
      } catch (_) {}
    })()
    return () => { cancelled = true }
  }, [isAdminHost])

  useEffect(() => {
    if (document.getElementById('tcr-login-bilingual-css')) return
    const style = document.createElement('style')
    style.id = 'tcr-login-bilingual-css'
    style.textContent = CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  useEffect(() => {
    // Password managers/browser autofill can populate a controlled email input
    // without firing React's onChange. Mirror the real DOM value so pre-auth
    // tenant branding still resolves immediately for saved Centurion logins.
    const syncAutofilledEmail = () => {
      const actual = emailInputRef.current?.value || ''
      setEmail(current => actual && actual !== current ? actual : current)
    }
    syncAutofilledEmail()
    const timer = window.setInterval(syncAutofilledEmail, 250)
    const onPageShow = () => syncAutofilledEmail()
    const onVisibility = () => { if (!document.hidden) syncAutofilledEmail() }
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('focus', onPageShow)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('focus', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    // Branding follows the host/tenant, not the privilege level of the email.
    // Resolve tenant identity before authentication so an office login never
    // presents another firm's logo, browser title, or favicon.
    if (isAdminHost) {
      const adminBranding = {
        firm_name: 'RomyLabs',
        logo_url: '/romylabs-logo.png',
        favicon_url: '/romylabs-favicon.svg?v=20260830-3',
        sub: 'Platform Administration'
      }
      setBranding(adminBranding)
      applyLoginBrowserBranding(adminBranding, true)
      return
    }

    // The Centurion hostname is a first-class branded entrypoint to the
    // shared SaaS application; its identity must not depend on email autofill.
    const domain = email.split('@')[1]?.trim().toLowerCase()
    if (isCenturionHost || domain === CENTURION_LOGIN_DOMAIN || isCenturionIdentity(email)) {
      const centurionBranding = {
        firm_name: 'Centurion Firm',
        logo_url: CENTURION_LOGO_DATA_URL,
        favicon_url: CENTURION_FAVICON_DATA_URL,
        sub: 'Strategic Tax Solutions for the Innovators and Operators of Tomorrow'
      }
      setBranding(centurionBranding)
      applyLoginBrowserBranding(centurionBranding, false)
      return
    }

    if (!domain || !domain.includes('.')) {
      setBranding(null)
      applyLoginBrowserBranding(null, false)
      return
    }

    clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      try {
        const { data } = await supabase.rpc('get_branding_by_email_domain', { p_domain: domain })
        if (data && data.firm_name) {
          const isCenturion = data.tenant_id === CENTURION_TENANT_ID
          const resolved = {
            firm_name: data.firm_name,
            logo_url: isCenturion ? CENTURION_LOGO_DATA_URL : (data.logo_url || data.favicon_url || null),
            favicon_url: isCenturion ? CENTURION_FAVICON_DATA_URL : (data.favicon_url || data.logo_url || null),
            sub: data.sub || 'IRS Resolution Platform'
          }
          setBranding(resolved)
          applyLoginBrowserBranding(resolved, false)
        } else {
          setBranding(null)
          applyLoginBrowserBranding(null, false)
        }
      } catch (_) {
        setBranding(null)
        applyLoginBrowserBranding(null, false)
      }
    }, 400)
    return () => clearTimeout(debounceRef.current)
  }, [email, isAdminHost, isCenturionHost])

  async function sendPasswordReset() {
    const target = email.trim()
    if (centurionBackendMismatch()) {
      setError('Centurion login must use the TaxRes/TCR/Centurion shared SaaS project. Please contact the CRM administrator.')
      return
    }
    if (!target) { setError(lang === 'es' ? 'Ingrese su correo electrónico primero' : 'Enter your email address first'); return }
    if (!isAdminHost && isCentralTaxResHost() && isNashvilleIdentity(target)) {
      window.location.replace(NASHVILLE_LOGIN)
      return
    }
    setResetting(true); setError(''); setResetSent(false)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(target, {
        redirectTo: window.location.origin + '/'
      })
      if (error) { setError(authErrorText(error)); return }
      setResetSent(true)
    } catch (err) {
      setError(authErrorText(err))
    } finally {
      setResetting(false)
    }
  }

  async function finishSignedInLogin(user) {
    const signedInEmail = user?.email?.toLowerCase() || ''
    const isAdminLogin = isAdminHost && ROMYLABS_OWNERS.includes(signedInEmail)
    if (isAdminLogin) {
      try { sessionStorage.removeItem('admin_impersonation') } catch (_) {}
      try { await supabase.rpc('set_admin_tenant_override', { p_tenant_id: null }) } catch (_) {}
    }
    login(user)
    showToast(lang === 'es' ? '¡Bienvenido de nuevo!' : 'Welcome back!')
    if (isAdminLogin) window.location.href = '/crm-admin'
  }

  async function loadMfaChallenge(user) {
    const {data:factors,error}=await supabase.auth.mfa.listFactors()
    if(error)throw error
    const factor=(factors?.totp||[]).find(x=>x.status==='verified')
    if(!factor?.id)throw new Error('Your MFA authenticator is unavailable. Contact the administrator to recover access.')
    setMfaPending({factorId:factor.id,user})
    setMfaCode('')
    setPassword('')
  }

  useEffect(()=>{
    if(new URLSearchParams(window.location.search).get('mfa')!=='1')return
    let active=true
    ;(async()=>{
      const {data:session}=await supabase.auth.getSession()
      if(!session?.session?.user||!active)return
      const {data:assurance,error}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if(error)throw error
      if(assurance?.nextLevel==='aal2' && assurance?.currentLevel!=='aal2') await loadMfaChallenge(session.session.user)
    })().catch(err=>{if(active)setError(err.message||'MFA setup could not be loaded')})
    return()=>{active=false}
  },[])

  async function verifyMfa(e) {
    e.preventDefault()
    if(!mfaPending||!/^\\d{6}$/.test(mfaCode))return
    setMfaBusy(true);setError('')
    try {
      const {error}=await supabase.auth.mfa.challengeAndVerify({factorId:mfaPending.factorId,code:mfaCode})
      if(error)throw error
      const {data:assurance,error:levelError}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if(levelError || assurance?.currentLevel!=='aal2')throw levelError||new Error('The second-factor verification did not finish.')
      const user=mfaPending.user
      setMfaPending(null);setMfaCode('')
      await finishSignedInLogin(user)
    }catch(err){setError(err.message||'Invalid verification code')}
    finally{setMfaBusy(false)}
  }

  async function cancelMfa(){
    setMfaPending(null);setMfaCode('');setError('')
    try {await supabase.auth.signOut({ scope: 'local' })} catch (_) {}
    window.history.replaceState({},'', '/login')
  }

  async function submit(e) {
    e.preventDefault()
    // AppContext performs the initial Supabase session check on page load.
    // Do not race that request with the first password sign-in; doing so can
    // make the first click fail while the identical second click succeeds.
    if (checking) {
      setLoginStatus(lang === 'es' ? 'Preparando el acceso seguro…' : 'Preparing secure sign-in…')
      return
    }
    if (!email || !password) return setError(t.required)
    if (centurionBackendMismatch()) {
      setError('Centurion login must use the TaxRes/TCR/Centurion shared SaaS project. Please contact the CRM administrator.')
      return
    }
    if (!isAdminHost && isCentralTaxResHost() && isNashvilleIdentity(email)) {
      window.location.replace(NASHVILLE_LOGIN)
      return
    }
    // Centurion and TaxRes share Supabase Auth. Do not navigate away for
    // Centurion staff: authenticate here and let server-side membership/RLS
    // resolve the correct office. Nashville alone retains a separate host.
    setLoading(true)
    setLoginStatus('')
    setError('')
    try {
      const { data, error } = await signInWithRecovery(email.trim(), password, attempt => {
        setLoginStatus(lang === 'es'
          ? `El servicio de acceso tardó demasiado. Reintentando automáticamente… (${attempt}/4)`
          : `Sign-in service timed out. Retrying automatically… (${attempt}/4)`)
      })
      if (error) throw error

      const signedInEmail = data.user?.email?.toLowerCase() || ''
      const ownerLogin = ROMYLABS_OWNERS.includes(signedInEmail)

      // SECURITY BOUNDARY: admin.romylabs.com accepts platform-owner sessions
      // only. Never allow a valid tenant/demo credential to become app state on
      // the Admin Portal, even if a mobile browser autofills it.
      if (isAdminHost && !ownerLogin) {
        try { sessionStorage.removeItem('admin_impersonation') } catch (_) {}
        await supabase.auth.signOut({ scope: 'local' })
        setPassword('')
        setError('RomyLabs Admin access only. Use an authorized RomyLabs owner account.')
        return
      }

      const {data:assurance,error:assuranceError}=await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if(assuranceError)throw assuranceError
      if(assurance?.nextLevel==='aal2' && assurance?.currentLevel!=='aal2'){
        await loadMfaChallenge(data.user)
        return
      }
      await finishSignedInLogin(data.user)
    } catch (err) {
      const transient = isTransientAuthError(err)
      setError(transient
        ? (lang === 'es'
          ? 'El servicio de acceso está tardando demasiado. No se cambió su contraseña. Intente nuevamente en unos segundos.'
          : 'The sign-in service is timing out. Your password was not changed. Please try again in a few seconds.')
        : authErrorText(err))
    } finally {
      setLoginStatus('')
      setLoading(false)
    }
  }

  const firmName = branding?.firm_name || (isAdminHost ? 'RomyLabs' : 'TaxRes CRM')
  const logoUrl = branding?.logo_url || (isAdminHost ? '/romylabs-logo.png' : '/taxrescrm-logo.png')
  const isCenturionBrand = isCenturionHost
    || branding?.firm_name === 'Centurion Firm'
    || isCenturionIdentity(email)
    || isCenturionIdentity(emailInputRef.current?.value)

  return (
    <div className="tcr-login-page">
      <div className="tcr-login-card2">
        <div className="tcr-login-left2">
          {isCenturionBrand ? (
            <svg className="tcr-centurion-logo2" viewBox="0 0 280 68" role="img" aria-label="Centurion Firm">
              <rect width="280" height="68" fill="#0C1F35" />
              <g fill="none" stroke="#D7A75E" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 10 31 5l13 5v17c0 10-5.8 18.2-13 23-7.2-4.8-13-13-13-23Z" />
                <path d="M23 14.5 31 11l8 3.5v12.2c0 6.8-3.5 12.4-8 16-4.5-3.6-8-9.2-8-16Z" />
                <path d="M35.5 20.5a8 8 0 1 0 0 11" />
              </g>
              <text x="56" y="37" fill="#D7A75E" fontFamily="Arial, Helvetica, sans-serif" fontSize="24" fontWeight="700" letterSpacing="7">CENTURION</text>
            </svg>
          ) : (
            <img src={logoUrl} alt={firmName} className="tcr-login-logo2" onError={e => { e.target.style.display = 'none' }} />
          )}
          <div className="tcr-login-copy2">
            <div className="tcr-login-eyebrow2">{t.eyebrow}</div>
            <h1 className="tcr-login-title2">{t.headline}</h1>
            <div className="tcr-login-divider2" />
            <p className="tcr-login-body2">{t.body}</p>
            <div className="tcr-login-secure2"><span className="tcr-login-dot2" />{t.secure}</div>
          </div>
        </div>

        <div className="tcr-login-right2">
          <div className="tcr-login-lang2" role="group" aria-label="Language">
            <button type="button" className={lang === 'en' ? 'active' : ''} onClick={() => { setLang('en'); setError('') }}>EN</button>
            <button type="button" className={lang === 'es' ? 'active' : ''} onClick={() => { setLang('es'); setError('') }}>ES</button>
          </div>

          <div className="tcr-login-form2">
            <h2>{t.heading}</h2>
            <p className="tcr-login-sub2">{t.sub}</p>
            {error && <div className="tcr-login-error2">{error}</div>}

            {mfaPending ? <form onSubmit={verifyMfa} noValidate>
              <p style={{fontSize:13,color:'#334155',lineHeight:1.6}}>Your account requires the six-digit code from your authenticator app.</p>
              <div className="tcr-login-field2"><label htmlFor="tcr-mfa-code">Authenticator code</label>
                <input id="tcr-mfa-code" type="text" inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={e=>setMfaCode(e.target.value.replace(/\\D/g,'').slice(0,6))} maxLength={6} autoFocus />
              </div>
              <button type="submit" disabled={mfaBusy||mfaCode.length!==6} className="tcr-login-btn2">{mfaBusy?'Verifying…':'Verify authenticator'}</button>
              <button type="button" onClick={cancelMfa} style={{marginTop:12,border:0,background:'transparent',color:'#1A7FD4',cursor:'pointer'}}>Use a different account</button>
            </form> : <form onSubmit={submit} noValidate>
              <div className="tcr-login-field2">
                <label htmlFor="tcr-email">{t.email}</label>
                <input ref={emailInputRef} id="tcr-email" type="email" value={email} onInput={e => setEmail(e.currentTarget.value)} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" autoFocus />
              </div>
              <div className="tcr-login-field2">
                <label htmlFor="tcr-password">{t.password}</label>
                <div className="tcr-password-wrap2">
                  <input id="tcr-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" />
                  <button type="button" className="tcr-password-eye2" onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>
                    {showPassword ? (
                      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 4.2A10.6 10.6 0 0 1 12 4c5.5 0 9.5 5 9.5 5a15.8 15.8 0 0 1-3.1 3.7"/><path d="M6.2 6.2C4 7.7 2.5 10 2.5 10S6.5 16 12 16c1 0 2-.2 2.9-.5"/></svg>
                    ) : (
                      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 12S6.5 6 12 6s9.5 6 9.5 6-4 6-9.5 6S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.5"/></svg>
                    )}
                  </button>
                </div>
              </div>
              <div style={{display:'flex',justifyContent:'flex-end',marginTop:-10,marginBottom:12}}>
                <button type="button" onClick={sendPasswordReset} disabled={resetting}
                  style={{border:0,background:'transparent',color:'#1A7FD4',fontSize:12,fontWeight:700,cursor:'pointer',padding:0}}>
                  {resetting ? (lang==='es'?'Enviando…':'Sending…') : (lang==='es'?'¿Olvidó su contraseña?':'Forgot password?')}
                </button>
              </div>
              {loginStatus && <div style={{fontSize:12,color:'#92400e',background:'#fffbeb',border:'1px solid #fde68a',borderRadius:8,padding:'9px 12px',marginBottom:12}}>{loginStatus}</div>}
              {resetSent && <div style={{fontSize:12,color:'#047857',background:'#ecfdf5',border:'1px solid #a7f3d0',borderRadius:8,padding:'9px 12px',marginBottom:12}}>
                {lang==='es'?'Enlace de restablecimiento enviado. Revise su correo.':'Password reset link sent. Check your email.'}
              </div>}
              <button type="submit" disabled={loading || checking} className="tcr-login-btn2">{checking ? (lang === 'es' ? 'Preparando…' : 'Preparing…') : loading ? t.signingIn : t.signIn}</button>
            </form>}

            <div className="tcr-login-footer2">{isAdminHost ? t.platform : t.powered}</div>
          </div>
        </div>
      </div>
    </div>
  )
}
