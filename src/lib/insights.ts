import { categoryDefinitions } from './categories.ts'
import { categoryOptions } from './activity.ts'
import { addDays, allowance, cycle, dateLabel, difference, dueInMonth, figures, formatMoney, occurrences, parseAmount, parseExpense, personalSpending, todayInJakarta, type Ledger } from './money.ts'
import { allocate } from './split.ts'
import { escapeHtml } from './views.ts'

export const instalment = (price: bigint, months: bigint, basisPoints: bigint) =>
  (price * (10000n + basisPoints * months) + 10000n * months - 1n) / (10000n * months)
export const paydaySpend = (income: bigint, carry: bigint, bills: bigint, goals: bigint, buffer: bigint) =>
  income + carry - bills - goals - buffer
export const goalContribution = (target: bigint, saved: bigint, cycles: bigint) =>
  target <= saved ? 0n : 10000n * ((target - saved + 10000n * cycles - 1n) / (10000n * cycles))
export const thr = (salary: bigint, months: bigint) => salary * (months > 12n ? 12n : months) / 12n
export function cashCheck(price: bigint, safe: bigint, days: number, floor: bigint) {
  const after = safe - price
  const divisor = BigInt(Math.max(1,days))
  const daily = after / divisor - (after % divisor < 0n ? 1n : 0n)
  return { after, daily, verdict: after < 0n ? 'Shortfall' : daily < floor ? 'Tight' : 'Fits' }
}

const money = formatMoney
const h = escapeHtml
export function comfortFloor(ledger: Ledger, today: string) {
  const state = figures(ledger,today)
  const baseline = ledger.approvalBaselines?.[state.next]
  const reported = cycleSpending(ledger,state.start,addDays(today,1)).spent
  const derived = allowance(state.safe + reported, difference(state.start,state.next))
  return (baseline !== undefined && baseline > 0n ? baseline : derived) * 3n / 5n
}

export function approvePayday(ledger: Ledger, today: string) {
  const state = figures(ledger,today)
  ledger.approved = [...new Set([...(ledger.approved ?? []),state.next])]
  const baselines = ledger.approvalBaselines ??= {}
  baselines[state.next] ??= state.daily
}

export function goalMonths(start: string, target?: string) {
  if (!target) return 6n
  const months = (Number(target.slice(0,4))-Number(start.slice(0,4)))*12 + Number(target.slice(5,7))-Number(start.slice(5,7))
  const complete = dueInMonth(start, months, Number(start.slice(-2))) > target ? months-1 : months
  return BigInt(Math.max(1,complete))
}

export function lebaranPlan(ledger: Ledger) {
  const date = ledger.lebaranDate ?? '2027-03-10'
  const due = addDays(date,-7)
  const income = thr(ledger.profile?.salary ?? 0n,BigInt(ledger.serviceMonths ?? 0))
  const envelopes = ledger.envelopes ?? []
  const allocated = envelopes.reduce((sum,row)=>sum+row.amount,0n)
  const saved = ledger.goals.find(goal=>goal.name.toLowerCase().includes('lebaran'))?.saved ?? 0n
  const preFund = envelopes.filter(row=>row.date<due).reduce((sum,row)=>sum+row.amount,0n)
  const gap = allocated-income-saved
  return {date,due,income,allocated,saved,preFund,gap:gap>0n?gap:0n}
}

export function cycleSpending(ledger: Ledger, start: string, end: string) {
  const entries = ledger.entries.filter(entry=>{
    const date=todayInJakarta(new Date(entry.at))
    return date>=start && date<end
  })
  const spent = entries.reduce((sum,entry)=>sum+personalSpending(entry),0n)
  const byCategory = [...categoryDefinitions(ledger),{id:undefined,name:'Uncategorized',color:'#848b9b'}].map(row => ({
    category:row.name, color:row.color,
    amount: entries.filter(entry=>entry.category === row.id).reduce((sum,entry)=>sum+personalSpending(entry),0n)
  }))
  return {entries, spent, byCategory}
}

export function spendingSummary(ledger: Ledger, today: string) {
  const state = figures(ledger,today)
  const spending = cycleSpending(ledger,state.start,state.next)
  const next = state.bills[0]
  const totalBudget = Object.values(ledger.budgets ?? {}).reduce((sum,value)=>sum+value,0n)
  const daily=Array.from({length:difference(state.start,today)+1},(_,index)=>{
    const day=addDays(state.start,index)
    return {day,value:cycleSpending(ledger,day,addDays(day,1)).spent}
  })
  const maximum=daily.reduce((max,row)=>row.value>max?row.value:max,1n)
  return `<p>Spent this cycle <strong>${money(spending.spent)}</strong></p>
  <p>${totalBudget ? (spending.spent * BigInt(difference(state.start,state.next)) > totalBudget * BigInt(difference(state.start,today)+1) ? 'Ahead of budget pace' : 'Within budget pace') : 'Set a category budget to track pace.'}</p>
  <ul class="daily-bars" aria-label="Daily spending this cycle">${daily.map(row=>`<li aria-label="${dateLabel(row.day)} · ${money(row.value)}" title="${dateLabel(row.day)} · ${money(row.value)}"><span style="height:${row.value*100n/maximum}%"></span></li>`).join('')}</ul>
  <p>${next ? 'Next bill · '+h(next.bill.name)+' · '+dateLabel(next.due)+' · '+money(next.bill.amount) : 'No bills before payday.'}</p>`
}

const submit = (text: string) => `<button class="button light" type="submit">${text}</button><p class="form-error" role="alert" hidden></p>`
export function insightsView(ledger: Ledger, today: string) {
  const state = figures(ledger,today)
  const spending = cycleSpending(ledger,state.start,state.next)
  const previous = cycle(addDays(state.start,-1),ledger.payday)
  const review = cycleSpending(ledger,previous.start,previous.next)
  const older = cycle(addDays(previous.start,-1),ledger.payday)
  const comparison = cycleSpending(ledger,older.start,older.next)
  const income = ledger.profile?.salary ?? 0n
  const following = cycle(state.next,ledger.payday)
  const bills = occurrences(ledger,following.next,today).filter(b=>b.due>=state.next).reduce((sum,b)=>sum+b.bill.amount,0n)
  const carry = state.safe > 0n ? state.safe - state.daily * BigInt(state.days) : 0n
  const plannedGoals = ledger.goals.map(goal=>({name:goal.name, amount:goal.automatic ?
    goalContribution(goal.target??0n,goal.saved??0n,goalMonths(following.start,goal.date)) : goal.amount}))
  const goalReserve = plannedGoals.reduce((sum,goal)=>sum+goal.amount,0n)
  const spend = paydaySpend(income,carry,bills,goalReserve,ledger.buffer)
  const daily = allowance(spend,difference(following.start,following.next))
  const verdict = spend<0n ? 'Shortfall' : daily<comfortFloor(ledger,today) ? 'Below comfort floor' : 'Fits'
  const lebaran = lebaranPlan(ledger)
  const reviewText = `Cycle ${dateLabel(previous.start)} to ${dateLabel(addDays(previous.next,-1))}\nSpent ${money(review.spent)}\n${review.byCategory.map(row=>row.category+' '+money(row.amount)).join('\n')}`
  const expenseCount = review.entries.filter(e=>!e.kind&&!e.bill).length
  const captured = review.entries.filter(e=>e.captured).length
  return `<div class="settings-grid">
  <section class="panel"><h2>Spending</h2>${spendingSummary(ledger,today)}
  <ul class="items">${spending.byCategory.map(row=>`<li class="item-row"><span><span style="color:${row.color}" aria-hidden="true">●</span> ${h(row.category)}</span><span>${money(row.amount)}${spending.spent ? ' · '+String(row.amount*100n/spending.spent)+'%' : ''}</span></li>`).join('')}</ul>
  <details><summary>Daily spending</summary>${Array.from({length:difference(state.start,today)+1},(_,index)=>{
    const day = addDays(state.start,index)
    const value = cycleSpending(ledger,day,addDays(day,1)).spent
    return `<div class="item-row"><span>${dateLabel(day)}</span><span>${money(value)}</span></div>`
  }).join('')}</details>
  <form data-form="budget"><label>Category<select name="category">${categoryOptions(ledger)}</select></label>
  <label>Cycle budget (Rp)<input name="amount" inputmode="numeric" required></label>${submit('Save budget')}</form></section>
  <section class="panel"><h2>Cycle in review</h2>${review.entries.length ? `<p>${h(reviewText.split('\n')[0])} · ${money(review.spent)}</p>
  <p>${review.entries.filter(e=>e.bill).length} bills paid · ${expenseCount ? Math.round(captured*100/expenseCount) : 0}% captured</p>
  ${comparison.entries.length ? '<ul class="items">'+review.byCategory.map((row,i)=>`<li class="item-row"><span><span style="color:${row.color}" aria-hidden="true">●</span> ${h(row.category)}</span><span>${money(row.amount-comparison.byCategory[i].amount)} change</span></li>`).join('')+'</ul>' : '<p>No previous cycle history to compare.</p>'}
  <details><summary>Shareable summary</summary><textarea readonly aria-label="Cycle summary">${h(reviewText)}</textarea></details>` : '<p>No recorded activity in the last completed cycle.</p>'}</section>
  <section class="panel"><h2>Payday plan</h2><dl><dt>Salary</dt><dd>${money(income)}</dd><dt>Carry</dt><dd>${money(carry)}</dd><dt>Bills</dt><dd>${money(bills)}</dd><dt>Goals</dt><dd>${money(goalReserve)}</dd><dt>Buffer</dt><dd>${money(ledger.buffer)}</dd><dt>Remaining</dt><dd>${money(spend)}</dd><dt>Per day</dt><dd>${money(daily)} · ${verdict}</dd></dl>
  <button class="button minor" data-action="profile">Adjust income</button> <a href="/plan/">Adjust goals and bills</a>
  <form data-form="approve"><p>${ledger.approved?.includes(state.next) ? 'Approved for '+dateLabel(state.next) : 'Review the amounts before approving.'}</p>${submit('Approve plan')}</form></section>
  <section class="panel"><h2>Can I afford it?</h2><form data-form="afford"><label>Purchase name<input name="name" maxlength="120" required></label>
  <label>Price (Rp)<input name="amount" inputmode="numeric" required></label><label>Months<input name="months" type="number" min="1" max="60" value="3" required></label>
  <label>Flat rate per month (%)<input name="rate" type="number" min="0" max="100" step="0.01" value="0" required></label>${submit('Compare payment options')}
  <output id="afford-answer"></output><button class="button minor" type="submit" name="intent" value="instalment" disabled>Save instalments as planned</button> <button class="button minor" type="submit" name="intent" value="cash" disabled>Save cash purchase goal</button></form></section>
  <section class="panel"><h2>Set aside</h2>${ledger.goals.map((goal,index)=>`<div class="item-row"><span>${h(goal.name)}${goal.emergency ? ' · Emergency fund' : ''} · ${money(goal.saved??0n)} of ${money(goal.target??goal.amount)}</span><button class="button minor" data-action="goal" data-id="${index}">Edit</button></div>`).join('')}
  <button class="button minor" data-action="goal">Add goal</button>
  <h3>Lebaran plan</h3><form data-form="thr"><label>Lebaran date<input name="date" type="date" value="${lebaran.date}" required></label><label>Months of service<input name="months" type="number" min="0" max="1200" value="${ledger.serviceMonths ?? 0}"></label>${submit('Save months')}</form>
  <p>Estimated THR · ${money(lebaran.income)} · ${dateLabel(lebaran.due)}</p>
  <p>Saved for Lebaran · ${money(lebaran.saved)}</p><p>Funding gap · ${money(lebaran.gap)}</p>
  <p>Due before THR · ${money(lebaran.preFund)}</p>
  ${(ledger.envelopes??[]).map(row=>`<div class="item-row"><span>${h(row.name)} · ${dateLabel(row.date)} · ${money(row.saved)} of ${money(row.amount)}</span><button class="button minor" data-action="envelope" data-id="${h(row.id)}">Edit</button></div>`).join('')}
  <button class="button minor" data-action="envelope">Add envelope</button></section>
  <section class="panel"><h2>Ask Monway</h2><form data-form="ask"><label>Question<input name="question" list="ask-prompts" required maxlength="240"></label>
  <datalist id="ask-prompts"><option>Can I afford 500rb?</option><option>Where did my money go this week?</option><option>What recurring bills are due?</option></datalist>
  ${submit('Ask')}<output id="ask-answer"></output><button class="button minor" type="submit" name="intent" value="reserve" disabled>Set aside this amount</button></form></section></div>`
}

export function progressView(ledger: Ledger, today: string) {
  const entries=ledger.entries.filter(row=>!row.kind&&!row.bill)
  const days=new Set(entries.map(row=>todayInJakarta(new Date(row.at))))
  let streak=0
  const firstDay=days.has(today)?today:addDays(today,-1)
  while(days.has(addDays(firstDay,-streak))) streak++
  const next=figures(ledger,today).bills[0]
  const alertList=[
    ...(next ? [{id:next.id,text:next.bill.name+' · '+dateLabel(next.due),href:'/plan/'}] : []),
    ...(ledger.drafts??[]).map(draft=>({id:draft.id,text:'Review '+draft.name,href:'/inbox/'})),
    ...ledger.splits.filter(split=>[...allocate(split)].some(([id,share])=>id!=='you' && share>0n && !split.settlements.some(row=>row.person===id))).map(split=>({id:split.id,text:'Check repayments for '+split.merchant,href:'/split/?id='+encodeURIComponent(split.id)})),
  ]
  const milestones=[['first','First expense'],['bill','First bill payment'],['payday','Payday plan approved'],['patungan','Friends settled a split']]
  return `<section class="panel"><h2>Profile progress</h2>
    <p>${days.size} days tracked · ${streak}-day streak · ${Object.keys(ledger.milestones??{}).length} coins</p>
    <p>${entries.length?Math.round(entries.filter(row=>row.captured).length*100/entries.length):0}% of expenses captured · <a href="/split/">Friends &amp; patungan</a></p>
    <details><summary>Milestones</summary><ul class="items">${milestones.map(([id,label])=>`<li>${label} · ${ledger.milestones?.[id] ? 'Earned '+dateLabel(todayInJakarta(new Date(ledger.milestones[id]!))) : 'Upcoming'}</li>`).join('')}</ul></details>
    <details><summary>Alerts</summary><label>Filter alerts<select id="alert-filter"><option value="">All</option><option value="unread">Unread</option><option value="read">Read</option></select></label>
    ${alertList.map(alert=>{const read=ledger.alertsRead?.includes(alert.id); return `<div class="item-row" data-alert="${read?'read':'unread'}"><a href="${alert.href}">${h(alert.text)}</a>
      ${read?'<span>Read</span>':`<button class="button minor" data-action="alert" data-id="${h(alert.id)}">Mark read</button>`}</div>`}).join('') || '<p>No alerts.</p>'}</details>
    </section>`
}

export function answerQuestion(ledger: Ledger,today: string,question: string) {
  const state = figures(ledger,today)
  const text = question.toLowerCase()
  if (/afford|buy|mampu|beli/.test(text)) {
    const price = parseExpense(question.replace(/[?!.,]+$/, ''), []).amount
    if (!price) return {text:'Include a price such as 500rb or Rp500000.'}
    const result = cashCheck(price,state.safe,state.days,comfortFloor(ledger,today))
    return { amount:price, text:`${result.verdict} · ${money(state.safe)} minus ${money(price)} leaves ${money(result.after)} over ${state.days} days (${money(result.daily)} per day).` }
  }
  if (/spend|money go|spent|belanja/.test(text)) {
    const result=cycleSpending(ledger,addDays(today,-6),addDays(today,1))
    return {text:`Last seven days · ${money(result.spent)}. ${result.byCategory.filter(row=>row.amount>0n).map(row=>row.category+' '+money(row.amount)).join(', ')}`}
  }
  if (/bill|subscription|tagihan/.test(text)) return {text:state.bills.map(b=>`${b.bill.name} · ${money(b.bill.amount)} · ${dateLabel(b.due)}`).join(' / ') || 'No unpaid bills before payday.'}
  return {text:'Ask about an affordable price, last week’s spending, or upcoming bills.'}
}

export function comparePurchase(data: FormData, ledger: Ledger, today: string) {
  const name=String(data.get('name') ?? '').trim()
  const amount=parseAmount(String(data.get('amount') ?? ''))
  const months=Number(data.get('months'))
  const rate=Number(data.get('rate'))
  if (!name || name.length>120 || amount<=0n || !Number.isInteger(months) || months<1 || months>60 || !Number.isFinite(rate) || rate<0 || rate>100)
    throw Error('Check the purchase name, price, months and rate.')
  const monthly=instalment(amount,BigInt(months),BigInt(Math.round(rate*100)))
  const state=figures(ledger,today)
  const cash=cashCheck(amount,state.safe,state.days,comfortFloor(ledger,today))
  const date = dueInMonth(state.next,1,18)
  const paymentDates = Array.from({length:months},(_,index)=>dueInMonth(date,index,18))
  const last = paymentDates.at(-1)!
  let start = today
  let end = state.next
  let low = {date:today,safe:state.safe,days:state.days}
  let index = 0
  while (index <= 6 || start <= last) {
    const scheduled = paymentDates.filter(due=>due>=start && due<end).length
    const bills = index === 0 ? state.reserve :
      occurrences(ledger,end,today).filter(row=>row.due>=start).reduce((sum,row)=>sum+row.bill.amount,0n)
    const available = index === 0 ? state.safe : paydaySpend(ledger.profile?.salary??0n,0n,bills,state.goals,ledger.buffer)
    const safe = available - monthly*BigInt(scheduled)
    if (safe < low.safe) low = {date:start,safe,days:difference(start,end)}
    start = end
    end = cycle(start,ledger.payday).next
    index++
  }
  const installment = cashCheck(0n,low.safe,low.days,comfortFloor(ledger,today))
  return {name, amount, monthly, months, date, paymentDates, low,
    text:`Cash · ${cash.verdict}, ${money(cash.daily)} per day. Instalments · ${money(monthly)} per month, ${money(monthly*BigInt(months)-amount)} extra. First payment ${dateLabel(date)}. Lowest projected cycle · ${dateLabel(low.date)}, ${money(low.safe)} left · ${installment.verdict}.`}
}

export function savePurchase(ledger: Ledger, plan: ReturnType<typeof comparePurchase>, id: string, method: 'cash'|'instalment') {
  if (ledger.bills.some(bill=>bill.id===id) || ledger.goals.some(goal=>goal.id===id)) return
  if (method==='cash') ledger.goals.push({id,name:plan.name,amount:plan.amount,target:plan.amount,saved:0n})
  else ledger.bills.push({id,name:plan.name,amount:plan.monthly,count:plan.months,first:plan.date,day:18})
}
