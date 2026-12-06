import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { SoundProvider } from './audio/SoundProvider'
import { AuthProvider } from './chess/api/AuthProvider'
import { BoardProvider } from './chess/BoardProvider'
import { CoachSettingsProvider } from './chess/CoachSettingsProvider'
import { ThemeProvider } from './theme/ThemeProvider'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <SoundProvider>
          <CoachSettingsProvider>
            <AuthProvider>
              <BoardProvider>
                <App />
              </BoardProvider>
            </AuthProvider>
          </CoachSettingsProvider>
        </SoundProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
)
