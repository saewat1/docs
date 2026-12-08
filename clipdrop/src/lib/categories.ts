import type { Category } from './types'

export const CATEGORIES: { value: Category; label: string; image: string }[] = [
  { value: 'clippers', label: 'Clippers', image: '/products/clipper.svg' },
  { value: 'guards', label: 'Guards', image: '/products/guards.svg' },
  { value: 'razors', label: 'Razors', image: '/products/straight-razor.svg' },
  { value: 'disinfectant', label: 'Disinfectant', image: '/products/disinfectant-jar.svg' },
  { value: 'capes', label: 'Capes', image: '/products/cape.svg' },
  { value: 'gloves', label: 'Gloves', image: '/products/gloves.svg' },
  { value: 'enhancements', label: 'Enhancements', image: '/products/fibers.svg' },
  { value: 'combs', label: 'Combs', image: '/products/comb.svg' },
  { value: 'brushes', label: 'Brushes', image: '/products/brush.svg' },
]
export const categoryLabel = (c: string) => CATEGORIES.find((x) => x.value === c)?.label ?? c
