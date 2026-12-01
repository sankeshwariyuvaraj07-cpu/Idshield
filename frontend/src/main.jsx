import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import DefenseConsole from './DefenseConsole.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <DefenseConsole />
  </StrictMode>,
)
