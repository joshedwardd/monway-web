import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../src/lib/example.ts'
import { figures, payBill, record, occurrences } from '../src/lib/money.ts'
import { serialize, restore } from '../src/lib/storage.ts'
import { answerQuestion, cashCheck, cycleSpending, goalContribution, instalment, paydaySpend, thr } from '../src/lib/insights.ts'
import { csv, possibleDuplicate, reviewDrafts, reverseExpense } from '../src/lib/workflows.ts'

const day='2026-12-08'
const at=day+'T04:00:00.000Z'

test('draft review, budget exclusion, credit history and reversal preserve account arithmetic',()=>{
  const ledger=structuredClone(example)
  const start=figures(ledger,day)
  const draft={id:'draft',name:'=SUM(1,"2")',amount:12000n,accountId:'bca',at,category:'Food',source:'Pasted'}
  ledger.drafts=[draft,{...draft,id:'duplicate'}]
  assert.equal(possibleDuplicate(ledger,draft),true)
  assert.equal(figures(ledger,day).safe,start.safe)
  for(let i=0;i<2;i++) reviewDrafts(ledger,['draft'],true)
  reviewDrafts(ledger,['duplicate'],false)
  const entry=ledger.entries.find(e=>e.id==='draft')
  assert.equal(figures(ledger,day).safe,start.safe-12000n)
  entry.excluded=true
  assert.equal(figures(ledger,day).spentToday,start.spentToday+12000n)
  assert.match(csv(ledger),/"'=SUM\(1,""2""\)"/)
  record(ledger,{id:'adjust',at,name:'Correction',accountId:'bca',amount:3000n,kind:'adjust-up'})
  assert.equal(cycleSpending(ledger,day,'2026-12-09').spent,start.spentToday)
  assert.throws(()=>reverseExpense(ledger,'adjust'))
  reverseExpense(ledger,'draft')
  assert.equal(figures(ledger,day).safe,start.safe+3000n)
  assert.deepEqual(restore(serialize(ledger)),ledger)
})

test('editing a schedule keeps paid history and pays only active future occurrence',()=>{
  const ledger=structuredClone(example)
  payBill(ledger,'internet:2026-12-12','bca',at)
  ledger.bills[0].retired=true
  ledger.bills.push({...ledger.bills[0],retired:false,id:'new-internet',replaces:'internet',first:'2027-01-12',amount:400000n})
  assert.equal(occurrences(ledger,'2027-02-01',day).some(row=>row.id==='internet:2027-01-12'),false)
  assert.throws(()=>payBill(ledger,'internet:2027-01-12','bca',at))
  assert.deepEqual(restore(serialize(ledger)),ledger)
})

test('planning matches reference fixtures and Ask handles supported and unknown questions',()=>{
  assert.equal(goalContribution(10000000n,4200000n,6n),970000n)
  assert.equal(thr(9000000n,7n),5250000n)
  assert.equal(paydaySpend(9000000n,0n,3919000n,2170000n,0n),2911000n)
  assert.equal(cashCheck(1200000n,2310000n,16,86400n).daily,69375n)
  assert.equal(instalment(1200000n,3n,300n),436000n)
  assert.equal(answerQuestion(example,day,'Can I afford 500rb?').amount,500000n)
  assert.match(answerQuestion(example,day,'Where did my money go?').text,/seven days/)
  assert.match(answerQuestion(example,day,'What bills are due?').text,/IndiHome/)
  assert.match(answerQuestion(example,day,'Hello').text,/Ask about/)
})

test('cycle review distinguishes missing history from a zero-spend period',()=>{
  const ledger=structuredClone(example)
  ledger.entries=[]
  assert.equal(cycleSpending(ledger,day,'2026-12-09').entries.length,0)
  record(ledger,{id:'top',at,accountId:'bca',name:'Top-up',amount:10000n,kind:'topup'})
  const period=cycleSpending(ledger,day,'2026-12-09')
  assert.equal(period.entries.length,1)
  assert.equal(period.spent,0n)
})
