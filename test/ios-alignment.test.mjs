import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../src/lib/example.ts'
import { figures, occurrences, payBill, record } from '../src/lib/money.ts'
import { answerQuestion, approvePayday, comfortFloor, comparePurchase, goalContribution, goalMonths, insightsView, lebaranPlan, savePurchase, cycleSpending } from '../src/lib/insights.ts'
import { activityRows, categoryOptions } from '../src/lib/activity.ts'
import { categoryColors, categoryIcons, saveCategory } from '../src/lib/categories.ts'
import { homeView, planView } from '../src/lib/views.ts'
import { csv } from '../src/lib/workflows.ts'
import { serialize, restore } from '../src/lib/storage.ts'

const today = '2026-12-08'
const at = today+'T10:00:00.000Z'

test('bill anchor skips months before the first payment and retains overdue months after one',()=>{
  const ledger=structuredClone(example)
  ledger.bills=[{id:'bill',name:'Example bill',first:'2026-10-12',day:12,amount:100000n,count:4}]
  assert.equal(figures(ledger,today).reserve,100000n)
  assert.deepEqual(occurrences(ledger,'2026-12-12',today),[])
  assert.match(homeView(ledger,today),/1 bill · Rp 100\.000 reserved/)
  assert.match(planView(ledger,today,0,true),/Rp 100\.000/)
  assert.match(insightsView(ledger,today),/Next bill · Example bill · 12 Dec/)
  payBill(ledger,'bill:2026-10-12','bca','2026-10-12T10:00:00.000Z')
  assert.equal(figures(ledger,today).reserve,200000n)
  assert.throws(()=>payBill(ledger,'bill:2026-12-12','bca',at),/12 Nov/)
  const state=figures(ledger,today)
  assert.match(planView(ledger,today,0,true),/Pay 12 Nov first/)
  payBill(ledger,'bill:2026-11-12','bca',at)
  assert.equal(figures(ledger,today).safe,state.safe)
  assert.equal(occurrences(ledger,'2027-03-01',today).at(-1).due,'2027-01-12')
  ledger.bills[0].retired=true
  assert.equal(figures(restore(serialize(ledger)),today).reserve,0n)
})

test('Left Today counts gross categorized charges separately from reported spending',()=>{
  const ledger=structuredClone(example)
  ledger.accounts.find(row=>row.id==='cash').included=false
  const entry={at,accountId:'cash',name:'Split',amount:60000n,personal:20000n,category:'Food'}
  record(ledger,{...entry,id:'split'})
  record(ledger,{...entry,id:'hidden',category:'Fun',excluded:true})
  record(ledger,{...entry,id:'uncategorized',category:undefined})
  record(ledger,{...entry,id:'bill-category',category:'Bills',excluded:true})
  record(ledger,{...entry,id:'repayment',kind:'repayment',amount:40000n})
  assert.equal(figures(ledger,today).spentToday,120000n)
  assert.equal(cycleSpending(ledger,today,'2026-12-09').spent,40000n)
})

test('baseline persists once and purchase plans keep the dates and totals from preview',()=>{
  const ledger=structuredClone(example)
  ledger.approved=['2026-12-24']
  ledger.profile={name:'Test',language:'English',salary:9000000n}
  assert.equal(comfortFloor(ledger,today),50400n)
  approvePayday(ledger,today)
  const floor=comfortFloor(ledger,today)
  assert.match(answerQuestion(ledger,today,'Can I afford 1,2jt?').text,/^Tight/)
  const baseline=ledger.approvalBaselines['2026-12-24']
  ledger.accounts[0].balance-=1000000n
  approvePayday(ledger,today)
  assert.equal(comfortFloor(ledger,today),floor)
  assert.equal(restore(serialize(ledger)).approvalBaselines['2026-12-24'],baseline)
  assert.equal(ledger.approved.length,1)
  const data=new FormData()
  for (const [name,value] of Object.entries({name:'Desk',amount:'1200000',months:'3',rate:'3'})) data.set(name,value)
  const snapshot=serialize(ledger)
  const plan=comparePurchase(data,ledger,today)
  assert.equal(serialize(ledger),snapshot)
  assert.deepEqual(plan.paymentDates,['2027-01-18','2027-02-18','2027-03-18'])
  assert.equal(plan.monthly,436000n)
  assert.match(plan.text,/108\.000/)
  data.set('months','10')
  assert.equal(comparePurchase(data,ledger,today).paymentDates.at(-1),'2027-10-18')
  for(let i=0;i<2;i++) {
    savePurchase(ledger,plan,'instalment','instalment')
    savePurchase(ledger,plan,'cash-goal','cash')
  }
  assert.equal(ledger.bills.filter(row=>row.id==='instalment').length,1)
  assert.equal(ledger.bills.find(row=>row.id==='instalment').first,plan.date)
  assert.equal(ledger.goals.filter(row=>row.id==='cash-goal').length,1)
  assert.equal(restore(serialize(ledger)).goals.find(row=>row.id==='cash-goal').target,1200000n)
})

test('goal contribution and THR timing use calendar months and due-date boundaries',()=>{
  assert.equal(goalMonths('2027-01-24','2027-07-24'),6n)
  assert.equal(goalMonths('2027-01-24','2027-07-23'),5n)
  assert.equal(goalMonths('2027-01-24','2027-01-01'),1n)
  assert.equal(goalMonths('2027-01-24'),6n)
  assert.equal(goalContribution(10000000n,4200000n,6n),970000n)
  assert.equal(goalContribution(1000n,1001n,1n),0n)
  const ledger=structuredClone(example)
  ledger.profile={name:'Test',language:'English',salary:9000000n}
  ledger.serviceMonths=7
  ledger.goals.push({name:'Lebaran savings',amount:0n,saved:1000000n})
  ledger.envelopes=[{id:'one',name:'Travel',date:'2027-03-02',amount:2000000n,saved:0n},
    {id:'two',name:'Family',date:'2027-03-03',amount:5000000n,saved:0n}]
  const plan=lebaranPlan(ledger)
  assert.equal(plan.due,'2027-03-03')
  assert.equal(plan.gap,750000n)
  assert.equal(plan.preFund,2000000n)
})

test('category rename keeps the built-in role, stable grouping, history and portable backups',()=>{
  const ledger=structuredClone(example)
  record(ledger,{id:'dining',at,accountId:'bca',name:'Food shop',category:'Food',amount:25000n})
  ledger.budgets={Food:100000n}
  assert.deepEqual(restore(serialize(ledger)),ledger)
  saveCategory(ledger,{id:'Food',name:'Dining',color:categoryColors[0],icon:categoryIcons[0]})
  saveCategory(ledger,{id:'Books',name:'Books',color:categoryColors[2],icon:categoryIcons[1]})
  assert.throws(()=>saveCategory(ledger,{id:'Other',name:'dINING',color:categoryColors[0],icon:categoryIcons[0]}),/already in use/)
  assert.throws(()=>saveCategory(ledger,{id:'Other',name:' ',color:categoryColors[0],icon:categoryIcons[0]}))
  assert.match(categoryOptions(ledger,'Food'),/value="Food" selected>Dining/)
  assert.match(activityRows(ledger,'','Food'),/Dining/)
  assert.match(csv(ledger),/"Dining"/)
  assert.equal(cycleSpending(ledger,today,'2026-12-09').byCategory.find(row=>row.category==='Dining').amount,25000n)
  assert.equal(ledger.budgets.Food,100000n)
  assert.deepEqual(restore(serialize(ledger)),ledger)
  assert.throws(()=>restore(serialize({...ledger,budgets:{Missing:1n}})))
})
