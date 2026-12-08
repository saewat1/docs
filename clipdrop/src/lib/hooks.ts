import { useQuery } from '@tanstack/react-query'
import { rpc } from './api'
import type { Address, OrderSummary, PublicSettings, Store } from './types'

export const useStores = (coords?: { lat: number; lng: number } | null) =>
  useQuery({ queryKey: ['stores', coords?.lat ?? null, coords?.lng ?? null],
    queryFn: () => rpc<Store[]>('list_stores', { _lat: coords?.lat ?? null, _lng: coords?.lng ?? null }), staleTime: 60_000 })

export const useAddresses = () => useQuery({ queryKey: ['addresses'], queryFn: () => rpc<Address[]>('list_addresses') })
export const useMyOrders = () => useQuery({ queryKey: ['my-orders'], queryFn: () => rpc<OrderSummary[]>('my_orders', { _limit: 100 }) })
export const usePublicSettings = () => useQuery({ queryKey: ['settings-public'], queryFn: () => rpc<PublicSettings>('get_public_settings'), staleTime: 300_000 })
