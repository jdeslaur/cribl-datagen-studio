import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@capra/theme/base.css'
import '@capra/core/styles.css'
import '@capra/icons/styles.css'
import App from './App'
import './app.css'
import { installThemeBridge } from '@cribl-datagen/app-kit/hostTheme'
import { getCriblBasePath } from '@cribl-datagen/app-kit/cribl'

// Install before the first render: CRIBL_APP_LAYOUT can arrive as early as
// shortly after this document loads, so the listener must already be attached.
installThemeBridge()

const el = document.getElementById('root')
if (!el) throw new Error('#root missing from index.html')

createRoot(el).render(
  <StrictMode>
    <BrowserRouter basename={getCriblBasePath()}>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
