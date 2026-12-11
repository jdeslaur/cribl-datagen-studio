import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Breadcrumb, Breadcrumbs, PageHeader, RouterProvider, TabNav } from '@capra/core'
import Browse from './views/Browse'
import Reverse from './views/Reverse'
import ScenarioView from './views/Scenario'

// `key` only matches `activeKey` to mark the current tab; navigation is
// driven entirely by `href`, which is easy to miss since both are required.
const TABS = [
  { key: '/', name: 'Browse corpus', href: '/' },
  { key: '/reverse', name: 'Reverse a parser', href: '/reverse' },
  { key: '/scenario', name: 'Attack scenarios', href: '/scenario' },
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
              <Breadcrumb>Datagen Studio</Breadcrumb>
            </Breadcrumbs>
          }
          navigation={
            <TabNav aria-label="Datagen Studio sections" activeKey={location.pathname} items={TABS} />
          }
        />
        <div className="app-body">
          <Routes>
            <Route path="/" element={<Browse />} />
            <Route path="/reverse" element={<Reverse />} />
            <Route path="/scenario" element={<ScenarioView />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
    </RouterProvider>
  )
}
