import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import React from 'react'
import {renderToString} from 'react-dom/server'
import {createMemoryRouter,RouterProvider,useBlocker} from 'react-router-dom'
const app=readFileSync('src/App.jsx','utf8')
const clients=readFileSync('src/pages/Clients.jsx','utf8')
const guard=readFileSync('src/components/ClientVisitGuard.jsx','utf8')
assert.ok(app.includes("createBrowserRouter([{ path: '*', element: <AuthRouter /> }]"))
assert.ok(app.includes('<RouterProvider router={appRouter} />'))
assert.ok(!app.includes('<BrowserRouter'))
assert.ok(guard.includes('useBlocker('))
assert.ok(clients.includes('<ClientVisitGuard clientId={c.id} tenantId={myTenantId} />'))
assert.ok(!clients.includes("setDetail(null);navigate('/clients',{replace:true})"))
function Probe(){useBlocker(true);return React.createElement('span',null,'client route mounted')}
const router=createMemoryRouter([{path:'*',element:React.createElement(Probe)}],{initialEntries:['/clients/test']})
assert.match(renderToString(React.createElement(RouterProvider,{router})),/client route mounted/)
router.dispose()
console.log('PASS client route data-router compatibility and retained documentation guard')
