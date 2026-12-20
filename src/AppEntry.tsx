import { lazy, Suspense } from 'react'

const App = lazy(() => window.location.pathname.startsWith('/player')
  ? import('./PlayerApp.tsx')
  : import('./App.tsx'))

export default function AppEntry() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>Loading LumaScreen...</div>}>
      <App />
    </Suspense>
  )
}
