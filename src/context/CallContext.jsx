import { createContext, useContext, useState, useEffect, useRef } from 'react'
import { Relay } from '@signalwire/js'
import { supabase } from '../lib/supabase'
import { useApp } from './AppContext'
import { playSound, playRing, stopRingAudio, playRingback, stopRingback, createRomyRingAudio } from '../lib/notifySound'
import { advanceLeadStatus } from '../lib/leadStatus'

// ──────────────────────────────────────────────────────────────────────
// This used to live entirely inside Dialer.jsx. The problem: React
// unmounts a page's component the instant you navigate away from it,
// and the old code's cleanup function called relayRef.current?.disconnect()
// on unmount — so clicking ANY other sidebar tab during a call killed the
// call, and (just as bad) killed the "office" RELAY registration itself,
// which is exactly why inbound calls had nothing to ring into unless the
// Dialer tab happened to be the active page at that exact moment.
//
// Fix: the connection + live call state now live here, in a Provider
// mounted once at the Shell level (outside <Routes>), so navigating
// between pages no longer touches it. It only disconnects on a real
// logout/app close.
// ──────────────────────────────────────────────────────────────────────

const CallContext = createContext(null)
export function useCall() { return useContext(CallContext) }

const OUTCOMES = ['Connected', 'No Answer', 'Voicemail', 'Wrong Number', 'Callback Requested', 'Converted']
const BLANK_LOG = { outcome: 'Connected', notes: '', duration: '' }

function formatTime(sec) {
  const m = Math.floor(sec / 60).toString().padStart(2, '0')
  const s = (sec % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

// Matches an inbound caller's number against Clients and Leads by the
// last 10 digits, so formatting differences ("+1 561...", "(561)...",
// "561-310-2931") all still match. Small dataset (a tax firm's CRM), so
// pulling both tables and comparing in JS is simple and fast enough —
// worth revisiting with an indexed lookup only if the client list grows
// into the thousands.
async function matchCallerToRecord(rawNumber) {
  const digits = (rawNumber || '').replace(/\D/g, '')
  const last10 = digits.slice(-10)
  if (last10.length < 7) return null

  const [{ data: clients }, { data: leads }] = await Promise.all([
    supabase.from('clients').select('id, name, phone, phone2').limit(3000),
    supabase.from('leads').select('id, name, first, last, phone').limit(3000),
  ])
  const isMatch = (p) => !!p && p.replace(/\D/g, '').slice(-10) === last10

  const client = clients?.find(c => isMatch(c.phone) || isMatch(c.phone2))
  if (client) return { entityType: 'client', id: client.id, name: client.name }

  const lead = leads?.find(l => isMatch(l.phone))
  if (lead) return { entityType: 'lead', id: lead.id, name: lead.name || `${lead.first || ''} ${lead.last || ''}`.trim() }

  return null
}

export function CallProvider({ children, phoneContext = 'taxres' }) {
  const { user } = useApp()
  const [relayStatus, setRelayStatus] = useState('connecting')
  const [incomingCall, setIncomingCall] = useState(null)
  const [incomingMatch, setIncomingMatch] = useState(null) // {entityType,id,name} while ringing, or null
  const [calling, setCalling] = useState(false)
  const [active, setActive] = useState(null)
  const [elapsed, setElapsed] = useState(0)
  const [logForm, setLogForm] = useState(BLANK_LOG)
  const [logModal, setLogModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [callToast, setCallToast] = useState('')
  const [ending, setEnding] = useState(false)
  const [outboundCallerId, setOutboundCallerIdState] = useState(() =>
    phoneContext === 'romylabs'
      ? (localStorage.getItem('romylabs_outbound_caller_id') || 'local')
      : 'tollfree'
  )

  function setOutboundCallerId(value) {
    // TCR voice identity is intentionally fixed to the public toll-free DID.
    // RomyLabs keeps its own independent phone identity behavior.
    const next = phoneContext === 'romylabs' ? (value === 'tollfree' ? 'tollfree' : 'local') : 'tollfree'
    setOutboundCallerIdState(next)
    try { localStorage.setItem(phoneContext === 'romylabs' ? 'romylabs_outbound_caller_id' : 'taxres_outbound_caller_id', next) } catch (_) {}
  }

  const relayRef = useRef(null)
  const endingRef = useRef(false)
  const intentionalEndRef = useRef(false)
  const retiredLegsRef = useRef(new Set())
  const activeCallRef = useRef(null) // ref to the live RELAY call object for DTMF
  const liveCallRef = useRef(null)
  // Mic mute for the live call — SDK muteAudio/unmuteAudio when available,
  // plus directly toggling the local MediaStream audio track as a
  // belt-and-suspenders (guaranteed to silence the mic regardless of SDK
  // version quirks).
  const [muted, setMuted] = useState(false)

  // ── Hold + conference-in ──
  // Every call already lives in a conference, so Hold = "hold every
  // non-agent participant" (they hear hold music, hear nothing from the
  // room) and Add Caller = "dial a third leg into this same conference".
  // Both are done server-side by edge functions using the SignalWire REST
  // API, keyed off the active conference name.
  const [onHold, setOnHold] = useState(false)
  const [canTransfer, setCanTransfer] = useState(false)
  // Which far-end leg a transfer should redirect: the caller's leg on
  // inbound, the client's leg on outbound.
  const transferableCallsidRef = useRef(null)
  const [holdBusy, setHoldBusy] = useState(false)
  // RomyLabs-only direct outbound WebRTC call. No conference, second provider leg or self-dial.
  const directOutboundRef = useRef(false)
  const directOutboundCallRef = useRef(null)
  const directRecordRequestedRef = useRef(false)
  const directBindRequestedRef = useRef(false)
  // Reject late responses from cancelled/replaced dial attempts.
  const directOutboundAttemptRef = useRef(0)
  const [directOutbound, setDirectOutbound] = useState(false)
  const [directConnected, setDirectConnected] = useState(false)
  const [conferenceBusy, setConferenceBusy] = useState(false)
  const [conferenceMode, setConferenceMode] = useState(false)
  const [conferenceParticipants, setConferenceParticipants] = useState([])
  const [conferenceInvite, setConferenceInvite] = useState(null)
  const conferenceInviteRef = useRef(null)
  function setInvite(invite) { conferenceInviteRef.current=invite;setConferenceInvite(invite) }
  const conferenceMigrationRef = useRef(false)
  const conferenceModeRef = useRef(false)
  const conferenceOldCallRef = useRef(null)
  const conferenceBusyRef = useRef(false)

  async function refreshConferenceParticipants() {
    if (phoneContext !== 'romylabs' || !conferenceMode || !activeOutboundCallIdRef.current) return null
    const {data,error}=await supabase.functions.invoke('romylabs-conference',{
      body:{action:'status',outbound_call_id:activeOutboundCallIdRef.current}
    })
    if (error || data?.error) return null
    setConferenceParticipants(data?.participants||[])
    const invite=conferenceInviteRef.current
    if(invite?.token && !['merged','ended'].includes(invite.status)){
      const {data:guest,error:guestErr}=await supabase.functions.invoke('romylabs-conference',{
        body:{action:'invite_status',outbound_call_id:activeOutboundCallIdRef.current,
          call_sid:invite.sid,number:invite.number,expires:invite.expires,token:invite.token}
      })
      if(!guestErr && guest?.ok){
        if(guest.state==='merged')setInvite(null)
        else setInvite({...invite,status:guest.state})
      }
    }
    return data
  }

  async function mergeConferenceInvite() {
    const invite=conferenceInviteRef.current
    if(!invite || invite.status!=='answered' || !activeOutboundCallIdRef.current)
      return {error:'Wait until the invited caller has answered'}
    const {data,error}=await supabase.functions.invoke('romylabs-conference',{
      body:{action:'merge',outbound_call_id:activeOutboundCallIdRef.current,
        call_sid:invite.sid,number:invite.number,expires:invite.expires,token:invite.token}
    })
    if(error||data?.error)return {error:data?.error||error?.message||'Merge failed'}
    setInvite({...invite,status:data.state||'merging'})
    return {ok:true}
  }

  async function cancelConferenceInvite() {
    const invite=conferenceInviteRef.current
    if(!invite || !activeOutboundCallIdRef.current)return {error:'No active invitation'}
    const {data,error}=await supabase.functions.invoke('romylabs-conference',{
      body:{action:'cancel_invite',outbound_call_id:activeOutboundCallIdRef.current,
        call_sid:invite.sid,number:invite.number,expires:invite.expires,token:invite.token}
    })
    if(error||data?.error)return {error:data?.error||error?.message||'Unable to cancel invitation'}
    setInvite(null)
    return {ok:true}
  }

  async function removeConferenceParticipant(callSid) {
    if (!conferenceMode || !activeOutboundCallIdRef.current || !callSid) return {error:'No active guest'}
    const {data,error}=await supabase.functions.invoke('romylabs-conference',{
      body:{action:'remove',outbound_call_id:activeOutboundCallIdRef.current,call_sid:callSid}
    })
    if (error || data?.error) return {error:data?.error||error?.message||'Could not remove guest'}
    await refreshConferenceParticipants()
    return {ok:true}
  }

  async function toggleHold() {
    if (directOutboundRef.current) {
      const call=directOutboundCallRef.current
      if (!call || holdBusy) return
      setHoldBusy(true)
      try {
        const outboundId=activeOutboundCallIdRef.current
        if (!outboundId) throw new Error('Call has not been registered for hold music')
        const providerMusic=async(hold)=>{
          const {data,error}=await supabase.functions.invoke('romylabs-phone-state',{
            body:{action:'direct_outbound_hold_music',id:outboundId,hold}
          })
          if(error||data?.error)throw new Error(data?.error||error?.message||'Provider hold music unavailable')
        }
        if (onHold) {
          // Stop provider playback before reopening the browser audio path.
          await providerMusic(false)
          try {
            if (typeof call.unhold !== 'function') throw new Error('Resume is not supported by the active call')
            await call.unhold()
          } catch(e) {
            // Do not leave someone in dead silence if SDK resume fails.
            await providerMusic(true).catch(err=>console.error('[hold-music] recovery failed',err))
            throw e
          }
        } else {
          if (typeof call.hold !== 'function') throw new Error('Hold is not supported by the active call')
          await call.hold()
          try {
            await providerMusic(true)
          } catch(e) {
            // Never report Hold as successful when the customer hears silence.
            await call.unhold?.().catch(err=>console.error('[hold-music] rollback failed',err))
            throw e
          }
        }
        setOnHold(!onHold)
      } catch(e) { showCallToast('Call hold control failed: '+(e?.message||e)) }
      finally { setHoldBusy(false) }
      return
    }
    const conf = activeConferenceRef.current
    if (!conf || holdBusy) return
    setHoldBusy(true)
    const next = !onHold
    const { data, error } = await supabase.functions.invoke('call-hold', {
      body: { conference_name: conf, hold: next, phoneContext },
    })
    setHoldBusy(false)
    if (error || data?.error) {
      showCallToast('Hold failed: ' + (error?.message || data?.error || 'unknown error'))
      return
    }
    setOnHold(next)
  }

  async function transferCall(target) {
    if (directOutboundRef.current) return {error:'Transfer is not supported on direct outbound calls'}
    // Blind transfer: redirect the CALLER's leg away from our conference.
    // 'extension' -> re-parks them in a fresh conference and rings the
    // target agent's browser through the normal extension machinery
    // (12s target-only, then everyone, then voicemail). 'external' ->
    // dials the outside number directly, caller ID = business number.
    const callsid = transferableCallsidRef.current
    if (!callsid) return { error: 'Transfer isn\'t available for this call.' }
    const { data, error } = await supabase.functions.invoke('call-transfer', {
      body: {
        callsid,
        target_type: target.type,
        extension: target.extension || null,
        number: target.number || null,
        phoneContext,
      },
    })
    if (error || data?.error) return { error: error?.message || data?.error || 'unknown error' }
    showCallToast('↪ Transferred' + (target.label ? ' to ' + target.label : ''))
    // Give SignalWire a moment to physically move the caller's leg out of
    // our conference, then close our side WITHOUT the end-conference
    // participant sweep — that sweep hangs up everyone still in the room,
    // and firing it during the redirect kills the caller we just
    // transferred. Our own leg leaving ends the empty conference anyway.
    await new Promise(r => setTimeout(r, 1500))
    await endCall({ skipConferenceKill: true })
    return { ok: true }
  }

  async function addParticipant(number) {
    const digits=String(number||'').replace(/\D/g,'')
    if(!(digits.length===10||(digits.length===11&&digits.startsWith('1'))))
      return {error:'Enter a valid 10-digit US phone number.'}
    if(conferenceBusyRef.current)return {error:'Conference operation already in progress'}
    if(conferenceInviteRef.current && !['ended','merged'].includes(conferenceInviteRef.current.status))
      return {error:'Finish or cancel the current guest invitation before adding another'}
    if(directOutboundRef.current && !directConnected)return {error:'Wait until the original call is answered'}
    if(phoneContext==='romylabs' && (directOutboundRef.current||conferenceMode)){
      const outboundId=activeOutboundCallIdRef.current
      if(!outboundId)return {error:'Active outbound call has not been registered'}
      conferenceBusyRef.current=true
      setConferenceBusy(true)
      let upgradeRoom=null
      let originalBridgeVerified=false
      try{
        let conf=activeConferenceRef.current
        if(directOutboundRef.current){
          // The migration is strictly on user action. A normal outbound call
          // NEVER enters a conference and never starts a second call.
          if(onHold)return {error:'Resume the original call before adding someone'}
          const oldCall=directOutboundCallRef.current
          if(!oldCall?.id)return {error:'The original call is missing a provider ID'}
          conferenceMigrationRef.current=true
          conferenceOldCallRef.current=oldCall
          const {data,error}=await supabase.functions.invoke('romylabs-conference',{
            body:{action:'upgrade',outbound_call_id:outboundId}
          })
          if(error||data?.error||!data?.conference_name){
            conferenceMigrationRef.current=false
            conferenceOldCallRef.current=null
            return {error:data?.error||error?.message||'Provider would not upgrade the call'}
          }
          conf=data.conference_name
          upgradeRoom=conf
          if(!uiStartedRef.current){
            await supabase.functions.invoke('end-conference',{body:{conferenceName:conf,phoneContext}})
            return {error:'Call was ended before conference connection'}
          }
          activeConferenceRef.current=conf
          directOutboundRef.current=false
          directOutboundCallRef.current=null
          liveCallRef.current=null
          activeCallRef.current=null
          setDirectOutbound(false)
          setDirectConnected(false)
          conferenceModeRef.current=true
          setConferenceMode(true)
          persistCallSession({kind:'outbound',conferenceName:conf,
            outboundCallId:outboundId,transferableCallsid:null,active,
            startedAt:callStartedAtRef.current||Date.now()})
          // The old browser SDK cannot join an existing conference directly.
          // Its authenticated self-dial is routed to THIS exact active room.
          const bridge=await relayRef.current.newCall({
            destinationNumber:callerNumberRef.current,
            callerNumber:callerNumberRef.current
          })
          if(!bridge)throw Error('Agent could not rejoin the original caller')
          liveCallRef.current=bridge
          activeCallRef.current=bridge
          conferenceMigrationRef.current=false
          let ready=false
          for(let i=0;i<8;i++){
            const {data:state}=await supabase.functions.invoke('romylabs-conference',{
              body:{action:'status',outbound_call_id:outboundId}
            })
            if(state?.participants)setConferenceParticipants(state.participants)
            if(state?.state==='ready'){ready=true;break}
            await new Promise(resolve=>setTimeout(resolve,500))
          }
          if(!ready)throw Error('Original caller and agent are not both verified in the room. No guest was dialed.')
          originalBridgeVerified=true
        }
        if(!conf)throw Error('No active conference')
        // Invite goes into a separate consult room; it NEVER automatically
        // joins the original conversation. Agent must click Merge Calls.
        const {data,error}=await supabase.functions.invoke('romylabs-conference',{
          body:{action:'invite',outbound_call_id:outboundId,number}
        })
        if(error||data?.error||!data?.call_sid||!data?.token)
          return {error:data?.error||error?.message||'Guest invitation failed'}
        setInvite({sid:data.call_sid,number:data.number,expires:data.expires,token:data.token,status:'ringing'})
        showCallToast('Calling guest separately. Press Merge Calls once they answer.')
        return {ok:true,call_sid:data.call_sid,status:'ringing'}
      }catch(e){
        console.error('[conference-upgrade]',e)
        if(upgradeRoom&&!originalBridgeVerified) {
          // Browser bridge failed AFTER moving the original caller. Never
          // strand that customer indefinitely in a waiting conference.
          const ended=await endConferenceWithRetry(upgradeRoom)
          if(ended && await finalizeCallEnd({alreadyHungUp:true,skipConferenceKill:true}))
            handleRemoteHangup()
        }
        showCallToast('Conference connection needs attention: '+(e?.message||e))
        return {error:e?.message||String(e)}
      }finally{
        conferenceBusyRef.current=false
        setConferenceBusy(false)
      }
    }
    const conf=activeConferenceRef.current
    if(!conf)return {error:'No active call'}
    const {data,error}=await supabase.functions.invoke('call-add-participant',{
      body:{conference_name:conf,number,phoneContext}
    })
    if(error||data?.error)return {error:data?.error||error?.message||'Invite failed'}
    return {ok:true,call_sid:data?.call_sid||null,status:'ringing'}
  }

  function toggleMute() {
    const call = liveCallRef.current
    if (!call) return
    const next = !muted
    try {
      if (next && typeof call.muteAudio === 'function') call.muteAudio()
      else if (!next && typeof call.unmuteAudio === 'function') call.unmuteAudio()
    } catch (e) { console.warn('SDK mute call failed:', e) }
    try {
      const stream = call.localStream || call.options?.localStream
      stream?.getAudioTracks?.().forEach(t => { t.enabled = !next })
    } catch (e) { console.warn('local track mute failed:', e) }
    setMuted(next)
  }
  const callerNumberRef = useRef(null)
  const activeConferenceRef = useRef(null)
  const activeInboundCallsidRef = useRef(null)
  // Durable outbound_calls.id for the current call. This is also the
  // calllog.raw_call_id created by the DB sync trigger, so post-call recap
  // enriches that one row instead of inserting a duplicate history row.
  const activeOutboundCallIdRef = useRef(null)
  // Active AI government session, when a live agency representative has been handed to this browser.
  const activeAIGovSessionRef = useRef(null)
  const activeAIGovTenantRef = useRef(null)
  const uiStartedRef = useRef(false)
  const pageUnloadingRef = useRef(false)
  const callStartedAtRef = useRef(null)
  const restoreAttemptedRef = useRef(false)
  const legRecoveryPendingRef = useRef(false)
  const legRecoveryBusyRef = useRef(false)
  const inboundStatusPollRef = useRef(null)
  const CALL_SESSION_KEY = phoneContext === 'romylabs' ? 'romylabs_active_call_v1' : 'taxres_active_call_v1'

  function persistCallSession(payload) {
    if(phoneContext==='romylabs' && intentionalEndRef.current)return
    try { sessionStorage.setItem(CALL_SESSION_KEY, JSON.stringify(payload)) } catch (_) {}
  }
  function clearPersistedCallSession() {
    try { sessionStorage.removeItem(CALL_SESSION_KEY) } catch (_) {}
  }
  const elapsedRef = useRef(0)
  const incomingMatchRef = useRef(null)
  const timerRef = useRef(null)
  // Inbound calls no longer arrive as a real RELAY call object (the
  // inbound Verto dial was confirmed dead after a full day of testing —
  // it fails in 0 seconds every time, regardless of registration state).
  // Instead, receive-call holds the caller in a conference and writes a
  // row to incoming_calls; we poll for it here and "answer" by having the
  // browser dial itself (the same outbound mechanism that's reliable all
  // day), which receive-call recognizes and bridges straight into that
  // conference. These three refs track that flow.
  const pendingInboundRef = useRef(null)
  const lastHandledInboundRef = useRef(null)
  const inboundTimeoutRef = useRef(null)
  const ringIntervalRef = useRef(null)
  const ringAudioRef = useRef(null)
  const [ringAudioStatus, setRingAudioStatus] = useState('not tested')
  const [ringVolume, setRingVolumeState] = useState(() => { try { const v=localStorage.getItem('romylabs_ring_volume'); return v===null ? 0.7 : Math.max(0,Math.min(1,Number(v)||0)) } catch { return 0.7 } })
  const ringVolumeRef = useRef(ringVolume)
  const [ringtone,setRingtoneState]=useState(()=>{try{return localStorage.getItem('romylabs_ringtone')||'classic'}catch{return 'classic'}})
  const ringtoneRef=useRef(ringtone)
  function setRingtone(value){if(phoneContext!=='romylabs'||pendingInboundRef.current||uiStartedRef.current)return;const a=ringAudioRef.current;if(a)a.pause();ringAudioRef.current=null;ringtoneRef.current=value;setRingtoneState(value);try{localStorage.setItem('romylabs_ringtone',value)}catch{}setRingAudioStatus('not tested')}
  function setRingVolume(value) {
    const volume=Math.max(0,Math.min(1,Number(value)||0)); ringVolumeRef.current=volume; setRingVolumeState(volume)
    try { localStorage.setItem('romylabs_ring_volume',String(volume)) } catch {}
    if(ringAudioRef.current) ringAudioRef.current.volume=volume
  }
  function startRomyRing(test=false) {
    if(phoneContext!=='romylabs')return
    if(test && (calling || pendingInboundRef.current))return
    const a=ringAudioRef.current || (ringAudioRef.current=createRomyRingAudio(ringtoneRef.current))
    a.loop=!test; a.volume=ringVolumeRef.current; a.muted=false
    if(test)a.currentTime=0
    const attempt=a.play(); Promise.resolve(attempt).then(()=>setRingAudioStatus('playing')).catch(()=>setRingAudioStatus('blocked — click Test ringtone'))
  }
  useEffect(()=>{
    if(phoneContext!=='romylabs')return
    const unlock=()=>{if(pendingInboundRef.current)startRomyRing(); else if(!ringAudioRef.current){const a=ringAudioRef.current=createRomyRingAudio(ringtoneRef.current); a.volume=0; a.play().then(()=>{if(!pendingInboundRef.current){a.pause();a.currentTime=0}a.volume=ringVolumeRef.current;setRingAudioStatus('ready')}).catch(()=>{ringAudioRef.current=null;setRingAudioStatus('blocked — click Test ringtone')})}}
    window.addEventListener('pointerdown',unlock);window.addEventListener('keydown',unlock)
    return ()=>{window.removeEventListener('pointerdown',unlock);window.removeEventListener('keydown',unlock);if(ringAudioRef.current){ringAudioRef.current.pause();ringAudioRef.current=null}}
  },[phoneContext])
  // Backup confirmation that an outbound call has actually ended, started
  // explicitly inside startCall() once the conference name is known
  // (rather than a useEffect keyed on `calling` -- that state flips true
  // synchronously, before activeConferenceRef is populated a moment
  // later, so an effect watching `calling` would check the ref before it
  // was ever set). Cleared in finalizeCallEnd alongside everything else.
  const outboundPollRef = useRef(null)
  // This agent's own extension (employees.extension), used to decide
  // whether an "Extension NNN — Name" inbound call should ring this
  // browser during the target-only stage. null = no extension on file or
  // lookup not finished yet — in that case we FAIL OPEN and ring for
  // everything (today's behavior); the failure mode is extra ringing,
  // never a silent office.
  const myExtensionRef = useRef(null)

  useEffect(() => {
    if (!user?.email) return
    supabase.from('employees').select('extension').ilike('email', user.email).limit(1)
      .then(({ data }) => { myExtensionRef.current = data?.[0]?.extension || null })
      .catch(() => {})
  }, [user?.email])

  function stopRing() {
    if (ringIntervalRef.current) { clearInterval(ringIntervalRef.current); ringIntervalRef.current = null }
    if(phoneContext==='romylabs'){const a=ringAudioRef.current;if(a){a.pause();a.currentTime=0}}else stopRingAudio()
  }

  // Ending a call needs to be CONFIRMED, not fire-and-forget -- a call
  // that silently fails to disconnect on SignalWire's side leaves the
  // other party's phone connected indefinitely with no indication
  // anything went wrong. Retries a couple of times before giving up and
  // warning staff to check manually, rather than trusting a single
  // attempt that could fail for an ordinary transient reason (network
  // blip, SignalWire API hiccup).
  async function endConferenceWithRetry(conferenceName) {
    let lastError = 'Unable to confirm provider hangup'
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { data, error } = await supabase.functions.invoke('end-conference', { body: { conferenceName, phoneContext } })
      if (!error && data?.ok) return true
      lastError = data?.error || error?.message || lastError
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 2000))
    }
    console.error('[end-conference] provider teardown not confirmed:', lastError)
    showCallToast('⚠️ Could not confirm the remote call ended. Press End again.')
    return false
  }

  useEffect(() => { elapsedRef.current = elapsed }, [elapsed])

  // A hard refresh/page close destroys the browser RELAY leg. That must NEVER
  // be interpreted as an intentional End Call. Mark unload before the SDK emits
  // hangup/destroy so the provider conference survives and can be rejoined.
  useEffect(() => {
    const markUnloading = () => { pageUnloadingRef.current = true }
    const clearUnloading = () => { pageUnloadingRef.current = false }
    window.addEventListener('beforeunload', markUnloading)
    window.addEventListener('pagehide', markUnloading)
    window.addEventListener('pageshow', clearUnloading)
    return () => {
      window.removeEventListener('beforeunload', markUnloading)
      window.removeEventListener('pagehide', markUnloading)
      window.removeEventListener('pageshow', clearUnloading)
    }
  }, [])

  function showCallToast(msg) { setCallToast(msg); setTimeout(() => setCallToast(''), 4000) }

  async function fetchIncomingStatus(callsid) {
    if (phoneContext === 'romylabs') {
      const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'incoming_status', callsid } })
      return { data: data?.row || null, error: error || (data?.error ? new Error(data.error) : null) }
    }
    return supabase.from('incoming_calls').select('status,conference_name,callsid').eq('callsid', callsid).maybeSingle()
  }

  async function fetchOutboundStatus(conferenceName) {
    if (phoneContext === 'romylabs') {
      const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'outbound_status', conference_name:conferenceName } })
      return { data: data?.row || null, error: error || (data?.error ? new Error(data.error) : null) }
    }
    return supabase.from('outbound_calls').select('id,status,conference_name,provider_call_sid').eq('conference_name', conferenceName).maybeSingle()
  }

  async function providerCallStillActive() {
    if (!uiStartedRef.current || !activeConferenceRef.current) return false
    if (activeInboundCallsidRef.current) {
      const { data } = await fetchIncomingStatus(activeInboundCallsidRef.current)
      return !!data && ['ringing','answered'].includes(String(data.status || '').toLowerCase())
    }
    const { data } = await fetchOutboundStatus(activeConferenceRef.current)
    return !!data && ['pending','ringing','answered','connected'].includes(String(data.status || '').toLowerCase())
  }

  function markBrowserLegRecovery(reason) {
    if (pageUnloadingRef.current || !uiStartedRef.current || !activeConferenceRef.current || (phoneContext==='romylabs' && intentionalEndRef.current)) return
    legRecoveryPendingRef.current = true
    liveCallRef.current = null
    activeCallRef.current = null
    console.warn('[call-recovery] browser leg interrupted:', reason)
  }

  async function recoverBrowserLeg(clientOverride = null) {
    if (
      pageUnloadingRef.current ||
      !uiStartedRef.current ||
      !activeConferenceRef.current ||
      legRecoveryBusyRef.current || (phoneContext==='romylabs' && intentionalEndRef.current)
    ) return false

    legRecoveryBusyRef.current = true
    try {
      const stillActive = await providerCallStillActive()
      if (!stillActive) {
        legRecoveryPendingRef.current = false
        if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true })) {
          handleRemoteHangup()
        }
        return false
      }

      if(phoneContext==='romylabs' && intentionalEndRef.current)return false
      const client = clientOverride || relayRef.current
      if (!client || !callerNumberRef.current) {
        legRecoveryPendingRef.current = true
        return false
      }

      const call = await client.newCall({
        destinationNumber: callerNumberRef.current,
        callerNumber: callerNumberRef.current,
      })
      if(phoneContext==='romylabs' && intentionalEndRef.current){if(call?.id)retiredLegsRef.current.add(call.id);await call?.hangup?.();return false}
      liveCallRef.current = call
      activeCallRef.current = call
      legRecoveryPendingRef.current = false
      setMuted(false)
      setOnHold(false)
      showCallToast('📞 Reconnected to active call')
      return true
    } catch (err) {
      legRecoveryPendingRef.current = true
      console.error('[call-recovery] browser leg rejoin failed:', err)
      return false
    } finally {
      legRecoveryBusyRef.current = false
    }
  }

  async function fetchLatestRinging() {
    if (phoneContext === 'romylabs') {
      const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'ringing' } })
      return { data: data?.row || null, error: error || (data?.error ? new Error(data.error) : null) }
    }
    return supabase.from('incoming_calls')
      .select('callsid, conference_name, from_number, department, created_at')
      .eq('status', 'ringing')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
  }

  async function claimInbound(row, agentName) {
    if (phoneContext === 'romylabs') {
      const { data, error } = await supabase.functions.invoke('romylabs-phone-state', {
        body:{ action:'claim', callsid:row.callsid, claimed_by:agentName }
      })
      return { data: data?.claimed || [], error: error || (data?.error ? new Error(data.error) : null) }
    }
    return supabase.from('incoming_calls')
      .update({ status: 'answered', claimed_by: agentName, claimed_at: new Date().toISOString() })
      .eq('callsid', row.callsid)
      .eq('status', 'ringing')
      .select('callsid')
  }

  async function restoreCallState(saved) {
    if (phoneContext !== 'romylabs') return null
    const action = saved.kind === 'outbound' ? 'restore_outbound' : 'restore_inbound'
    const body = saved.kind === 'outbound'
      ? { action, conference_name:saved.conferenceName }
      : { action, callsid:saved.inboundCallsid }
    const { data, error } = await supabase.functions.invoke('romylabs-phone-state', { body })
    if (error || data?.error) return null
    return data?.row || null
  }

  async function completeInboundState(callsid) {
    if (phoneContext === 'romylabs') {
      await supabase.functions.invoke('romylabs-phone-state', { body:{ action:'complete_inbound', callsid } })
      return
    }
    await supabase.from('incoming_calls').update({ status: 'completed' })
      .eq('callsid', callsid).eq('status', 'answered')
  }

  useEffect(() => {
    let disposed = false
    let audioEl = document.createElement('audio')
    audioEl.id = 'sw-remote-audio'
    audioEl.autoplay = true
    document.body.appendChild(audioEl)

    let reconnectTimer = null
    function scheduleReconnect() {
      if (disposed || reconnectTimer) return
      reconnectTimer = setTimeout(() => { reconnectTimer = null; connect() }, 3000)
    }

    async function connect() {
      if (disposed) return
      setRelayStatus('connecting')
      const { data, error } = await supabase.functions.invoke('signalwire-relay-token', { body: { phoneContext } })
      if (disposed) return
      if (error || !data?.jwt_token) {
        setRelayStatus('error')
        // Only show toast + retry if SW is configured — skip silently when not set up
        const reason = data?.error || error?.message || ''
        const notConfigured = !data || reason.toLowerCase().includes('not configured') || reason.toLowerCase().includes('not fully set up') || reason.toLowerCase().includes('no signalwire') || reason.toLowerCase().includes('missing')
        if (!notConfigured) {
          showCallToast('Could not connect calling: ' + reason)
          scheduleReconnect()
        }
        return
      }
      callerNumberRef.current = data.caller_number

      const client = new Relay({ project: data.project_id, token: data.jwt_token })
      client.remoteElement = 'sw-remote-audio'

      client.on('signalwire.ready', () => {
        console.log('%c[RELAY] ready — registered as "office"', 'color:lime')
        setRelayStatus('ready')
        if (legRecoveryPendingRef.current) {
          recoverBrowserLeg(client).catch(err => console.error('[call-recovery] ready rejoin failed:', err))
        }
      })
      client.on('signalwire.error', (e) => {
        markBrowserLegRecovery('signalwire.error')
        setRelayStatus('error')
        console.error('[RELAY] error', e)
        scheduleReconnect()
      })
      client.on('signalwire.socket.close', () => {
        markBrowserLegRecovery('signalwire.socket.close')
        setRelayStatus('error')
        console.warn('[RELAY] socket closed — preserving conference and reconnecting in 3s')
        scheduleReconnect()
      })
      client.on('signalwire.socket.error', (e) => {
        markBrowserLegRecovery('signalwire.socket.error')
        setRelayStatus('error')
        console.error('[RELAY] socket error', e)
        scheduleReconnect()
      })
      client.on('blade.disconnect', () => {
        markBrowserLegRecovery('blade.disconnect')
        setRelayStatus('error')
        console.warn('[RELAY] disconnected — preserving conference and reconnecting in 3s')
        scheduleReconnect()
      })
      client.on('signalwire.notification', async (n) => {
        console.log('[RELAY] notification received:', n.type, n)
        if (n.type !== 'callUpdate') return
        const call = n.call
        if(phoneContext==='romylabs' && (intentionalEndRef.current || retiredLegsRef.current.has(call?.id))){if(call?.id)retiredLegsRef.current.add(call.id);if(call?.state==='active')Promise.resolve(call.hangup?.()).catch(()=>{});return}
        console.log('[RELAY] callUpdate — direction:', call.direction, '| state:', call.state, '| from:', call.options?.remoteCallerNumber)
        if (call.state === 'active') {
          activeCallRef.current = call  // always update ref so DTMF works
          stopRingback()               // stop ringback when call connects
          if (directOutboundRef.current) {
            directOutboundCallRef.current = call
            liveCallRef.current = call
            setOnHold(false)
            setDirectConnected(true)
            if (!directBindRequestedRef.current && activeOutboundCallIdRef.current && call?.id) {
              directBindRequestedRef.current=true
              supabase.functions.invoke('romylabs-phone-state',{
                body:{action:'direct_outbound_bind',id:activeOutboundCallIdRef.current,call_id:call.id}
              }).then(({data,error})=>{
                if(error||data?.error) {
                  console.error('[direct-outbound] verified call binding failed',data?.error||error)
                  showCallToast('Additional-caller controls are unavailable until this call is verified.')
                }
              })
            }
            if (!directRecordRequestedRef.current && activeOutboundCallIdRef.current && call?.id) {
              directRecordRequestedRef.current=true
              supabase.functions.invoke('romylabs-phone-state',{
                body:{action:'direct_outbound_record',id:activeOutboundCallIdRef.current,call_id:call.id}
              }).then(({data,error})=>{
                if(error||data?.error){console.error('[direct-outbound] recording not available',data?.error||error);showCallToast('Call is connected, but recording could not be confirmed.')}
              })
            }
            if (activeOutboundCallIdRef.current) {
              supabase.functions.invoke('romylabs-phone-state', {
                body:{action:'direct_outbound_state',id:activeOutboundCallIdRef.current,status:'connected'}
              }).then(({error})=>error&&console.error('[direct-outbound] status update',error))
            }
          }
        }
        if (call.state === 'active' && !uiStartedRef.current) {
          uiStartedRef.current = true
          setIncomingCall(null)
          stopRing()
          setCalling(true)
          setElapsed(0)
          setLogForm(BLANK_LOG)
          timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)
          const m = incomingMatchRef.current
          setActive(prev => prev || {
            id: m?.id ?? null,
            name: m?.name || 'Incoming Call',
            first: 'Incoming', last: 'Call',
            phone: call.options?.remoteCallerNumber || '—',
            status: 'Manual',
            entityType: m?.entityType || null,
          })
        }
        if (call.state === 'held' && directOutboundRef.current) setOnHold(true)
        if (call.state === 'hangup' || call.state === 'destroy') {
          if (activeCallRef.current===call) activeCallRef.current = null
          setIncomingCall(null)
          setIncomingMatch(null)
          stopRing()
          if ((conferenceMigrationRef.current || conferenceModeRef.current) && conferenceOldCallRef.current &&
              (conferenceOldCallRef.current === call || (call?.id && conferenceOldCallRef.current.id===call.id))) {
            // Provider intentionally moved this leg only after Add Caller.
            // Never end the original call or show a call recap here.
            return
          }
          if (directOutboundRef.current && directOutboundCallRef.current &&
              (directOutboundCallRef.current === call || (call?.id && directOutboundCallRef.current.id === call.id))) {
            if (pageUnloadingRef.current) return
            if (await finalizeCallEnd({alreadyHungUp:true,skipConferenceKill:true})) handleRemoteHangup()
            return
          }
          if (liveCallRef.current === call) {
            // The SDK uses hangup/destroy for BOTH a real far-end hangup and
            // a lost browser/WebSocket leg. Never kill the provider conference
            // based on this browser event alone. Verify provider state first.
            if (pageUnloadingRef.current) {
              liveCallRef.current = null
              return
            }

            const stillActive = await providerCallStillActive()
            if (stillActive) {
              markBrowserLegRecovery('local call object ' + call.state)
              showCallToast('Connection interrupted — reconnecting active call…')
              setTimeout(() => {
                if (legRecoveryPendingRef.current) {
                  recoverBrowserLeg(client).catch(err => console.error('[call-recovery] immediate rejoin failed:', err))
                }
              }, 500)
              return
            }

            // Provider already says the remote leg ended. Clean up local UI,
            // but do NOT send a redundant conference-kill request.
            if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true }))
              handleRemoteHangup()
          }
        }
      })

      client.connect()
      relayRef.current = client
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      relayRef.current?.disconnect()
      audioEl?.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A browser refresh tears down only the local RELAY leg. The provider
  // conference remains authoritative, so once RELAY reconnects we validate the
  // stored conference against Supabase and automatically rejoin it.
  useEffect(() => {
    if (relayStatus !== 'ready' || restoreAttemptedRef.current) return
    restoreAttemptedRef.current = true

    let saved = null
    try { saved = JSON.parse(sessionStorage.getItem(CALL_SESSION_KEY) || 'null') } catch (_) {}
    if (!saved?.conferenceName || !saved?.kind) return

    let cancelled = false
    ;(async () => {
      let row = null
      if (phoneContext === 'romylabs') {
        row = await restoreCallState(saved)
      } else if (saved.kind === 'outbound') {
        const { data } = await supabase.from('outbound_calls')
          .select('id,conference_name,status,provider_call_sid')
          .eq('conference_name', saved.conferenceName)
          .in('status', ['pending','ringing','answered','connected'])
          .maybeSingle()
        row = data
      } else if (saved.kind === 'inbound' && saved.inboundCallsid) {
        const { data } = await supabase.from('incoming_calls')
          .select('conference_name,callsid,status')
          .eq('callsid', saved.inboundCallsid)
          .in('status', ['ringing','answered'])
          .maybeSingle()
        row = data
      }
      if (cancelled) return
      if (!row || row.conference_name !== saved.conferenceName || (phoneContext==='romylabs' && (intentionalEndRef.current || (saved.kind==='inbound' && row.status!=='answered')))) {
        clearPersistedCallSession()
        return
      }

      const restoredActive = saved.active || {
        id: null, name: saved.kind === 'inbound' ? 'Incoming Call' : 'Active Call',
        phone: '—', status: 'Manual', entityType: null,
      }
      activeConferenceRef.current = saved.conferenceName
      activeInboundCallsidRef.current = saved.kind === 'inbound' ? (saved.inboundCallsid || null) : null
      activeOutboundCallIdRef.current = saved.kind === 'outbound' ? (saved.outboundCallId || row.id || null) : null
      transferableCallsidRef.current = saved.transferableCallsid || row.provider_call_sid || null
      setCanTransfer(!!transferableCallsidRef.current)
      callStartedAtRef.current = Number(saved.startedAt) || Date.now()
      uiStartedRef.current = true
      setActive(restoredActive)
      setCalling(true)
      const restoredElapsed = Math.max(0, Math.floor((Date.now() - callStartedAtRef.current) / 1000))
      elapsedRef.current = restoredElapsed
      setElapsed(restoredElapsed)
      clearInterval(timerRef.current)
      timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)

      if (saved.kind === 'outbound') {
        const conf = saved.conferenceName
        if (outboundPollRef.current) clearInterval(outboundPollRef.current)
        outboundPollRef.current = setInterval(async () => {
          const { data: live } = await fetchOutboundStatus(conf)
          if (live?.status === 'completed' || live?.status === 'failed') {
            if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true }))
              handleRemoteHangup()
          }
        }, 3000)
      } else if (saved.inboundCallsid) {
        const callsid = saved.inboundCallsid
        if (inboundStatusPollRef.current) clearInterval(inboundStatusPollRef.current)
        inboundStatusPollRef.current = setInterval(async () => {
          const { data: live } = await fetchIncomingStatus(callsid)
          if (live?.status === 'completed' || live?.status === 'missed') {
            clearInterval(inboundStatusPollRef.current)
            inboundStatusPollRef.current = null
            if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true }))
              handleRemoteHangup()
          }
        }, 3000)
      }

      // Re-create only the browser/agent leg. receive-call recognizes the
      // business-number self-dial and rejoins the still-live conference.
      setTimeout(() => {
        if (cancelled || !uiStartedRef.current || !relayRef.current || !callerNumberRef.current || (phoneContext==='romylabs' && intentionalEndRef.current)) return
        if(phoneContext==='romylabs'){recoverBrowserLeg().catch(console.error);return}
        relayRef.current.newCall({
          destinationNumber: callerNumberRef.current,
          callerNumber: callerNumberRef.current,
        }).then(call => {
          liveCallRef.current = call
          setMuted(false)
          setOnHold(false)
          showCallToast('📞 Reconnected to active call after refresh')
        }).catch(err => {
          console.error('[call-restore] rejoin failed:', err)
          showCallToast('Could not reconnect to the active call. The remote call may still be live.')
        })
      }, 500)
    })()

    return () => { cancelled = true }
  }, [relayStatus])

  // Polls for inbound calls being held by receive-call/ivr-route (see
  // those functions' comments for why — the direct Verto dial-in is
  // dead). When a new 'ringing' row shows up, show the same banner UI as
  // before and start a 15-second window (matches the auto-attendant's
  // "ring ~3 times" spec); if nobody answers in time, redirect-to-
  // voicemail pulls the caller out to the voicemail prompt automatically.
  useEffect(() => {
    if (relayStatus !== 'ready') return
    let cancelled = false

    const poll = setInterval(async () => {
      if (cancelled) return

      // If we have a pending inbound call, check whether it's been resolved
      // elsewhere: caller hung up (missed/completed) or ANOTHER AGENT
      // ANSWERED it ('answered'). The answered case is the important fix —
      // before this, a losing agent's browser kept ringing after a
      // colleague picked up, and its 15s give-up timer would then yank the
      // LIVE call into voicemail mid-conversation.
      if (pendingInboundRef.current && !calling) {
        const { data: check } = await fetchIncomingStatus(pendingInboundRef.current.callsid)
        if (check?.status === 'missed' || check?.status === 'completed' || check?.status === 'answered') {
          console.log('[poll] call resolved elsewhere — clearing banner, status:', check.status)
          if (inboundTimeoutRef.current) { clearTimeout(inboundTimeoutRef.current); inboundTimeoutRef.current = null }
          pendingInboundRef.current = null
          setIncomingCall(null)
          setIncomingMatch(null)
          stopRing()
          return
        }
      }

      if (pendingInboundRef.current || calling || (phoneContext==='romylabs' && endingRef.current)) return
      const { data, error } = await fetchLatestRinging()
      if (cancelled || error || !data) return

      // ── Extension-aware ring stages ──
      // Extension-targeted calls ("Extension NNN — Name" rows from
      // ivr-extension) ring ONLY the target agent for the first 12s, then
      // escalate to everyone until 22s, then voicemail. General IVR calls
      // ring everyone immediately. RomyLabs uses a ~26s business ring window;
      // TaxRes keeps its original 15s window.
      // FAIL OPEN: if this browser doesn't know its own extension (none on
      // file / lookup pending), it treats every call as general and rings —
      // extra ringing beats a silent office. The eligibility check happens
      // BEFORE marking the call handled, so a browser that stays quiet in
      // the target-only stage still picks the call up when it escalates.
      const TARGET_ONLY_MS = 12000
      const EXT_DEADLINE_MS = 22000
      const GENERAL_DEADLINE_MS = 15000
      const extMatch = /^Extension (\d+)\b/.exec(data.department || '')
      const ageMs = Math.max(0, Date.now() - new Date(data.created_at).getTime())
      const myExt = myExtensionRef.current
      if (extMatch && myExt && String(extMatch[1]) !== String(myExt) && ageMs < TARGET_ONLY_MS) {
        return // targeted at someone else, still their exclusive window — stay quiet
      }
      if (data.callsid === lastHandledInboundRef.current) return

      lastHandledInboundRef.current = data.callsid
      pendingInboundRef.current = data
      setIncomingCall({ options: { remoteCallerNumber: data.from_number } })
      if(phoneContext==='romylabs')startRomyRing()
      else { playRing(); ringIntervalRef.current = setInterval(() => playRing(), 3000) }
      // Shows immediately as a fallback label ("Tax Professional" /
      // "Front Desk" from the IVR choice) — overwritten the instant a real
      // Client/Lead match comes back, same as before.
      setIncomingMatch(data.department ? { name: data.department, isDepartment: true } : null)
      incomingMatchRef.current = null
      if (phoneContext !== 'romylabs') {
        matchCallerToRecord(data.from_number).then(m => { incomingMatchRef.current = m; if (m) setIncomingMatch(m) })
      }

      // Give-up timer anchored to the row's created_at instead of "when
      // this browser noticed" — so every agent's timer converges on the
      // same wall-clock deadline regardless of poll skew. The server-side
      // claim in redirect-to-voicemail is the hard guarantee; this just
      // shrinks the race window.
      // RomyLabs voicemail deadline is owned by the IVR server, starting after menu selection.
      if(phoneContext==='romylabs')return
      const deadlineMs = extMatch ? EXT_DEADLINE_MS : GENERAL_DEADLINE_MS
      const remainingMs = Math.min(deadlineMs, Math.max(1500, deadlineMs - ageMs))
      inboundTimeoutRef.current = setTimeout(() => {
        if (pendingInboundRef.current?.callsid !== data.callsid) return
        supabase.functions.invoke('redirect-to-voicemail', { body: { callsid: data.callsid, phoneContext } })
          .then(({ error: e }) => e && console.error('redirect-to-voicemail error:', e))
        pendingInboundRef.current = null
        setIncomingCall(null)
        setIncomingMatch(null)
        stopRing()
      }, remainingMs)
    }, 4000)

    return () => { cancelled = true; clearInterval(poll); stopRing() }
  }, [relayStatus, calling])

  async function answerIncoming() {
    const row = pendingInboundRef.current
    if (!row || (phoneContext==='romylabs' && (endingRef.current || uiStartedRef.current))) return
    if (phoneContext === 'romylabs' && !/^\+\d{10,15}$/.test(String(callerNumberRef.current || ''))) {
      showCallToast('RomyLabs phone identity is not ready yet — the caller is still ringing.')
      return
    }
    if(phoneContext==='romylabs')intentionalEndRef.current=false
    if (inboundTimeoutRef.current) { clearTimeout(inboundTimeoutRef.current); inboundTimeoutRef.current = null }
    stopRing()

    // ── Atomic claim: only one agent wins, even if multiple click Answer
    // at the same instant. The second .eq('status','ringing') means this
    // update is a no-op for any agent who arrives after the first one
    // flipped the row to 'answered'. If data comes back empty, we lost the
    // race — silently dismiss the banner and let the winner handle the call.
    const agentName = user?.user_metadata?.name || user?.email?.split('@')[0] || 'Staff'
    // claimed_at lets receive-call's bridge_pop_claimed RPC pair agent
    // self-dials with claims in FIFO order — the fix for two simultaneous
    // held calls bridging the agent into the wrong caller's conference.
    const { data: claimed, error: claimErr } = await claimInbound(row, agentName)

    if (claimErr) console.error('incoming_calls claim error:', claimErr)

    if (!claimed || claimed.length === 0) {
      // Another agent claimed this call first — dismiss banner silently
      console.log('[answerIncoming] lost claim race for', row.callsid, '— another agent answered first')
      pendingInboundRef.current = null
      setIncomingCall(null)
      setIncomingMatch(null)
      return
    }

    // We won the claim — proceed with full answer flow
    const m = incomingMatchRef.current
    uiStartedRef.current = true
    setIncomingCall(null)
    setCalling(true)
    setElapsed(0)
    setLogForm(BLANK_LOG)
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)
    const activeEntry = {
      id: m?.id ?? null,
      name: (m && !m.isDepartment) ? m.name : (row.department ? `Incoming — ${row.department}` : 'Incoming Call'),
      first: 'Incoming', last: 'Call',
      phone: row.from_number || '—',
      status: 'Manual',
      entityType: (m && !m.isDepartment) ? m.entityType : null,
    }
    setActive(activeEntry)

    activeConferenceRef.current = row.conference_name || null
    activeInboundCallsidRef.current = row.callsid || null
    transferableCallsidRef.current = row.callsid || null
    setCanTransfer(!!row.callsid)
    callStartedAtRef.current = Date.now()
    persistCallSession({
      kind: 'inbound',
      conferenceName: row.conference_name || null,
      inboundCallsid: row.callsid || null,
      transferableCallsid: row.callsid || null,
      active: activeEntry,
      startedAt: callStartedAtRef.current,
    })

    // Server-side backup hangup detector for inbound calls — mirrors outboundPollRef.
    // When the caller hangs up, caller-hangup marks the row 'completed' or 'missed'.
    // The RELAY SDK hangup event is unreliable for the agent's self-dial leg, so
    // poll the DB every 3s as a guaranteed fallback to end the active call UI.
    const inboundCallsid = row.callsid
    if (inboundStatusPollRef.current) clearInterval(inboundStatusPollRef.current)
    inboundStatusPollRef.current = setInterval(async () => {
      const { data: row } = await fetchIncomingStatus(inboundCallsid)
      if (row?.status === 'completed' || row?.status === 'missed') {
        clearInterval(inboundStatusPollRef.current)
        inboundStatusPollRef.current = null
        if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true }))
          handleRemoteHangup()
      }
    }, 3000)

    // Bridge in using the exact same outbound-dial mechanism that's been
    // working reliably all day — the browser dials the business number
    // itself, and receive-call recognizes that self-dial and connects it
    // straight into this caller's hold conference instead of treating it
    // as a new customer call.
    try {
      if (!relayRef.current) throw new Error('Calling connection is not ready')
      const call = await relayRef.current.newCall({
        destinationNumber: callerNumberRef.current,
        callerNumber: callerNumberRef.current,
      })
      if (!call) throw new Error('SignalWire did not create the browser bridge')
      liveCallRef.current = call
      setMuted(false)
      setOnHold(false)
      pendingInboundRef.current = null
    } catch (err) {
      console.error('[answerIncoming] browser bridge failed:', err)
      if (phoneContext === 'romylabs') {
        await supabase.functions.invoke('romylabs-phone-state', {
          body:{ action:'release_claim', callsid:row.callsid }
        }).catch(() => {})
        await supabase.functions.invoke('redirect-to-voicemail', {
          body:{ callsid:row.callsid, phoneContext }
        }).catch(() => {})
      }
      clearPersistedCallSession()
      if (inboundStatusPollRef.current) { clearInterval(inboundStatusPollRef.current); inboundStatusPollRef.current = null }
      activeConferenceRef.current = null
      activeInboundCallsidRef.current = null
      transferableCallsidRef.current = null
      setCanTransfer(false)
      uiStartedRef.current = false
      clearInterval(timerRef.current)
      setCalling(false)
      setActive(null)
      setElapsed(0)
      pendingInboundRef.current = null
      showCallToast('Could not connect the browser call. Caller sent to voicemail.')
    }
  }

  function declineIncoming() {
    const row = pendingInboundRef.current
    if (inboundTimeoutRef.current) { clearTimeout(inboundTimeoutRef.current); inboundTimeoutRef.current = null }
    stopRing()
    setIncomingCall(null)
    setIncomingMatch(null)
    pendingInboundRef.current = null
    if (row?.callsid) {
      supabase.functions.invoke('redirect-to-voicemail', { body: { callsid: row.callsid, phoneContext } })
        .then(({ error }) => error && console.error('redirect-to-voicemail error:', error))
    }
  }

  function handleRemoteHangup() {
    if (uiStartedRef.current) {
      uiStartedRef.current = false
      clearInterval(timerRef.current)
      setCalling(false)
      setLogForm(f => ({ ...f, duration: formatTime(elapsedRef.current) }))
      setLogModal(true)
    }
  }

  async function joinAIGovernmentCall(session) {
    if (!session?.id || !session?.conference_name) {
      showCallToast('AI government call is missing its conference.')
      return false
    }
    if (calling || uiStartedRef.current) {
      showCallToast('Finish the current call before taking over the AI call.')
      return false
    }
    if (relayStatus !== 'ready' || !relayRef.current || !callerNumberRef.current) {
      showCallToast('Calling is not connected yet — wait a moment and try again.')
      return false
    }
    if (!['human_detected','takeover_requested'].includes(String(session.status || ''))) {
      showCallToast('The government representative is not waiting for takeover.')
      return false
    }

    const now = new Date().toISOString()
    const { data: claimed, error: claimErr } = await supabase
      .from('ai_government_call_sessions')
      .update({ status:'takeover_requested', updated_at:now })
      .eq('id', session.id)
      .in('status', ['human_detected','takeover_requested'])
      .select('id')
    if (claimErr || !claimed?.length) {
      showCallToast('This AI call is no longer available for takeover.')
      return false
    }

    const activeMeta = {
      id: session.client_id || null,
      name: session.client_name || session.agency || 'Government Call',
      phone: session.destination_number,
      entityType: session.client_id ? 'client' : 'manual',
      status: 'AI Government Call',
      aiGovernmentSessionId: session.id,
    }

    uiStartedRef.current = true
    activeAIGovSessionRef.current = session.id
    activeAIGovTenantRef.current = session.tenant_id || null
    activeInboundCallsidRef.current = null
    activeOutboundCallIdRef.current = session.outbound_call_id || null
    activeConferenceRef.current = session.conference_name
    callStartedAtRef.current = Date.now()
    setActive(activeMeta)
    setCalling(true)
    setElapsed(0)
    setLogForm(BLANK_LOG)
    timerRef.current = setInterval(() => setElapsed(v => v + 1), 1000)
    persistCallSession({
      kind:'outbound',
      conferenceName:session.conference_name,
      outboundCallId:session.outbound_call_id || null,
      active:activeMeta,
      startedAt:callStartedAtRef.current,
      aiGovernmentSessionId:session.id,
    })

    try {
      const call = await relayRef.current.newCall({
        destinationNumber: callerNumberRef.current,
        callerNumber: callerNumberRef.current,
      })
      liveCallRef.current = call
      activeCallRef.current = call
      setMuted(false)
      setOnHold(false)
      const joinedAt = new Date().toISOString()
      await supabase.from('ai_government_call_sessions')
        .update({ status:'human_joined', human_joined_at:joinedAt, updated_at:joinedAt })
        .eq('id', session.id)
      await supabase.from('ai_government_call_events').insert({
        tenant_id: session.tenant_id,
        session_id: session.id,
        event_type: 'human_joined',
        action: 'browser_takeover',
        meta: { email: user?.email || null },
      })
      showCallToast('☎ Government representative connected — you have the call.')
      return true
    } catch (err) {
      clearInterval(timerRef.current)
      uiStartedRef.current = false
      activeAIGovSessionRef.current = null
      activeAIGovTenantRef.current = null
      activeConferenceRef.current = null
      activeOutboundCallIdRef.current = null
      setCalling(false)
      setActive(null)
      setElapsed(0)
      clearPersistedCallSession()
      await supabase.from('ai_government_call_sessions')
        .update({ status:'human_detected', updated_at:new Date().toISOString() })
        .eq('id', session.id)
      console.error('[ai-government-call] browser takeover failed:', err)
      showCallToast('Could not join the government call: ' + (err?.message || err))
      return false
    }
  }

  function startCall(lead) {
    if(phoneContext==='romylabs' && (endingRef.current || uiStartedRef.current))return false
    if (relayStatus !== 'ready') { showCallToast('Calling isn\'t connected yet — wait a moment and try again.'); return false }
    const digits = lead.phone?.replace(/\D/g, '')
    if (!digits) { showCallToast('No phone number to call.'); return false }
    const destinationNumber = digits.length === 10 ? `+1${digits}` : `+${digits}`
    if (phoneContext==='romylabs' && !/^\+\d{10,15}$/.test(String(callerNumberRef.current||''))) {
      showCallToast('RomyLabs caller ID is not ready. No call was placed.')
      return false
    }

    if(phoneContext==='romylabs')intentionalEndRef.current=false
    uiStartedRef.current = true
    activeInboundCallsidRef.current = null
    activeOutboundCallIdRef.current = null
    callStartedAtRef.current = Date.now()
    setActive(lead)
    setCalling(true)
    setElapsed(0)
    setLogForm(BLANK_LOG)
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000)
    playRingback() // play US ringback tone while waiting to connect

    // Manual dial-pad calls don't know who they're calling yet — check
    // if the number matches an existing client/lead so the recap still
    // attaches to the right record once the call ends.
    if (phoneContext !== 'romylabs' && !lead.entityType && lead.status === 'Manual') {
      matchCallerToRecord(lead.phone).then(m => {
        if (m) setActive(prev => (prev === lead ? { ...lead, name: m.name, id: m.id, entityType: m.entityType } : prev))
      })
    }

    if (phoneContext === 'romylabs') {
      // Direct RELAY browser -> destination. There is no server-initiated
      // destination leg, self-dial, artificial conference or automatic hold.
      directOutboundRef.current = true
      const directAttempt = ++directOutboundAttemptRef.current
      directOutboundCallRef.current = null
      directRecordRequestedRef.current=false
      directBindRequestedRef.current=false
      conferenceModeRef.current=false
      setConferenceMode(false)
      setConferenceParticipants([])
      setInvite(null)
      setDirectOutbound(true)
      setDirectConnected(false)
      activeConferenceRef.current = null
      setCanTransfer(false)
      void (async()=>{
        try {
          const {data,error}=await supabase.functions.invoke('romylabs-phone-state',{
            body:{action:'direct_outbound_start',destination_number:destinationNumber,display_name:lead.name||lead.clientName||destinationNumber}
          })
          if(error||!data?.ok||!data?.id) throw new Error(data?.error||error?.message||'Unable to log outbound call')
          if(!uiStartedRef.current||!directOutboundRef.current||directAttempt!==directOutboundAttemptRef.current) {
            await supabase.functions.invoke('romylabs-phone-state',{body:{action:'direct_outbound_state',id:data.id,status:'completed'}})
            return
          }
          activeOutboundCallIdRef.current=data.id
          // The SDK originates exactly ONE customer-facing PSTN call.
          const call=await relayRef.current.newCall({
            destinationNumber,
            callerNumber:callerNumberRef.current,
          })
          if(!call) throw new Error('SignalWire did not start the direct call')
          if(!uiStartedRef.current||!directOutboundRef.current||directAttempt!==directOutboundAttemptRef.current){
            call.hangup?.()
            await supabase.functions.invoke('romylabs-phone-state',{body:{action:'direct_outbound_state',id:data.id,status:'completed'}})
            return
          }
          directOutboundCallRef.current=call
          liveCallRef.current=call
          activeCallRef.current=call
          setMuted(false)
          setOnHold(false)
        }catch(err){
          console.error('[direct-outbound] call creation failed',err)
          showCallToast('Call failed: '+(err?.message||err))
          await cancelCall()
        }
      })()
      return true
    }

    // Recorded-outbound path: start-outbound-call originates the real leg
    // to the destination (routed through outbound-leg into a recorded
    // conference), then the browser self-dials the business number —
    // same proven bridge mechanism answerIncoming() already uses —
    // and receive-call's isAgentJoin branch bridges us into that same
    // conference once it sees the pending outbound_calls row.
    supabase.functions.invoke('start-outbound-call', {
      body: {
        destinationNumber,
        displayName: lead.name || lead.clientName || lead.phone || destinationNumber,
        entityType: lead.entityType || (lead.status === 'Manual' ? 'manual' : null),
        callerIdPreference: outboundCallerId,
        phoneContext,
      }
    })
      .then(async ({ data, error }) => {
        let responseData = data
        if (error && !responseData && typeof error?.context?.json === 'function') {
          try { responseData = await error.context.json() } catch (_) {}
        }
        if (error || !responseData?.ok) {
          showCallToast('Call failed: ' + (responseData?.error || error?.message || 'unknown error'))
          cancelCall()
          return
        }
        activeConferenceRef.current = responseData.conferenceName || null
        activeOutboundCallIdRef.current = responseData.outboundCallId || null
        transferableCallsidRef.current = responseData.clientCallsid || null
        setCanTransfer(!!responseData.clientCallsid)
        persistCallSession({
          kind: 'outbound',
          conferenceName: responseData.conferenceName || null,
          outboundCallId: responseData.outboundCallId || null,
          transferableCallsid: responseData.clientCallsid || null,
          active: lead,
          startedAt: callStartedAtRef.current || Date.now(),
        })
        // Server-confirmed backup for noticing this call has truly ended,
        // independent of the RELAY SDK's own (sometimes unreliable)
        // call.state events. outbound-call-status writes 'completed' here
        // once SignalWire reports the destination leg as done, whatever
        // the reason. Cleared in finalizeCallEnd.
        if (activeConferenceRef.current) {
          const conf = activeConferenceRef.current
          outboundPollRef.current = setInterval(async () => {
            const { data: row } = await fetchOutboundStatus(conf)
            if (row?.status === 'completed') {
              if (await finalizeCallEnd({ alreadyHungUp: true, skipConferenceKill: true }))
                handleRemoteHangup()
            }
          }, 3000)
        }
        // Deliberate pause before the browser self-dials the business number.
        // This self-dial is itself a second outbound SignalWire origination
        // on top of the start-outbound-call REST leg above. Firing them
        // back-to-back was confirmed via SignalWire's own call history to
        // self-collide and exceed the space-wide outbound rate limit on
        // every single attempt, even fully isolated with nothing else
        // running. Spacing them out clears the rate window. If the call
        // gets cancelled during the wait, cancelCall() already tore down
        // the conference via activeConferenceRef.current, so just bail.
        setTimeout(() => {
          if (!uiStartedRef.current) return
          relayRef.current?.newCall({
            destinationNumber: callerNumberRef.current,
            callerNumber: callerNumberRef.current,
          }).then(call => { liveCallRef.current = call; setMuted(false); setOnHold(false) })
            .catch(err => { showCallToast('Could not connect: ' + (err?.message || err)); cancelCall() })
        }, 1500)
      })
    return true
  }

  // Shared teardown for every path a call can end on: agent clicks End,
  // agent clicks Cancel, or the far end hangs up on their own (caught by
  // the signalwire.notification listener above). All three need to do the
  // exact same cleanup -- hang up the live leg (unless it already ended
  // itself), terminate the conference server-side as a backup to the
  // browser SDK's known-unreliable .hangup(), and mark incoming_calls
  // completed so a stale row can never hijack the next agent-join. Having
  // one shared function means these three paths can't drift out of sync
  // with each other again.
  async function finalizeCallEnd({ alreadyHungUp, skipConferenceKill = false }) {
    stopRingback()
    if (outboundPollRef.current) { clearInterval(outboundPollRef.current); outboundPollRef.current = null }
    if (inboundStatusPollRef.current) { clearInterval(inboundStatusPollRef.current); inboundStatusPollRef.current = null }

    // Do not strand a guest in the isolated consult waiting room on End Call.
    // The provider guest callback also has a hard 120-second time limit for
    // browser crashes and other failures outside this cleanup path.
    if (conferenceInviteRef.current && ['ringing','answered'].includes(conferenceInviteRef.current.status)) {
      const cancelled = await cancelConferenceInvite()
      if (cancelled?.error) {
        console.error('[conference] guest cancellation could not be confirmed:', cancelled.error)
        showCallToast('Guest cancellation is unconfirmed; waiting room will time out automatically.')
      }
    }

    // Kill the provider conference BEFORE tearing down the browser leg.
    // Hanging up the agent/browser leg first can strand the remote party alone
    // in the conference (audibly on hold) if the SDK hangup promise stalls.
    const directOutbound=directOutboundRef.current
    const directAuditId=(directOutbound||conferenceMode)?activeOutboundCallIdRef.current:null
    const conf = activeConferenceRef.current
    if (conf && !skipConferenceKill) {
      const providerEnded = await endConferenceWithRetry(conf)
      if (!providerEnded) return false
    }

    if (!alreadyHungUp && liveCallRef.current) {
      try {
        await Promise.race([
          Promise.resolve(liveCallRef.current.hangup?.()),
          new Promise(resolve => setTimeout(resolve, 1500)),
        ])
      } catch (e) { console.warn('browser leg hangup failed:', e) }
    }
    liveCallRef.current = null
    activeCallRef.current = null
    if (directOutbound) {
      directOutboundRef.current=false
      directOutboundAttemptRef.current++
      directOutboundCallRef.current=null
      directRecordRequestedRef.current=false
      directBindRequestedRef.current=false
      setDirectOutbound(false)
      setDirectConnected(false)
      if (directAuditId) {
        const {error}=await supabase.functions.invoke('romylabs-phone-state',{
          body:{action:'direct_outbound_state',id:directAuditId,status:'completed'}
        })
        if(error)console.error('[direct-outbound] completion audit failed',error)
      }
    }

    conferenceMigrationRef.current=false
    conferenceModeRef.current=false
    conferenceOldCallRef.current=null
    conferenceBusyRef.current=false
    setConferenceBusy(false)
    setConferenceMode(false)
    setConferenceParticipants([])
    setInvite(null)
    clearPersistedCallSession()
    const aiGovSessionId = activeAIGovSessionRef.current
    const aiGovTenantId = activeAIGovTenantRef.current
    activeAIGovSessionRef.current = null
    activeAIGovTenantRef.current = null
    if (aiGovSessionId) {
      const endedAt = new Date().toISOString()
      await supabase.from('ai_government_call_sessions')
        .update({ status:'completed', ended_at:endedAt, updated_at:endedAt })
        .eq('id', aiGovSessionId)
        .in('status', ['human_detected','takeover_requested','human_joined'])
      await supabase.from('ai_government_call_events').insert({
        tenant_id: aiGovTenantId,
        session_id: aiGovSessionId,
        event_type: 'human_completed',
        action: 'conference_ended_by_staff',
        meta: { email: user?.email || null },
      }).then(({ error }) => error && console.warn('[ai-government-call] completion event skipped:', error.message))
    }
    callStartedAtRef.current = null
    activeConferenceRef.current = null
    setMuted(false)
    setOnHold(false)
    setCanTransfer(false)
    transferableCallsidRef.current = null

    const inboundCallsid = activeInboundCallsidRef.current
    activeInboundCallsidRef.current = null
    if (inboundCallsid) await completeInboundState(inboundCallsid)
    return true
  }

  async function endCall(opts = {}) {
    if (endingRef.current) return false
    endingRef.current = true
    if(phoneContext==='romylabs'){intentionalEndRef.current=true;legRecoveryPendingRef.current=false;clearPersistedCallSession();for(const leg of [liveCallRef.current,activeCallRef.current])if(leg?.id)retiredLegsRef.current.add(leg.id)}
    setEnding(true)
    try {
      const ended = await finalizeCallEnd({ alreadyHungUp: false, skipConferenceKill: !!opts.skipConferenceKill })
      if (!ended) return false
      uiStartedRef.current = false
      clearInterval(timerRef.current)
      setCalling(false)
      setLogForm(f => ({ ...f, duration: formatTime(elapsedRef.current) }))
      setLogModal(true)
      return true
    } finally {
      endingRef.current = false
      setEnding(false)
    }
  }

  async function cancelCall() {
    if (endingRef.current) return false
    endingRef.current = true
    if(phoneContext==='romylabs'){intentionalEndRef.current=true;legRecoveryPendingRef.current=false;clearPersistedCallSession();for(const leg of [liveCallRef.current,activeCallRef.current])if(leg?.id)retiredLegsRef.current.add(leg.id)}
    setEnding(true)
    try {
      const ended = await finalizeCallEnd({ alreadyHungUp: false })
      if (!ended) return false
      activeOutboundCallIdRef.current = null
      uiStartedRef.current = false
      clearInterval(timerRef.current)
      setCalling(false)
      setActive(null)
      setElapsed(0)
      return true
    } finally {
      endingRef.current = false
      setEnding(false)
    }
  }

  async function saveCallLog(onSaved) {
    if (!active) return
    setSaving(true)

    if (phoneContext === 'romylabs') {
      const direction = activeOutboundCallIdRef.current ? 'Outbound' : 'Inbound'
      const { data, error } = await supabase.functions.invoke('romylabs-phone-state', {
        body: {
          action: 'save_log',
          raw_call_id: activeOutboundCallIdRef.current || null,
          client_name: active.name || 'RomyLabs Call',
          phone: active.phone || '',
          outcome: logForm.outcome,
          notes: logForm.notes,
          duration: logForm.duration || formatTime(elapsed),
          direction,
        }
      })
      setSaving(false)
      if (error || data?.error) {
        showCallToast('Error: ' + (data?.error || error?.message || 'Unable to save call log'))
        return
      }
      const record = {
        clientName: active.name || 'RomyLabs Call',
        phone: active.phone || '',
        outcome: logForm.outcome,
        notes: logForm.notes,
        duration: logForm.duration || formatTime(elapsed),
        direction,
      }
      showCallToast('Call logged!')
      setLogModal(false)
      activeOutboundCallIdRef.current = null
      setActive(null)
      setElapsed(0)
      onSaved?.(record)
      return
    }
    const record = {
      leadId: active.id,
      clientName: active.name || `${active.first || ''} ${active.last || ''}`.trim(),
      phone: active.phone,
      outcome: logForm.outcome,
      notes: logForm.notes,
      duration: logForm.duration || formatTime(elapsed),
      created_at: new Date().toISOString()
    }
    const outboundCallId = activeOutboundCallIdRef.current
    let error = null
    if (outboundCallId) {
      // outbound_calls -> calllog is automatic and keyed by raw_call_id.
      // Enrich that durable row with the human recap rather than creating
      // a second history entry.
      const { data: updated, error: updateError } = await supabase.from('calllog')
        .update({
          leadId: record.leadId,
          clientName: record.clientName,
          phone: record.phone,
          outcome: record.outcome,
          notes: record.notes,
          duration: record.duration,
          direction: 'Outbound',
        })
        .eq('raw_call_id', outboundCallId)
        .select('id')
      error = updateError
      if (!error && (!updated || updated.length === 0)) {
        const fallback = await supabase.from('calllog').insert([{ ...record, raw_call_id: outboundCallId, direction: 'Outbound' }])
        error = fallback.error
      }
    } else {
      const inserted = await supabase.from('calllog').insert([record])
      error = inserted.error
    }
    setSaving(false)
    if (error) { showCallToast('Error: ' + error.message); return }

    // Also drop the note into the actual Client/Lead notes timeline (not
    // just buried in the call log), so it shows up where Romy/Dana/Yesenia
    // already look. client_notes keys off the name; lead_notes needs the
    // real lead id, so only leads with a known id get one.
    if (record.notes?.trim()) {
      const author = user?.user_metadata?.name || user?.email?.split('@')[0] || 'Staff'
      const noteLine = `[${record.outcome}, ${record.duration}] ${record.notes.trim()}`
      if (active.entityType === 'client') {
        await supabase.from('client_notes').insert({
          clientname: record.clientName, text: noteLine, author,
        }).then(({ error: e }) => e && console.error('client_notes insert error:', e))
      } else if (active.entityType === 'lead' && active.id) {
        await supabase.from('lead_notes').insert([{
          lead_id: active.id, lead_name: record.clientName, text: noteLine,
          type: 'Call', author, created_at: new Date().toISOString(),
        }]).then(({ error: e }) => e && console.error('lead_notes insert error:', e))
      }
    }

    // Only a real lead with a real lead id may advance the lead pipeline.
    // Government/reference calls, manual dials and other non-client calls
    // must never create or mutate lead state.
    if (active.entityType === 'lead' && active.id) {
      if (logForm.outcome === 'Converted') {
        await advanceLeadStatus(supabase, active.name, 'Consultation Scheduled')
      }
      if (logForm.outcome === 'Callback Requested') {
        await supabase.from('leads').update({ status: 'Contacted' }).eq('id', active.id)
      }
    }

    showCallToast('Call logged!')
    setLogModal(false)

    // Log to activity_log
    const _callActor = user?.user_metadata?.name || user?.email?.split('@')[0] || 'Staff'
    import('../lib/activityLog').then(({ logActivity }) => {
      logActivity(supabase, {
        employeeName: _callActor,
        employeeEmail: user?.email,
        action: 'call_logged',
        category: 'call',
        description: `Call with ${record.clientName} — ${record.outcome} (${record.duration})`,
        entityName: record.clientName,
        meta: { outcome: record.outcome, duration: record.duration, phone: record.phone }
      }).catch(() => {})
    })

    if (active.status === 'Client Queue') {
      try {
        const q = JSON.parse(sessionStorage.getItem('dialerQueue') || '[]')
        const next = q.filter(e => e.phone !== active.phone)
        sessionStorage.setItem('dialerQueue', JSON.stringify(next))
      } catch { /* no-op */ }
    }

    activeOutboundCallIdRef.current = null
    setActive(null)
    setElapsed(0)
    onSaved?.(record)
  }

  function closeLogModalWithoutSaving() {
    activeOutboundCallIdRef.current = null
    setLogModal(false)
    setActive(null)
  }

  const value = {
    phoneContext,
    ringAudioStatus, ringVolume, setRingVolume, ringtone, setRingtone, testRingtone:()=>startRomyRing(true),
    relayStatus, incomingCall, incomingMatch, calling, ending, active, elapsed,
    outboundCallerId, setOutboundCallerId,
    logForm, setLogForm, logModal, setLogModal, saving, callToast,
    OUTCOMES, formatTime,
    answerIncoming, declineIncoming, startCall, joinAIGovernmentCall, endCall, cancelCall,
    muted, toggleMute, onHold, holdBusy, toggleHold, addParticipant, transferCall, canTransfer,
    directOutbound, directConnected,
    conferenceMode, conferenceBusy, conferenceParticipants, conferenceInvite,
    refreshConferenceParticipants, removeConferenceParticipant,
    mergeConferenceInvite, cancelConferenceInvite,
    sendDTMF: (digit) => {
      if (activeCallRef.current?.dtmf) {
        console.log('[DTMF] sending digit:', digit, 'via call object:', activeCallRef.current)
        activeCallRef.current.dtmf(digit)
      } else {
        console.warn('[DTMF] no active call ref — call object:', activeCallRef.current)
      }
    },
    saveCallLog, closeLogModalWithoutSaving,
  }

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}

