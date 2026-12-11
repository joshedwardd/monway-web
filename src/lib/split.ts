import { record, type Ledger } from './money.ts'

export type Line = { name: string; quantity: number; amount: bigint; people: string[] }
export type Participant = { id: string; name: string }
export type Receipt = { merchant: string; people: Participant[]; items: Line[]; mode: 'equal' | 'item'; total: bigint; service: bigint; tax: bigint; discount: bigint }
export type Settlement = { person: string; accountId: string; at: string; entryId: string }
export type Split = Receipt & { id: string; entryId: string; settlements: Settlement[] }

function gcd(a: bigint, b: bigint): bigint {
  return b ? gcd(b, a % b) : a
}

export function allocate(r: Receipt) {
  const people = new Set(r.people.map(person => person.id))
  if (!people.has('you') || people.size < 2 || people.size !== r.people.length || r.total <= 0n)
    throw new Error('Add a friend and enter a positive total.')
  if (!r.items.length || r.items.reduce((sum, item) => sum + item.amount, r.service + r.tax - r.discount) !== r.total)
    throw new Error('Check the line amounts and receipt total.')
  const weights = new Map(r.people.map(person => [person.id, r.mode === 'equal' ? 1n : 0n]))
  if (r.mode === 'item') {
    let scale = 1n
    for (const item of r.items) {
      const count = BigInt(item.people.length)
      if (!count || item.people.some(id => !people.has(id)) || new Set(item.people).size !== item.people.length)
        throw new Error('Assign each line to the people who shared it.')
      scale = scale / gcd(scale, count) * count
    }
    for (const item of r.items) {
      const weight = item.amount * scale / BigInt(item.people.length)
      for (const id of item.people) weights.set(id, weights.get(id)! + weight)
    }
  }
  const denominator = [...weights.values()].reduce((a, b) => a + b, 0n)
  if (denominator <= 0n || [...weights.values()].some(weight => weight < 0n)) throw new Error('Check the item and discount assignments.')
  const shares = new Map<string, bigint>()
  let remainder = r.total
  for (const [id, weight] of weights) {
    if (id === 'you') continue
    const share = (2n * weight * r.total + 100n * denominator) / (200n * denominator) * 100n
    shares.set(id, share)
    remainder -= share
  }
  if (remainder < 0n) throw new Error('Rounding exceeds the receipt total. Change the allocation.')
  return shares.set('you', remainder)
}

export function postSplit(ledger: Ledger, receipt: Receipt, id: string, accountId: string, at: string, original?: string) {
  const previous = ledger.splits.find(split => split.id === id)
  if (previous) return previous
  const shares = allocate(receipt)
  const entryId = original ?? id
  if (original) {
    const entry = ledger.entries.find(row => row.id === original)
    if (!entry || entry.bill || entry.kind || entry.amount !== receipt.total || entry.accountId !== accountId ||
      ledger.splits.some(split => split.entryId === original)) throw new Error('This expense has changed or already has a split.')
    entry.personal = shares.get('you')
  } else {
    if (ledger.entries.some(entry => entry.id === id)) throw new Error('This payment already exists.')
    record(ledger, { id, accountId, at, name: receipt.merchant, amount: receipt.total, category: 'Food', personal: shares.get('you') })
  }
  const split: Split = { ...receipt, id, entryId, settlements: [] }
  ledger.splits.push(split)
  return split
}

export function settle(ledger: Ledger, splitId: string, person: string, accountId: string, at: string) {
  const split = ledger.splits.find(row => row.id === splitId)
  if (!split || person === 'you') throw new Error('Choose an outstanding share.')
  if (split.settlements.some(row => row.person === person)) return
  const amount = allocate(split).get(person)
  if (!amount) throw new Error('This person has no outstanding share.')
  const entryId = crypto.randomUUID()
  record(ledger, { id: entryId, accountId, at, name: split.merchant, amount, kind: 'repayment' })
  split.settlements.push({ person, accountId, at, entryId })
}
