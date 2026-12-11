import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Breadcrumb, Breadcrumbs, PageHeader, RouterProvider, TabNav } from '@capra/core'
import BaselineView from './views/Baseline'
import RosterView from './views/Roster'

// `key` only matches `activeKey` to mark the current tab; navigation is driven
// entirely by `href`, which is easy to miss since both are required.
const TABS = [
  { key: '/', name: 'Generate baseline', href: '/' },
  { key: '/roster', name: 'Identity roster', href: '/roster' },
]

export default function App() {
  const navigate = useNavigate()
  const location = useLocation()

  return (
    <RouterProvider navigate={navigate}>
      <main className="app-shell">
        <PageHeader
          breadcrumbs={
            <Breadcrumbs>
              <Breadcrumb>UEBA Baseline</Breadcrumb>
            </Breadcrumbs>
          }
          navigation={
            <TabNav aria-label="UEBA Baseline sections" activeKey={location.pathname} items={TABS} />
          }
        />
        <div className="app-body">
          <Routes>
            <Route path="/" element={<BaselineView />} />
            <Route path="/roster" element={<RosterView />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </RouterProvider>
  )
}
