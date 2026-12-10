import { holidays, holidayYears } from './holidays.ts'

export type Payday = { day: number; earlier: boolean; lastWorking: boolean }
export type Account = { id: string; name: string; kind: 'bank' | 'wallet' | 'cash'; balance: bigint; included: boolean }
export type Commitment = { id: string; name: string; day: number; first: string; amount: bigint; count: number | null }
export type Entry = { id: string; accountId: string; name: string; amount: bigint; at: string; bill?: string }
export type Ledger = { version: 1; payday: Payday; accounts: Account[]; bills: Commitment[]; goals: { name: string; amount: bigint }[]; buffer: bigint; entries: Entry[] }

const dayMs = 86_400_000
const jakarta = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', dateStyle: 'short' })
const rupiah = new Intl.NumberFormat('id-ID')
export const todayInJakarta = (date = new Date()) => jakarta.format(date)
export const formatMoney = (amount: bigint) => `${amount < 0n ? '−' : ''}Rp ${rupiah.format(amount < 0n ? -amount : amount)}`
export const dateLabel = (date: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(date))
const iso = (date: Date) => date.toISOString().slice(0, 10)
const time = (date: string) => Date.parse(date)
export const addDays = (date: string, count: number) => iso(new Date(time(date) + count * dayMs))
export const difference = (from: string, to: string) => (time(to) - time(from)) / dayMs

export function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(time(value)) && iso(new Date(value)) === value
}

export function dueInMonth(date: string, offset: number, day: number) {
  const month = new Date(`${date.slice(0, 7)}-01`)
  month.setUTCMonth(month.getUTCMonth() + offset)
  const last = new Date(month)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  month.setUTCDate(Math.min(day, last.getUTCDate()))
  return iso(month)
}

function paydayInMonth(today: string, offset: number, rule: Payday) {
  let date = dueInMonth(today, offset, rule.lastWorking ? 31 : rule.day)
  if (rule.earlier || rule.lastWorking) {
    while ([0, 6].includes(new Date(date).getUTCDay()) || holidays.has(date)) date = addDays(date, -1)
  }
  return date
}

export function cycle(today: string, rule: Payday) {
  const dates = [-1, 0, 1, 2].map(offset => paydayInMonth(today, offset, rule))
  const start = [...dates].reverse().find(date => date <= today)!
  const next = dates.find(date => date > today)!
  return {
    start, next, days: Math.max(1, difference(today, next)),
    progress: difference(start, today) / difference(start, next),
    covered: [start, next].every(date => holidayYears.includes(Number(date.slice(0, 4)))),
  }
}

export function occurrences(ledger: Ledger, until: string) {
  const paid = new Set(ledger.entries.map(entry => entry.bill))
  return ledger.bills.flatMap(bill => {
    const outstanding = []
    for (let offset = 0; bill.count === null || offset < bill.count; offset++) {
      const due = offset === 0 ? bill.first : dueInMonth(bill.first, offset, bill.day)
      if (due >= until) break
      const id = `${bill.id}:${due}`
      if (!paid.has(id)) outstanding.push({ id, due, bill })
    }
    return outstanding
  }).sort((a, b) => a.due.localeCompare(b.due))
}

export function allowance(safe: bigint, days: number) {
  const divisor = 1000n * BigInt(days)
  return (safe / divisor - (safe % divisor < 0n ? 1n : 0n)) * 1000n
}

export function figures(ledger: Ledger, today: string) {
  const period = cycle(today, ledger.payday)
  const bills = occurrences(ledger, period.next)
  const accounts = ledger.accounts.filter(account => account.included)
  const balance = accounts.reduce((total, account) => total + account.balance, 0n)
  const reserve = bills.reduce((total, { bill }) => total + bill.amount, 0n)
  const goals = ledger.goals.reduce((total, goal) => total + goal.amount, 0n)
  const safe = balance - reserve - goals - ledger.buffer
  const ids = new Set(accounts.map(account => account.id))
  const spentToday = ledger.entries.reduce((total, entry) =>
    !entry.bill && ids.has(entry.accountId) && todayInJakarta(new Date(entry.at)) === today ? total + entry.amount : total, 0n)
  return { ...period, bills, balance, reserve, goals, safe, spentToday, daily: allowance(safe, period.days),
    left: allowance(safe + spentToday, period.days) - spentToday }
}

export function record(ledger: Ledger, entry: Entry) {
  if (ledger.entries.some(previous => previous.id === entry.id || (entry.bill && previous.bill === entry.bill))) return
  const account = ledger.accounts.find(account => account.id === entry.accountId)
  if (!account || entry.amount <= 0n) throw new Error('Choose an account and enter a positive amount.')
  account.balance -= entry.amount
  ledger.entries.push(entry)
}

export function scheduledBill(bills: Commitment[], occurrenceId: string) {
  const [id, due, extra] = occurrenceId.split(':')
  const bill = bills.find(item => item.id === id)
  if (!bill || extra !== undefined || !validDate(due) || due < bill.first) return
  const [year, month] = due.split('-').map(Number)
  const [firstYear, firstMonth] = bill.first.split('-').map(Number)
  const offset = (year - firstYear) * 12 + month - firstMonth
  if (bill.count !== null && offset >= bill.count) return
  const scheduled = offset === 0 ? bill.first : dueInMonth(bill.first, offset, bill.day)
  return due === scheduled ? bill : undefined
}

export function payBill(ledger: Ledger, occurrenceId: string, accountId: string, at: string) {
  if (ledger.entries.some(entry => entry.bill === occurrenceId)) return
  const bill = scheduledBill(ledger.bills, occurrenceId)
  if (!bill) throw new Error('This bill is no longer available.')
  record(ledger, { id: crypto.randomUUID(), accountId, name: bill.name, amount: bill.amount, at, bill: occurrenceId })
}

export function parseAmount(input: string) {
  const text = input.trim().replace(/^rp\s*/i, '')
  if (!/^-?(?:\d{1,3}(?:\.\d{3})+|\d{1,19})$/.test(text) || text.length > 24) throw new Error('Enter a whole rupiah amount.')
  const amount = BigInt(text.replaceAll('.', ''))
  if (amount < -9_223_372_036_854_775_808n || amount > 9_223_372_036_854_775_807n) throw new Error('Enter a smaller rupiah amount.')
  return amount
}

export function parseExpense(text: string, accounts: Account[]) {
  const value = /(?:^|\s)(\d{1,12})(?:[.,](\d{1,3}))?\s*(jt|rb|k)\b/i.exec(text)
  const grouped = /(?:^|\s)(?:Rp\s*(\d{1,3}(?:\.\d{3})+|\d{1,19})|(\d{1,3}(?:\.\d{3})+))(?=\s|$)/i.exec(text)
  let amount: bigint | null = null
  if (value) {
    const multiplier = value[3].toLowerCase() === 'jt' ? 1_000_000n : 1_000n
    const fraction = value[2] ?? ''
    amount = BigInt(value[1]) * multiplier + BigInt(fraction || '0') * multiplier / (10n ** BigInt(fraction.length))
  } else if (grouped) {
    amount = parseAmount(grouped[1] ?? grouped[2])
  }
  const matched = value ?? grouped
  const account = [...accounts].sort((a, b) => b.name.length - a.name.length)
    .find(item => ` ${text.toLowerCase().trim()} `.includes(` ${item.name.toLowerCase()} `))
  const before = matched ? text.slice(0, matched.index).trim() : ''
  const after = matched ? text.slice(matched.index + matched[0].length).trim() : text.trim()
  const remainder = account && after.toLowerCase().endsWith(account.name.toLowerCase())
    ? after.slice(0, -account.name.length).replace(/(?:pake|pakai|with|via)\s*$/i, '').trim()
    : after
  return { amount, account, description: before || remainder }
}
