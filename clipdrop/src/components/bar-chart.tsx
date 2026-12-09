import * as React from 'react'

export interface BarDatum { key: string; label: string; value: number; display: string }

/**
 * Single-series column chart (no legend: the card title names the series).
 * Thin columns (≤24px) with 4px rounded data-ends, hairline grid, per-bar hover/focus tooltip,
 * peak value labelled directly, and a table view so no value is hover-gated.
 */
export function ColumnChart({ data, title, formatTick = (v) => String(v), height = 180 }: {
  data: BarDatum[]; title: string; formatTick?: (v: number) => string; height?: number
}) {
  const [hover, setHover] = React.useState<number | null>(null)
  const max = Math.max(1, ...data.map((d) => d.value))
  const step = niceStep(max / 3)
  const top = Math.ceil(max / step) * step
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step)
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0)
  const h = height
  return (
    <figure className="m-0">
      <div className="relative mt-5 flex gap-2" style={{ height: h + 30 }}>
        <div className="relative w-10 shrink-0 text-right text-2xs text-ink-3" aria-hidden>
          {ticks.map((t) => <span key={t} className="absolute right-0 -translate-y-1/2 tabular-nums" style={{ top: h - (t / top) * h }}>{formatTick(t)}</span>)}
        </div>
        <div className="relative min-w-0 flex-1" role="img" aria-label={`${title}, column chart. Values are listed in the table below.`}>
          {ticks.map((t) => <div key={t} className="absolute inset-x-0 h-px bg-line" style={{ top: h - (t / top) * h }} aria-hidden />)}
          <div className="absolute inset-x-0 top-0 flex items-end" style={{ height: h }}>
            {data.map((d, i) => {
              const bh = d.value > 0 ? Math.max(2, (d.value / top) * h) : 0
              return (
                <button key={d.key} type="button" className="group relative flex h-full flex-1 items-end justify-center outline-none"
                  onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  aria-label={`${d.label}: ${d.display}`}>
                  <span className="w-full max-w-6 rounded-t-[4px] bg-crimson transition-opacity group-hover:opacity-80 group-focus-visible:ring-2 group-focus-visible:ring-ink" style={{ height: bh, marginInline: 1 }} />
                  {i === peak && d.value > 0 && hover == null && <span className="pointer-events-none absolute text-2xs font-semibold tabular-nums text-ink-2" style={{ bottom: bh + 3 }}>{d.display}</span>}
                </button>
              )
            })}
          </div>
          <div className="absolute inset-x-0 text-2xs text-ink-3" style={{ top: h + 8 }} aria-hidden>
            {/* Sparse, non-wrapping date labels: first, last and evenly spaced ones between, centred under their column. */}
            {data.map((d, i) => {
              const every = Math.max(1, Math.ceil(data.length / 4))
              const show = i === 0 || i === data.length - 1 || (i % every === 0 && data.length - 1 - i >= every / 2)
              if (!show) return null
              const edge = i === 0 ? 'translate-x-0' : i === data.length - 1 ? '-translate-x-full' : '-translate-x-1/2'
              const left = i === 0 ? 0 : i === data.length - 1 ? 100 : ((i + 0.5) / data.length) * 100
              return <span key={d.key} className={`absolute whitespace-nowrap ${edge}`} style={{ left: `${left}%` }}>{d.label}</span>
            })}
          </div>
          {hover != null && data[hover] && (
            <div className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-raised"
              style={{ left: `${((hover + 0.5) / data.length) * 100}%`, top: 0 }}>
              <p className="font-bold tabular-nums text-ink">{data[hover].display}</p>
              <p className="text-ink-3">{data[hover].label}</p>
            </div>
          )}
        </div>
      </div>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-ink-3">Show table</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr className="text-ink-3"><th className="py-1 font-medium">Day</th><th className="py-1 text-right font-medium">{title}</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.key} className="border-t border-line"><td className="py-1">{d.label}</td><td className="py-1 text-right tabular-nums">{d.display}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  )
}

function niceStep(raw: number) {
  if (raw <= 1) return 1
  const p = 10 ** Math.floor(Math.log10(raw))
  const n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}
