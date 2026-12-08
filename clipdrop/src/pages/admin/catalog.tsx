import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Boxes, Pencil, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/shell'
import { EmptyState, ErrorState, InlineNotice, LoadingList } from '@/components/states'
import { ProductImage } from '@/components/commerce'
import { rpc, errorMessage } from '@/lib/api'
import { CATEGORIES, categoryLabel } from '@/lib/categories'
import { money } from '@/lib/format'
import type { Category, Store } from '@/lib/types'
import { toast } from 'sonner'
import { Table, Td, Th } from './common'

interface Inv { store_id: string; store_name: string; price_cents: number; stock_qty: number; is_available: boolean }
interface AdminProduct { id: string; name: string; brand: string; category: Category; description: string; image_url: string | null; is_active: boolean; inventory: Inv[] }

function ProductDialog({ initial, onClose }: { initial: Partial<AdminProduct>; onClose: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = React.useState({ id: initial.id, name: initial.name ?? '', brand: initial.brand ?? '', category: initial.category ?? 'clippers', description: initial.description ?? '', image_url: initial.image_url ?? '', is_active: initial.is_active ?? true })
  const save = useMutation({
    mutationFn: () => rpc('admin_upsert_product', { _product: f }),
    onSuccess: () => { toast.success('Product saved'); qc.invalidateQueries({ queryKey: ['admin', 'products'] }); onClose() },
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent title={f.id ? 'Edit product' : 'Add product'}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
          <Field label="Name" htmlFor="p-name"><Input id="p-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Brand" htmlFor="p-brand"><Input id="p-brand" required value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></Field>
            <Field label="Category" htmlFor="p-cat"><Select id="p-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Category })}>{CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>
          </div>
          <Field label="Description" htmlFor="p-desc"><Textarea id="p-desc" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Image URL" htmlFor="p-img" hint="Self-hosted path or the product-images storage bucket — avoid hotlinking other sites."><Input id="p-img" value={f.image_url} onChange={(e) => setF({ ...f, image_url: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm font-medium"><Switch checked={f.is_active} onCheckedChange={(v) => setF({ ...f, is_active: v })} />Active</label>
          {save.error && <InlineNotice tone="warning">{errorMessage(save.error)}</InlineNotice>}
          <Button type="submit" block loading={save.isPending}>Save product</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function InventoryCell({ storeId, product, inv }: { storeId: string; product: AdminProduct; inv?: Inv }) {
  const qc = useQueryClient()
  const [price, setPrice] = React.useState(inv ? (inv.price_cents / 100).toFixed(2) : '')
  const [stock, setStock] = React.useState(inv ? String(inv.stock_qty) : '0')
  const [avail, setAvail] = React.useState(inv?.is_available ?? true)
  const dirty = !inv ? price !== '' : price !== (inv.price_cents / 100).toFixed(2) || stock !== String(inv.stock_qty) || avail !== inv.is_available
  const save = useMutation({
    mutationFn: () => rpc('admin_set_inventory', { _store_id: storeId, _product_id: product.id, _price_cents: Math.round(Number(price) * 100), _stock_qty: Number(stock), _is_available: avail }),
    onSuccess: () => { toast.success(`${product.name} updated`); qc.invalidateQueries({ queryKey: ['admin', 'products'] }) },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <div className="flex items-center gap-1.5">
      <Input aria-label="Price ($)" inputMode="decimal" className="h-9 w-20 px-2" placeholder="Price" value={price} onChange={(e) => setPrice(e.target.value)} />
      <Input aria-label="Stock" inputMode="numeric" className="h-9 w-16 px-2" value={stock} onChange={(e) => setStock(e.target.value)} />
      <Switch checked={avail} onCheckedChange={setAvail} aria-label="Available" />
      <Button size="sm" variant={dirty ? 'primary' : 'ghost'} disabled={!dirty || !price} loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
    </div>
  )
}

export default function AdminCatalog() {
  const stores = useQuery({ queryKey: ['admin', 'stores'], queryFn: () => rpc<Store[]>('admin_list_stores') })
  const [storeId, setStoreId] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [editing, setEditing] = React.useState<Partial<AdminProduct> | null>(null)
  React.useEffect(() => { if (!storeId && stores.data?.[0]) setStoreId(stores.data[0].id) }, [stores.data, storeId])
  const products = useQuery({ queryKey: ['admin', 'products', storeId], queryFn: () => rpc<AdminProduct[]>('admin_list_products', { _store_id: storeId || null }), enabled: Boolean(storeId) })
  const list = (products.data ?? []).filter((p) => !search || `${p.name} ${p.brand}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <div className="space-y-4">
      <PageHeader title="Catalog & inventory" subtitle="Products are shared; price and stock are per store" action={<Button onClick={() => setEditing({})}><Plus />Add product</Button>} />
      <div className="flex flex-wrap gap-2">
        <Select aria-label="Store" className="w-64" value={storeId} onChange={(e) => setStoreId(e.target.value)}>{stores.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" /><Input aria-label="Search products" className="pl-9" placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      </div>
      {stores.error ? <ErrorState error={stores.error} /> : products.isLoading || stores.isLoading ? <LoadingList rows={6} /> : products.error ? <ErrorState error={products.error} retry={() => products.refetch()} />
        : !list.length ? <EmptyState icon={Boxes} title="No products" body="Add products, then set price and stock for each store." />
        : (
          <Table>
            <thead><tr><Th>Product</Th><Th>Category</Th><Th>Current</Th><Th>Price · stock · available (this store)</Th><Th /></tr></thead>
            <tbody>
              {list.map((p) => {
                const inv = p.inventory.find((i) => i.store_id === storeId)
                return (
                  <tr key={p.id}>
                    <Td><div className="flex items-center gap-2.5"><ProductImage src={p.image_url} alt="" className="size-10 shrink-0" /><div className="min-w-0"><p className="font-medium">{p.name}</p><p className="text-xs text-ink-3">{p.brand}{!p.is_active && ' · inactive'}</p></div></div></Td>
                    <Td className="text-xs">{categoryLabel(p.category)}</Td>
                    <Td className="whitespace-nowrap text-xs">{inv ? <>{money(inv.price_cents)} · {inv.stock_qty === 0 ? <Badge tone="warning">Sold out</Badge> : `${inv.stock_qty} in stock`}</> : <span className="text-ink-4">Not carried</span>}</Td>
                    <Td><InventoryCell key={`${storeId}-${p.id}-${inv?.price_cents}-${inv?.stock_qty}-${inv?.is_available}`} storeId={storeId} product={p} inv={inv} /></Td>
                    <Td><Button size="icon-sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil /></Button></Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
      {editing && <ProductDialog initial={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
