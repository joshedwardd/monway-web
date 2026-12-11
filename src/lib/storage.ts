import { updateMilestones } from './workflows.ts'
import { allocate, type Split } from './split.ts'
import { categoryDefinitions, validateCategories, type Category } from './categories.ts'
import { parseAmount, validDate, scheduledBill } from './money.ts'
import type { Account, DraftExpense, Commitment, Entry, Ledger } from './money.ts'

const key = 'ledger'
let connection: Promise<IDBDatabase> | undefined

function database() {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('monway', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('data')
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); connection = undefined }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => { connection = undefined; throw error })
  return connection
}

function upgrade(value: Ledger | undefined): Ledger | undefined {
  if (!value || value.version === 2) return value
  if (Number(value.version) === 1) return { ...value, version: 2, splits: [] }
  throw new Error('This ledger was created by a newer version of Monway.')
}

export async function readLedger(): Promise<Ledger | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const request = db.transaction('data').objectStore('data').get(key)
    request.onsuccess = () => {
      try { resolve(upgrade(request.result)) } catch (error) { reject(error) }
    }
    request.onerror = () => reject(request.error)
  })
}

export function updateLedger(change: (ledger: Ledger | undefined) => Ledger): Promise<Ledger>
export function updateLedger(change: (ledger: Ledger | undefined) => Ledger | undefined): Promise<Ledger | undefined>
export async function updateLedger(change: (ledger: Ledger | undefined) => Ledger | undefined): Promise<Ledger | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('data', 'readwrite')
    const store = transaction.objectStore('data')
    const request = store.get(key)
    let result: Ledger | undefined
    let failure: unknown
    request.onsuccess = () => {
      try {
        result = change(upgrade(request.result))
        if (result) {
          updateMilestones(result,new Date().toISOString())
          store.put(result, key)
        }
        else store.delete(key)
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('The ledger could not be saved.'))
  })
}

export const serialize = (ledger: Ledger) => JSON.stringify(ledger, (_, value) =>
  typeof value === 'bigint' ? value.toString() : value, 2)

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new Error('This file is not a valid Monway backup.')
}

function object(value: unknown): Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}

function string(value: unknown, max = 120): string {
  requireValue(typeof value === 'string' && value.trim() && value.length <= max)
  return value
}

function flag(value: unknown) {
  requireValue(typeof value === 'boolean')
  return value
}

function integer(value: unknown, min: number, max: number): number {
  requireValue(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max)
  return value
}

function amount(value: unknown, min?: bigint) {
  const text = string(value, 80)
  requireValue(/^-?\d{1,70}$/.test(text))
  const parsed = BigInt(text)
  requireValue(min === undefined || parsed >= min)
  return parsed
}

function list<T>(value: unknown, parse: (value: Record<string, unknown>) => T) {
  requireValue(Array.isArray(value))
  return value.map(item => parse(object(item)))
}

function timestamp(value: unknown) {
  const text = string(value, 32)
  requireValue(Number.isFinite(Date.parse(text)) && new Date(text).toISOString() === text)
  return text
}

function unique(values: string[]) {
  requireValue(new Set(values).size === values.length)
  return new Set(values)
}

export function restore(text: string): Ledger {
  let data: Record<string, unknown>
  try { data = object(JSON.parse(text)) } catch { throw new Error('This file is not a valid Monway backup.') }
  if (data.version !== 1 && data.version !== 2) throw new Error('This backup version is not supported.')
  const categoryOverrides = data.categoryOverrides === undefined ? undefined : list<Category>(data.categoryOverrides,row=>({
    id:string(row.id,64), name:string(row.name,64), icon:string(row.icon,4), color:string(row.color,7),
  }))
  if (categoryOverrides) validateCategories(categoryOverrides)
  const categoryIds = new Set(categoryDefinitions({categoryOverrides}).map(row=>row.id))
  function category(value: unknown) {
    const id=string(value,64)
    requireValue(categoryIds.has(id))
    return id
  }
  const payday = object(data.payday)
  const accounts = list<Account>(data.accounts, row => {
    const { kind } = row
    requireValue(kind === 'bank' || kind === 'wallet' || kind === 'cash')
    return { id: string(row.id, 64), name: string(row.name), kind, balance: amount(row.balance), included: flag(row.included),
      ...(row.retired !== undefined ? { retired: flag(row.retired) } : {}),
      ...(row.checked !== undefined ? { checked: timestamp(row.checked) } : {}) }
  })
  requireValue(accounts.length > 0)
  const accountsById = unique(accounts.map(account => account.id))
  const bills = list<Commitment>(data.bills, row => {
    requireValue(validDate(row.first))
    const id = string(row.id, 64)
    const day = integer(row.day, 1, 31)
    requireValue(!id.includes(':'))
    return { id, name: string(row.name), first: row.first, day,
      amount: parseAmount(amount(row.amount, 1n).toString()), count: row.count === null ? null : integer(row.count, 1, 1200),
      ...(row.retired !== undefined ? { retired: flag(row.retired) } : {}),
      ...(row.replaces !== undefined ? { replaces: string(row.replaces,64) } : {}),
      ...(row.accountId !== undefined ? { accountId: string(row.accountId,64) } : {}) }
  })
  const billsById = unique(bills.map(bill => bill.id))
  requireValue(bills.every(bill => (!bill.accountId || accountsById.has(bill.accountId)) &&
    (!bill.replaces || (bill.replaces !== bill.id && billsById.has(bill.replaces)))))
  const entries = list<Entry>(data.entries, row => {
    const accountId = string(row.accountId, 64)
    const at = string(row.at, 32)
    requireValue(accountsById.has(accountId) && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at)
    const entry: Entry = { id: string(row.id, 64), accountId, at, name: string(row.name), amount: parseAmount(amount(row.amount, 1n).toString()) }
    if (row.bill !== undefined) entry.bill = string(row.bill, 75)
    if (data.version === 2) {
      if (row.personal !== undefined) {
        entry.personal = amount(row.personal, 0n)
        requireValue(entry.personal <= entry.amount)
      }
      if (row.kind !== undefined) {
        requireValue(row.kind === 'topup' || row.kind === 'repayment' || row.kind === 'adjust-up' || row.kind === 'adjust-down')
        entry.kind = row.kind
      }
      if (row.category !== undefined) entry.category = category(row.category)
      if (row.captured !== undefined) entry.captured = flag(row.captured)
      if (row.excluded !== undefined) entry.excluded = flag(row.excluded)
      requireValue(!(entry.kind && (entry.bill || entry.personal !== undefined)))
    }
    return entry
  })
  unique(entries.map(entry => entry.id))
  unique(entries.flatMap(entry => entry.bill ? [entry.bill] : []))
  requireValue(entries.every(entry => !entry.bill || scheduledBill(bills, entry.bill)?.amount === entry.amount))
  const splits = data.version === 1 ? [] : list<Split>(data.splits, row => {
    requireValue(row.mode === 'equal' || row.mode === 'item')
    const split: Split = {
      id: string(row.id, 64), entryId: string(row.entryId, 64), merchant: string(row.merchant), mode: row.mode,
      total: amount(row.total, 1n), service: amount(row.service, 0n), tax: amount(row.tax, 0n), discount: amount(row.discount, 0n),
      people: list(row.people, p => ({ id: string(p.id, 64), name: string(p.name) })),
      items: list(row.items, line => {
        requireValue(Array.isArray(line.people))
        return { name: string(line.name), quantity: integer(line.quantity, 1, 9999), amount: amount(line.amount), people: line.people.map(id => string(id, 64)) }
      }),
      settlements: list(row.settlements, x => ({ person: string(x.person, 64), accountId: string(x.accountId, 64), at: string(x.at), entryId: string(x.entryId, 64) }))
    }
    const shares = allocate(split)
    const payment = entries.find(entry => entry.id === split.entryId)
    requireValue(payment && !payment.bill && !payment.kind && payment.amount === split.total && payment.personal === shares.get('you'))
    unique(split.settlements.map(x => x.person))
    for (const x of split.settlements) {
      const credit = entries.find(entry => entry.id === x.entryId)
      requireValue(x.person !== 'you' && credit?.kind === 'repayment' && credit.amount === shares.get(x.person) && credit.at === x.at && credit.accountId === x.accountId)
    }
    return split
  })
  unique(splits.map(x => x.id))
  const payments = unique(splits.map(x => x.entryId))
  const credits = unique(splits.flatMap(x => x.settlements.map(s => s.entryId)))
  requireValue(entries.every(e => (e.personal === undefined || payments.has(e.id)) && (e.kind !== 'repayment' || credits.has(e.id))))
  const ledger: Ledger = { version: 2, splits, ...(categoryOverrides ? {categoryOverrides} : {}),
    payday: { day: integer(payday.day, 1, 31), earlier: flag(payday.earlier), lastWorking: flag(payday.lastWorking) },
    accounts, bills, entries,
    goals: list(data.goals, row => ({ name: string(row.name), amount: parseAmount(amount(row.amount, 0n).toString()),
      ...(row.id !== undefined ? {id:string(row.id,64)} : {}),
      ...(row.automatic !== undefined ? {automatic:flag(row.automatic)} : {}),
      ...(row.target !== undefined ? {target:amount(row.target,0n)} : {}),
      ...(row.saved !== undefined ? {saved:amount(row.saved,0n)} : {}),
      ...(validDate(row.date) ? {date:row.date} : {}),
      ...(row.emergency !== undefined ? {emergency:flag(row.emergency)} : {}) })),
    buffer: parseAmount(amount(data.buffer, 0n).toString()) }
  unique(ledger.goals.flatMap(goal=>goal.id?[goal.id]:[]))
  if (data.lebaranDate !== undefined) {
    requireValue(validDate(data.lebaranDate))
    ledger.lebaranDate=data.lebaranDate
  }
  if (data.approvalBaselines !== undefined) {
    ledger.approvalBaselines=Object.fromEntries(Object.entries(object(data.approvalBaselines)).map(([date,baseline])=>{
      requireValue(validDate(date) && Array.isArray(data.approved) && data.approved.includes(date))
      return [date,amount(baseline)]
    }))
  }
  if (data.drafts !== undefined) {
    ledger.drafts = list<DraftExpense>(data.drafts, row => {
      const accountId = string(row.accountId, 64)
      requireValue(accountsById.has(accountId) && (row.source === 'Pasted' || row.source === 'Manual'))
      return { id: string(row.id, 64), accountId, name: string(row.name), at: timestamp(row.at),
        amount: parseAmount(amount(row.amount, 1n).toString()), category: category(row.category), source: row.source }
    })
    unique(ledger.drafts.map(row => row.id))
  }
  if (data.envelopes !== undefined) {
    ledger.envelopes=list(data.envelopes,row=>{
      requireValue(validDate(row.date))
      return {id:string(row.id,64),name:string(row.name),date:row.date,amount:amount(row.amount,0n),saved:amount(row.saved,0n)}
    })
    unique(ledger.envelopes.map(row=>row.id))
  }
  if (data.serviceMonths !== undefined) ledger.serviceMonths=integer(data.serviceMonths,0,1200)
  if (data.milestones !== undefined) ledger.milestones=Object.fromEntries(Object.entries(object(data.milestones)).map(([id,at])=>[string(id,32),timestamp(at)]))
  if (data.alertsRead !== undefined) {
    requireValue(Array.isArray(data.alertsRead))
    ledger.alertsRead=data.alertsRead.map(id=>string(id,120))
    unique(ledger.alertsRead)
  }
  if (data.budgets !== undefined) ledger.budgets = Object.fromEntries(Object.entries(object(data.budgets)).map(([key,value])=>[category(key),amount(value,0n)]))
  if (data.approved !== undefined) {
    requireValue(Array.isArray(data.approved) && data.approved.every(validDate))
    unique(data.approved)
    ledger.approved = data.approved
  }
  if (data.profile !== undefined) {
    const profile = object(data.profile)
    requireValue(profile.language === 'English' || profile.language === 'Bahasa Indonesia')
    ledger.profile = { name: typeof profile.name === 'string' && profile.name.length <= 120 ? profile.name : string(profile.name), language: profile.language, salary: amount(profile.salary, 0n) }
  }
  return ledger
}
