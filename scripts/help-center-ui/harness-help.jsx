import './src/index.css'
import React from 'react'
import { createRoot } from 'react-dom/client'
import HelpCenter from './src/pages/HelpCenter.jsx'
import * as C from './src/lib/helpCenter/tcrHelpContent.js'
createRoot(document.getElementById('root')).render(React.createElement(HelpCenter,{content:C}))
