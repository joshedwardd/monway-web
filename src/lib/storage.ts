import { parseAmount, validDate, scheduledBill } from './money.ts'
import type { Account, Commitment, Entry, Ledger } from './money.ts'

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

export async function readLedger(): Promise<Ledger | undefined> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const request = db.transaction('data').objectStore('data').get(key)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function updateLedger(change: (ledger: Ledger | undefined) => Ledger): Promise<Ledger> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('data', 'readwrite')
    const store = transaction.objectStore('data')
    const request = store.get(key)
    let result: Ledger
    let failure: unknown
    request.onsuccess = () => {
      try {
        result = change(request.result)
        store.put(result, key)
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

function unique(values: string[]) {
  requireValue(new Set(values).size === values.length)
  return new Set(values)
}

export function restore(text: string): Ledger {
  let data: Record<string, unknown>
  try { data = object(JSON.parse(text)) } catch { throw new Error('This file is not a valid Monway backup.') }
  if (data.version !== 1) throw new Error('This backup version is not supported.')
  const payday = object(data.payday)
  const accounts = list<Account>(data.accounts, row => {
    const { kind } = row
    requireValue(kind === 'bank' || kind === 'wallet' || kind === 'cash')
    return { id: string(row.id, 64), name: string(row.name), kind, balance: amount(row.balance), included: flag(row.included) }
  })
  requireValue(accounts.length > 0)
  const accountsById = unique(accounts.map(account => account.id))
  const bills = list<Commitment>(data.bills, row => {
    requireValue(validDate(row.first))
    const id = string(row.id, 64)
    const day = integer(row.day, 1, 31)
    requireValue(!id.includes(':'))
    return { id, name: string(row.name), first: row.first, day,
      amount: parseAmount(amount(row.amount, 1n).toString()), count: row.count === null ? null : integer(row.count, 1, 1200) }
  })
  unique(bills.map(bill => bill.id))
  const entries = list<Entry>(data.entries, row => {
    const accountId = string(row.accountId, 64)
    const at = string(row.at, 32)
    requireValue(accountsById.has(accountId) && Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at)
    const entry: Entry = { id: string(row.id, 64), accountId, at, name: string(row.name), amount: parseAmount(amount(row.amount, 1n).toString()) }
    if (row.bill !== undefined) entry.bill = string(row.bill, 75)
    return entry
  })
  unique(entries.map(entry => entry.id))
  unique(entries.flatMap(entry => entry.bill ? [entry.bill] : []))
  requireValue(entries.every(entry => !entry.bill || scheduledBill(bills, entry.bill)?.amount === entry.amount))
  const ledger: Ledger = { version: 1,
    payday: { day: integer(payday.day, 1, 31), earlier: flag(payday.earlier), lastWorking: flag(payday.lastWorking) },
    accounts, bills, entries,
    goals: list(data.goals, row => ({ name: string(row.name), amount: parseAmount(amount(row.amount, 0n).toString()) })),
    buffer: parseAmount(amount(data.buffer, 0n).toString()) }
  return ledger
}
