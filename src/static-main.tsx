import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StaticApp } from './StaticApp'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode><StaticApp /></StrictMode>,
)
