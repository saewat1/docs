import * as React from 'react'
import { Link } from 'react-router'
import { Logo } from '@/components/brand'
import { DemoBanner } from '@/components/shell'

export function AuthLayout({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <DemoBanner />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 py-8">
        <Link to="/welcome" className="mb-10 self-start"><Logo /></Link>
        <h1 className="text-[1.75rem] font-bold leading-tight">{title}</h1>
        {subtitle && <p className="mt-2 text-ink-3">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  )
}
