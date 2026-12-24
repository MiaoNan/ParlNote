import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
// After styles.css, whose rules it overrides. In the other order the handout prints blank.
import './export/print.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
