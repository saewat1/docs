import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { AuthProvider } from '@/lib/auth'
import { CartProvider } from '@/lib/cart'
import { isConfigured } from '@/lib/config'
import { ApiError } from '@/lib/api'
import App from './App'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // Don't retry permission/validation errors; do retry flaky network once or twice.
      retry: (count, err) => !(err instanceof ApiError && err.status != null && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
})

function NotConfigured() {
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div className="max-w-md rounded-[var(--radius-card)] border border-line bg-surface p-6">
        <h1 className="text-xl font-bold">ClipDrop isn't configured</h1>
        <p className="mt-2 text-sm text-ink-3">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see <code>.env.example</code>), or run <code>npm run local</code> for the local demo stack.</p>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isConfigured ? (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <CartProvider>
            <App />
            <Toaster position="top-center" richColors closeButton toastOptions={{ style: { fontFamily: 'inherit' } }} />
          </CartProvider>
        </AuthProvider>
      </QueryClientProvider>
    ) : <NotConfigured />}
  </React.StrictMode>,
)
