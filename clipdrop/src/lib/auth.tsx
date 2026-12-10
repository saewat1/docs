import * as React from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'
import { rpc } from './api'
import type { Me, Role } from './types'
import { forgetPushOnSignOut, syncPushSubscription } from './push'

interface AuthState {
  session: Session | null
  ready: boolean
  me: Me | undefined
  meLoading: boolean
  meError: Error | null
  hasRole: (r: Role) => boolean
  homePath: string
  refreshMe: () => Promise<unknown>
  signOut: () => Promise<void>
}

const AuthContext = React.createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = React.useState<Session | null>(null)
  const [ready, setReady] = React.useState(false)
  const qc = useQueryClient()

  React.useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true) })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s)
      setReady(true)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const userId = session?.user.id
  // Alerts follow whoever is signed in on this device.
  React.useEffect(() => { if (userId) void syncPushSubscription() }, [userId])
  const meQuery = useQuery({
    queryKey: ['me', userId],
    queryFn: () => rpc<Me>('get_me'),
    enabled: Boolean(userId),
    staleTime: 30_000,
  })

  const me = meQuery.data
  const hasRole = React.useCallback((r: Role) => Boolean(me?.roles.includes(r)), [me])
  const homePath = !me ? '/welcome' : me.roles.includes('admin') ? '/admin'
    : me.roles.includes('driver') ? (me.driver?.onboarding_complete ? '/driver' : '/driver/onboarding') : '/home'

  const value: AuthState = {
    session, ready, me, meLoading: meQuery.isLoading, meError: meQuery.error as Error | null, hasRole, homePath,
    refreshMe: () => meQuery.refetch(),
    signOut: async () => {
      await forgetPushOnSignOut()
      await supabase.auth.signOut()
      qc.clear()
      localStorage.removeItem('clipdrop.cart')
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = React.useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}
