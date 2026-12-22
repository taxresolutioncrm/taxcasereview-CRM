import './src/index.css'
import React from 'react'
import { createRoot } from 'react-dom/client'
import HelpCenter from './src/pages/HelpCenter.jsx'
// Test harness only (never part of the app build): picks one office's content by ?o=
import tcr from './help-content/tcr.json'
import taxres from './help-content/taxres.json'
import centurion from './help-content/centurion.json'
const o = new URLSearchParams(location.search).get('o') || 'tcr'
const C = { tcr, taxres, centurion }[o]
window.__downloads = 0
createRoot(document.getElementById('root')).render(React.createElement(HelpCenter, { content: C, onDownload: () => { window.__downloads++ } }))
