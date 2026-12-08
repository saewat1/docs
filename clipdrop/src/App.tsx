import * as React from 'react'
import { createBrowserRouter, Navigate, RouterProvider, useRouteError, Link } from 'react-router'
import { AdminShell, BarberShell, DriverShell, RequireRole } from '@/components/shell'
import { LoadingPage } from '@/components/states'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth'

// Route-level code splitting keeps the barber bundle small on phones.
const lazy = (f: () => Promise<{ default: React.ComponentType }>) => { const C = React.lazy(f); return <React.Suspense fallback={<LoadingPage />}><C /></React.Suspense> }

function RootRedirect() {
  const { session, ready, me, meLoading, homePath } = useAuth()
  if (!ready || (session && (meLoading || !me))) return <LoadingPage />
  return <Navigate to={session ? homePath : '/welcome'} replace />
}

function RouteError() {
  const err = useRouteError() as { status?: number; statusText?: string; message?: string } | undefined
  const notFound = err?.status === 404
  if (!notFound) console.error(err)
  return (
    <div className="grid min-h-dvh place-items-center p-6 text-center">
      <div className="max-w-sm">
        <p className="eyebrow">{notFound ? '404' : 'Something went wrong'}</p>
        <h1 className="mt-1 text-2xl font-bold">{notFound ? 'Page not found' : 'This page hit an error'}</h1>
        <p className="mt-2 text-ink-3">{notFound ? "The link may be old or mistyped." : 'Try again — if it keeps happening, contact support.'}</p>
        <div className="mt-5 flex justify-center gap-2">
          <Button asChild><Link to="/">Go home</Link></Button>
          {!notFound && <Button variant="outline" onClick={() => location.reload()}>Reload</Button>}
        </div>
      </div>
    </div>
  )
}

const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <RootRedirect /> },
      { path: '/welcome', element: lazy(() => import('@/pages/auth/welcome')) },
      { path: '/login', element: lazy(() => import('@/pages/auth/login')) },
      { path: '/signup', element: lazy(() => import('@/pages/auth/signup')) },
      { path: '/forgot-password', element: lazy(() => import('@/pages/auth/forgot')) },
      { path: '/reset-password', element: lazy(() => import('@/pages/auth/reset')) },
      {
        element: <BarberShell />,
        children: [
          { path: '/home', element: lazy(() => import('@/pages/barber/home')) },
          { path: '/stores', element: lazy(() => import('@/pages/barber/stores')) },
          { path: '/shop', element: lazy(() => import('@/pages/barber/shop')) },
          { path: '/product/:id', element: lazy(() => import('@/pages/barber/product')) },
          { path: '/cart', element: lazy(() => import('@/pages/barber/cart')) },
          { path: '/checkout', element: lazy(() => import('@/pages/barber/checkout')) },
          { path: '/orders', element: lazy(() => import('@/pages/barber/orders')) },
          { path: '/orders/:id', element: lazy(() => import('@/pages/barber/order')) },
          { path: '/orders/:id/receipt', element: lazy(() => import('@/pages/barber/receipt')) },
          { path: '/membership', element: lazy(() => import('@/pages/barber/membership')) },
          { path: '/account', element: lazy(() => import('@/pages/barber/account')) },
          { path: '/account/addresses', element: lazy(() => import('@/pages/barber/addresses')) },
        ],
      },
      { path: '/driver/onboarding', element: <RequireRole role="driver">{lazy(() => import('@/pages/driver/onboarding'))}</RequireRole> },
      {
        element: <DriverShell />,
        children: [
          { path: '/driver', element: lazy(() => import('@/pages/driver/home')) },
          { path: '/driver/offers/:offerId', element: lazy(() => import('@/pages/driver/offer')) },
          { path: '/driver/active', element: lazy(() => import('@/pages/driver/active')) },
          { path: '/driver/earnings', element: lazy(() => import('@/pages/driver/earnings')) },
          { path: '/driver/payouts', element: lazy(() => import('@/pages/driver/payouts')) },
          { path: '/driver/profile', element: lazy(() => import('@/pages/driver/profile')) },
        ],
      },
      {
        element: <AdminShell />,
        children: [
          { path: '/admin', element: lazy(() => import('@/pages/admin/overview')) },
          { path: '/admin/orders', element: lazy(() => import('@/pages/admin/orders')) },
          { path: '/admin/orders/:orderId', element: lazy(() => import('@/pages/admin/order')) },
          { path: '/admin/stores', element: lazy(() => import('@/pages/admin/stores')) },
          { path: '/admin/catalog', element: lazy(() => import('@/pages/admin/catalog')) },
          { path: '/admin/users', element: lazy(() => import('@/pages/admin/users')) },
          { path: '/admin/subscriptions', element: lazy(() => import('@/pages/admin/subscriptions')) },
          { path: '/admin/payouts', element: lazy(() => import('@/pages/admin/payouts')) },
          { path: '/admin/settings', element: lazy(() => import('@/pages/admin/settings')) },
        ],
      },
      { path: '*', element: <RouteError /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
