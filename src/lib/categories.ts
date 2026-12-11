import type { Ledger } from './money.ts'

export const categoryIcons = ['●','◆','▲','■','★','✦'] as const
export const categoryColors = ['#8bb8ff','#ffc67c','#92dcb0','#c5aafa','#ffa5ae'] as const

export type Category = { id: string; name: string; icon: string; color: string }

const builtIn: Category[] = [
  {id:'Food',name:'Food',icon:'●',color:categoryColors[1]},
  {id:'Transport',name:'Transport',icon:'◆',color:categoryColors[0]},
  {id:'Shopping',name:'Shopping',icon:'▲',color:categoryColors[2]},
  {id:'Fun',name:'Fun',icon:'★',color:categoryColors[3]},
  {id:'Bills',name:'Bills',icon:'■',color:categoryColors[4]},
]

export function categoryDefinitions(ledger: Pick<Ledger,'categoryOverrides'>) {
  const definitions = new Map(builtIn.map(row=>[row.id,row]))
  for (const row of ledger.categoryOverrides ?? []) definitions.set(row.id,row)
  return [...definitions.values()]
}

export function validateCategories(overrides: Category[]) {
  const ids = new Set<string>()
  for (const row of overrides) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(row.id) || ids.has(row.id) ||
      !row.name.trim() || row.name.length>64 || row.name!==row.name.trim() ||
      !categoryIcons.some(icon=>icon===row.icon) || !categoryColors.some(color=>color===row.color))
      throw Error('Choose a valid category name, icon and color.')
    ids.add(row.id)
  }
  const names = categoryDefinitions({categoryOverrides:overrides}).map(row=>row.name.toLocaleLowerCase('id-ID'))
  if (new Set(names).size!==names.length) throw Error('That category name is already in use.')
}

export function saveCategory(ledger: Ledger, category: Category) {
  const overrides = [...(ledger.categoryOverrides??[]).filter(row=>row.id!==category.id),category]
  validateCategories(overrides)
  ledger.categoryOverrides = overrides
}
