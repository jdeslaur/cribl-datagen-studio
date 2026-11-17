import { useState } from 'react'
import Browse from './views/Browse'
import Reverse from './views/Reverse'
import ScenarioView from './views/Scenario'

type Tab = 'browse' | 'reverse' | 'scenario'

export default function App() {
  const [tab, setTab] = useState<Tab>('browse')
  return (
    <div className="app">
      <header className="top">
        <h1>Datagen Studio</h1>
        <span className="sub">source logs reconstructed from parser definitions</span>
        <nav className="tabs">
          <button aria-current={tab === 'browse'} onClick={() => setTab('browse')}>
            Browse corpus
          </button>
          <button aria-current={tab === 'reverse'} onClick={() => setTab('reverse')}>
            Reverse a parser
          </button>
          <button aria-current={tab === 'scenario'} onClick={() => setTab('scenario')}>
            Attack scenarios
          </button>
        </nav>
      </header>
      <main>
        {tab === 'browse' && <Browse />}
        {tab === 'reverse' && <Reverse />}
        {tab === 'scenario' && <ScenarioView />}
      </main>
    </div>
  )
}
