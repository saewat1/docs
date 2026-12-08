import * as React from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { PackageSearch, Search, Store as StoreIcon } from 'lucide-react'
import { PageHeader } from '@/components/shell'
import { StoreBar } from '@/components/store-gate'
import { ProductCard } from '@/components/product-card'
import { Chips } from '@/components/ui/tabs'
import { Input, Select } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, ErrorState } from '@/components/states'
import { CATEGORIES } from '@/lib/categories'
import { useCart } from '@/lib/cart'
import { rpc } from '@/lib/api'
import type { Product } from '@/lib/types'

function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = React.useState(v)
  React.useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

export default function Shop() {
  const { cart } = useCart()
  const [params, setParams] = useSearchParams()
  const category = params.get('category') ?? ''
  const brand = params.get('brand') ?? ''
  const [search, setSearch] = React.useState(params.get('q') ?? '')
  const q = useDebounced(search)
  const set = (k: string, v: string) => setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p }, { replace: true })

  const catalog = useQuery({
    queryKey: ['catalog', cart.storeId, category, brand, q],
    queryFn: () => rpc<{ products: Product[]; brands: string[] }>('get_catalog', { _store_id: cart.storeId, _category: category || null, _brand: brand || null, _search: q || null }),
    enabled: Boolean(cart.storeId),
    placeholderData: keepPreviousData,
  })

  if (!cart.storeId) {
    return (
      <div className="page">
        <PageHeader title="Shop supplies" />
        <EmptyState icon={StoreIcon} title="Pick a supply store first" body="Prices and stock depend on the store. Choose one near you to start shopping."
          action={<Button asChild><Link to="/stores">Choose a store</Link></Button>} />
      </div>
    )
  }

  return (
    <div className="page-wide">
      <PageHeader title="Shop supplies" />
      <StoreBar className="mb-4" />
      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-4" />
          <label htmlFor="search" className="sr-only">Search products</label>
          <Input id="search" type="search" placeholder="Search clippers, blades, capes…" value={search} onChange={(e) => { setSearch(e.target.value); set('q', e.target.value) }} className="pl-10" />
        </div>
        <label htmlFor="brand" className="sr-only">Brand</label>
        <Select id="brand" value={brand} onChange={(e) => set('brand', e.target.value)} className="w-36 sm:w-44">
          <option value="">All brands</option>
          {catalog.data?.brands.map((b) => <option key={b} value={b}>{b}</option>)}
        </Select>
      </div>
      <Chips label="Category" value={category} onChange={(v) => set('category', v)}
        options={[{ value: '', label: 'All' }, ...CATEGORIES.map((c) => ({ value: c.value, label: c.label }))]} />
      <div className="mt-4">
        {catalog.isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-64 rounded-[var(--radius-card)]" />)}</div>
        ) : catalog.error ? <ErrorState error={catalog.error} retry={() => catalog.refetch()} />
          : !catalog.data?.products.length ? (
            <EmptyState icon={PackageSearch} title="No matching supplies" body="Try another search or category — or check another store."
              action={<Button variant="outline" onClick={() => { setSearch(''); setParams({}, { replace: true }) }}>Clear filters</Button>} />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-busy={catalog.isFetching}>
              {catalog.data.products.map((p) => <ProductCard key={p.id} p={p} />)}
            </div>
          )}
      </div>
    </div>
  )
}
