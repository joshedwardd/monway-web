import assert from 'node:assert/strict'
import test from 'node:test'
import { example } from '../src/lib/example.ts'
import { allowance, cycle, figures, occurrences, parseAmount, parseExpense, payBill, record, todayInJakarta } from '../src/lib/money.ts'
import { restore, serialize } from '../src/lib/storage.ts'
import { homeView } from '../src/lib/views.ts'

const day = '2026-12-08'
const payday = { day: 25, earlier: true, lastWorking: false }
const at = '2026-12-08T06:00:00.000Z'

test('Jakarta payday rolls on the shifted date, even when payday moves into the previous month', () => {
  assert.equal(todayInJakarta(new Date('2026-12-07T17:01:00.000Z')), day)
  assert.equal(cycle(day, payday).next, '2026-12-24')
  assert.equal(cycle(day, payday).days, 16)
  assert.equal(cycle('2026-12-24', payday).next, '2027-01-25')
  assert.equal(cycle('2026-01-29', { ...payday, day: 1 }).next, '2026-01-30')
  assert.equal(cycle('2026-01-31', { ...payday, day: 1 }).start, '2026-01-30')
  assert.equal(cycle('2026-01-31', { ...payday, day: 1 }).next, '2026-02-27')
  assert.equal(cycle('2028-02-01', { ...payday, day: 31, earlier: false }).next, '2028-02-29')
})

test('monthly schedules retain overdue occurrences and exclude the boundary', () => {
  const ledger = structuredClone(example)
  ledger.bills = [
    { id: 'test', name: 'Bill', day: 31, first: '2026-10-31', amount: 100n, count: 3 },
    { id: 'boundary', name: 'Boundary', day: 24, first: '2026-12-24', amount: 5n, count: null },
  ]
  assert.deepEqual(occurrences(ledger, '2026-12-24','2026-10-01').map(item => item.due), ['2026-10-31', '2026-11-30'])
  assert.deepEqual(occurrences(ledger, '2027-02-01','2026-10-01').filter(item => item.bill.id === 'test').map(item => item.due),
    ['2026-10-31', '2026-11-30', '2026-12-31'])
})

test('reference figures, runway endpoint and expense retry agree', () => {
  const ledger = structuredClone(example)
  const initial = figures(ledger, day)
  assert.equal(initial.safe, 2_310_000n)
  assert.equal(initial.daily, 144_000n)
  assert.equal(initial.reserve, 3_820_000n)
  assert.equal(initial.balance - initial.reserve - initial.safe, 1_350_000n)
  const entry = { id: 'new', accountId: 'gopay', name: 'Coffee', category: 'Food', amount: 38_000n, at }
  record(ledger, entry)
  record(ledger, entry)
  const updated = figures(ledger, day)
  assert.equal(updated.safe, 2_272_000n)
  assert.equal(updated.left, 106_000n)
  assert.equal(allowance(-1n, 16), -1_000n)
  ledger.accounts.find(account => account.id === 'gopay').included = false
  assert.equal(figures(ledger, day).spentToday, 38_000n)
})

test('a reserved payment settles once and leaves safe unchanged', () => {
  const ledger = structuredClone(example)
  payBill(ledger, 'internet:2026-12-12', 'bca', at)
  payBill(ledger, 'internet:2026-12-12', 'bca', at)
  assert.equal(ledger.accounts[0].balance, 4_735_000n)
  assert.equal(figures(ledger, day).reserve, 3_435_000n)
  assert.equal(figures(ledger, day).safe, 2_310_000n)
  assert.throws(() => payBill(ledger, 'internet:2026-12-13', 'bca', at))
  assert.deepEqual(restore(serialize(ledger)), ledger)
})

test('runway shows the set-aside target separately from the payday balance', () => {
  const ledger = structuredClone(example)
  const reference = homeView(ledger, day)
  assert.match(reference, /Set aside · Rp 1\.350\.000/)
  assert.match(reference, /Payday · Rp 1\.350\.000/)
  ledger.goals = []
  assert.doesNotMatch(homeView(ledger, day), /Set aside/)
  ledger.buffer = 200_000n
  ledger.accounts[0].balance -= 3_610_000n
  const shortfall = homeView(ledger, day)
  assert.match(shortfall, /Set aside · Rp 200\.000/)
  assert.match(shortfall, /Payday · Rp 50\.000/)
})

test('expense preview parses Indonesian amounts and leaves ambiguous amounts for the user', () => {
  assert.equal(parseExpense('kopi 25rb pake GoPay', example.accounts).amount, 25_000n)
  assert.equal(parseExpense('kopi 25rb pake GoPay', example.accounts).account?.id, 'gopay')
  assert.equal(parseExpense('kopi 25', example.accounts).amount, null)
  assert.equal(parseExpense('gaji 1,5jt', example.accounts).amount, 1_500_000n)
  assert.equal(parseExpense('Rp25000 kopi pake GoPay', example.accounts).description, 'kopi')
  assert.equal(parseExpense('makan 25.000', example.accounts).amount, 25_000n)
  assert.equal(parseAmount('9223372036854775807'), 9_223_372_036_854_775_807n)
  assert.throws(() => parseAmount('9223372036854775808'))
})

test('backup validates format, version, unique IDs, and relationships', () => {
  assert.deepEqual(restore(serialize(example)), example)
  assert.throws(() => restore('not JSON'))
  assert.throws(() => restore(serialize({ ...example, version: 3 })))
  const ledger = structuredClone(example)
  ledger.entries[0].accountId = 'missing'
  assert.throws(() => restore(serialize(ledger)))
  ledger.entries[0].accountId = 'gopay'
  ledger.entries.push(ledger.entries[0])
  assert.throws(() => restore(serialize(ledger)))
})
