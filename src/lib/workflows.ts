import { categoryDefinitions } from './categories.ts'
import { dueInMonth, movement, record, type DraftExpense, type Ledger } from './money.ts'

export function reverseExpense(ledger: Ledger, id: string) {
  const entry = ledger.entries.find(row => row.id === id)
  if (!entry) return
  if (entry.kind || entry.bill || ledger.splits.some(split => split.entryId === id))
    throw new Error('This entry is linked to a payment or balance change.')
  const account = ledger.accounts.find(row => row.id === entry.accountId)!
  if (account.retired) throw new Error('Restore the account before reversing this expense.')
  account.balance -= movement(entry)
  ledger.entries = ledger.entries.filter(row => row.id !== id)
}

export function reviewDrafts(ledger: Ledger, ids: string[], confirm: boolean) {
  for (const draft of ledger.drafts ?? []) {
    if (!ids.includes(draft.id) || !confirm) continue
    const { source: _source, ...fields } = draft
    record(ledger, { ...fields, captured: true })
  }
  ledger.drafts = ledger.drafts?.filter(draft => !ids.includes(draft.id))
}

export function possibleDuplicate(ledger: Ledger, draft: DraftExpense) {
  return [...ledger.entries, ...(ledger.drafts ?? [])].some(row =>
    row.id !== draft.id && row.amount === draft.amount && row.accountId === draft.accountId &&
    Math.abs(Date.parse(row.at) - Date.parse(draft.at)) < 600_000)
}

export function csv(ledger: Ledger) {
  const names = new Map(categoryDefinitions(ledger).map(row=>[row.id,row.name]))
  const cell = (value: string) => '"' + value.replaceAll('"', '""') + '"'
  const userText = (value: string) => cell(/^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value)
  return ['Date,Description,Category,Account,Amount', ...ledger.entries.map(entry => [
    entry.at, userText(entry.name), userText(names.get(entry.category ?? '') ?? ''), userText(ledger.accounts.find(account => account.id === entry.accountId)?.name ?? ''), movement(entry).toString(),
  ].join(','))].join('\r\n')
}

export function billProgress(ledger: Ledger, id: string) {
  const bill = ledger.bills.find(row => row.id === id)!
  const ids = new Set([id])
  let previous = bill.replaces
  while (previous && !ids.has(previous)) {
    ids.add(previous)
    previous=ledger.bills.find(row=>row.id===previous)?.replaces
  }
  const paid = ledger.entries.filter(entry => entry.bill && ids.has(entry.bill.split(':')[0])).length
  return { paid, end: bill.count ? dueInMonth(bill.first, bill.count - 1, bill.day) : '' }
}

export function updateMilestones(ledger: Ledger, at: string) {
  const earned = { ...ledger.milestones }
  const first=ledger.entries.find(entry=>!entry.kind&&!entry.bill)
  const bill=ledger.entries.find(entry=>entry.bill)
  if (first) earned.first ??= first.at
  if (bill) earned.bill ??= bill.at
  if (ledger.approved?.length) earned.payday ??= at
  if (ledger.splits.some(split=>split.settlements.length && split.settlements.length===split.people.length-1)) earned.patungan ??= at
  if (Object.keys(earned).length) ledger.milestones=earned
}
