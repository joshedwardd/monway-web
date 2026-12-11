import test from 'node:test'
import assert from 'node:assert/strict'
import { allocate, postSplit, settle } from '../src/lib/split.ts'
import { figures, payBill } from '../src/lib/money.ts'
import { restore, serialize } from '../src/lib/storage.ts'
import { example } from '../src/lib/example.ts'

const at = '2026-12-08T04:00:00.000Z'
const day = at.slice(0, 10)
const ids = ['you', 'dimas', 'sari']
const receipt = {
  merchant: 'Warung', mode: 'item', total: 220605n, service: 9550n, tax: 20055n, discount: 0n,
  people: ids.map(id => ({ id, name: id })),
  items: [45000n, 52000n, 60000n, 24000n, 10000n].map((amount, i) => ({
    name: 'Item ' + i, amount, quantity: 1, people: i < 3 ? [ids[i]] : ids
  }))
}

test('upgrade v1 without replay and preserve bigint balances and reservations', () => {
  const ledger = structuredClone(example)
  ledger.accounts[0].balance = 9999999999999999999n
  payBill(ledger, 'internet:2026-12-12', 'bca', at)
  const v1 = { ...ledger, version: 1 }
  delete v1.splits
  assert.deepEqual(restore(serialize(v1)), ledger)
  assert.deepEqual(restore(serialize(restore(serialize(v1)))), ledger)
})

test('Swift allocation fixtures and invalid assignments', () => {
  assert.deepEqual([...allocate(receipt).values()], [73200n,82400n,65005n])
  assert.deepEqual([...allocate({...receipt, mode:'equal'}).values()], [73500n,73500n,73605n])
  for (const people of [[], ['removed']]) assert.throws(() => allocate({...receipt, items:receipt.items.map(i=>({...i,people}))}))
  assert.throws(() => allocate({...receipt, mode:'equal', total:150n, service:0n, tax:0n, items:[{...receipt.items[0],amount:150n}]}))
  const discounted = {...receipt, discount:1000n, total:219605n}
  assert.equal([...allocate(discounted).values()].reduce((a,b)=>a+b), discounted.total)
})

test('gross cash, personal spending and settlement stay distinct across retries and backup', () => {
  const ledger = structuredClone(example)
  const before = figures(ledger, day)
  for(let i=0;i<2;i++) postSplit(ledger, receipt,'split','bca',at)
  assert.equal(figures(ledger,day).safe,before.safe-receipt.total)
  assert.equal(figures(ledger,day).spentToday,before.spentToday+receipt.total)
  for(let i=0;i<2;i++) settle(ledger,'split','dimas','gopay',at)
  assert.equal(figures(ledger,day).safe,before.safe-receipt.total+73200n)
  assert.equal(figures(ledger,day).spentToday,before.spentToday+receipt.total)
  assert.deepEqual(restore(serialize(ledger)),ledger)
})

test('converting an expense reuses its debit and rejects stale conversions', () => {
  const ledger = structuredClone(example)
  const existing = ledger.entries[0]
  const r = {...receipt, mode:'equal', total:existing.amount, tax:0n, service:0n,
    items:[{...receipt.items[0],amount:existing.amount}]}
  const before = ledger.accounts.map(account=>account.balance)
  assert.throws(()=>postSplit(ledger,receipt,'s',existing.accountId,at,existing.id))
  postSplit(ledger,r,'s',existing.accountId,at,existing.id)
  assert.throws(()=>postSplit(ledger,r,'different',existing.accountId,at,existing.id))
  assert.deepEqual(ledger.accounts.map(account=>account.balance),before)
})
