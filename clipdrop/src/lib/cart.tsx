import * as React from 'react'
import type { Speed } from './types'

export interface CartItem {
  product_id: string; name: string; brand: string; image_url: string | null
  price_cents: number; quantity: number; substitution_note: string
}
export interface Cart { storeId: string | null; storeName: string | null; items: CartItem[]; speed: Speed; notes: string }

const EMPTY: Cart = { storeId: null, storeName: null, items: [], speed: 'standard', notes: '' }
const KEY = 'clipdrop.cart'

interface CartApi {
  cart: Cart
  count: number
  /** Display-only estimate; the server recalculates every price at checkout. */
  estimateCents: number
  setStore: (id: string, name: string) => void
  add: (item: Omit<CartItem, 'quantity' | 'substitution_note'>, qty?: number, note?: string) => void
  setQty: (productId: string, qty: number) => void
  setNote: (productId: string, note: string) => void
  remove: (productId: string) => void
  setSpeed: (s: Speed) => void
  setNotes: (n: string) => void
  replace: (c: Partial<Cart>) => void
  clear: () => void
}

const CartContext = React.createContext<CartApi | null>(null)

function load(): Cart {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY
  } catch {
    return EMPTY
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = React.useState<Cart>(load)
  React.useEffect(() => { localStorage.setItem(KEY, JSON.stringify(cart)) }, [cart])
  // Keep tabs in sync.
  React.useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === KEY) setCart(load()) }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])

  const api = React.useMemo<CartApi>(() => ({
    cart,
    count: cart.items.reduce((n, i) => n + i.quantity, 0),
    estimateCents: cart.items.reduce((n, i) => n + i.price_cents * i.quantity, 0),
    setStore: (id, name) => setCart((c) => (c.storeId === id ? { ...c, storeName: name } : { ...c, storeId: id, storeName: name, items: [] })),
    add: (item, qty = 1, note = '') => setCart((c) => {
      const existing = c.items.find((i) => i.product_id === item.product_id)
      const items = existing
        ? c.items.map((i) => i.product_id === item.product_id ? { ...i, ...item, quantity: Math.min(50, i.quantity + qty), substitution_note: note || i.substitution_note } : i)
        : [...c.items, { ...item, quantity: Math.min(50, qty), substitution_note: note }]
      return { ...c, items }
    }),
    setQty: (id, qty) => setCart((c) => ({ ...c, items: qty <= 0 ? c.items.filter((i) => i.product_id !== id)
      : c.items.map((i) => (i.product_id === id ? { ...i, quantity: Math.min(50, qty) } : i)) })),
    setNote: (id, note) => setCart((c) => ({ ...c, items: c.items.map((i) => (i.product_id === id ? { ...i, substitution_note: note.slice(0, 200) } : i)) })),
    remove: (id) => setCart((c) => ({ ...c, items: c.items.filter((i) => i.product_id !== id) })),
    setSpeed: (speed) => setCart((c) => ({ ...c, speed })),
    setNotes: (notes) => setCart((c) => ({ ...c, notes: notes.slice(0, 500) })),
    replace: (next) => setCart((c) => ({ ...c, ...next })),
    clear: () => setCart((c) => ({ ...EMPTY, storeId: c.storeId, storeName: c.storeName, speed: c.speed })),
  }), [cart])

  return <CartContext.Provider value={api}>{children}</CartContext.Provider>
}

export function useCart() {
  const ctx = React.useContext(CartContext)
  if (!ctx) throw new Error('useCart outside CartProvider')
  return ctx
}
