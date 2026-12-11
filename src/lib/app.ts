import { categoryDefinitions, saveCategory } from './categories.ts'
import { answerQuestion, approvePayday, comparePurchase, goalContribution, goalMonths, savePurchase, insightsView, progressView, spendingSummary } from './insights.ts'
import { activityRows, activityView, captureFields, categoryEditor, categoryOptions } from './activity.ts'
import { billProgress, csv, reviewDrafts, reverseExpense } from './workflows.ts'
import { example } from './example.ts'
import { movement, cycle, dateLabel, figures, formatMoney, parseAmount, parseExpense, payBill, scheduledBill,
  record, todayInJakarta, validDate } from './money.ts'
import type { Account, Ledger, Payday } from './money.ts'
import { readLedger, restore, serialize, updateLedger } from './storage.ts'
import { accountFields, accountOptions, accountsView, drawRunway, escapeHtml, homeView, paydayFields, planView, settingsView } from './views.ts'

const content = document.querySelector<HTMLDivElement>('#content')!
const preview = document.querySelector<HTMLElement>('#preview')!
const notice = document.querySelector<HTMLElement>('#notice')!
const dialog = document.querySelector<HTMLDialogElement>('#dialog')!
const dialogBody = document.querySelector<HTMLDivElement>('#dialog-body')!
const page = document.body.dataset.page
const defaultPayday: Payday = { day: 25, earlier: true, lastWorking: false }
let ledger: Ledger | undefined
let currentDay = todayInJakarta()
let monthOffset = 0
let selectedDate: string | undefined
let frame: number | undefined
let confirmationId = ''
let editingAccount: Account | undefined
let opener: HTMLButtonElement | undefined
const profileFields = (profile?: Ledger['profile']) => `<label>Your name<input name="profile-name" maxlength="120" value="${escapeHtml(profile?.name ?? '')}"></label>
  <label>Language preference<select name="language"><option>English</option><option ${profile?.language==='Bahasa Indonesia'?'selected':''}>Bahasa Indonesia</option></select></label>
  <label>Salary per payday (Rp)<input name="salary" inputmode="numeric" value="${profile?.salary ?? ''}"></label>`
const profileFrom = (data:FormData) => ({
  name:value(data,'profile-name').slice(0,120), language:value(data,'language')==='Bahasa Indonesia'?'Bahasa Indonesia':'English',
  salary:value(data,'salary') ? positiveAmount(data,'salary',0n):0n,
})
let heldExpense: { fields: FormData; phrase: string; id: string } | undefined
let replacement: { ledger: Ledger; original: string } | undefined

const demoDay = '2026-12-08'
const displayLedger = () => ledger ?? example
const displayDay = () => ledger ? currentDay : demoDay
const field = (element: HTMLFormElement, name: string) => element.elements.namedItem(name) as HTMLInputElement
const value = (data: FormData, name: string) => String(data.get(name) ?? '').trim()
const nameValue = (data: FormData) => {
  const name = value(data, 'name')
  if (!name || name.length > 120) throw new Error('Enter a name of up to 120 characters.')
  return name
}

function showNotice(message: string, error = false) {
  notice.textContent = message
  notice.hidden = !message
  notice.classList.toggle('error', error)
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : 'The ledger could not be saved. Try again.'

function render() {
  preview.hidden = Boolean(ledger) || page === 'Settings'
  const current = displayLedger()
  const today = displayDay()
  document.querySelector('#cycle-label')!.textContent = page === 'Settings' ? '' :
    dateLabel(cycle(today, current.payday).next, { month: 'long' }) + ' cycle'
  if (page === 'Split bill') {
    if (ledger) void import('./split-screen.ts').then(module => module.renderSplit(content, ledger!))
    else content.innerHTML = '<p>Set up your ledger to split a receipt.</p>'
  }
  if (page === 'Activity' || page === 'Inbox') content.innerHTML = ledger ? activityView(ledger, page === 'Inbox') : ''
  if (page === 'Quick Add' && !dialog.open) content.innerHTML = '<section class="panel"><button class="button light" data-action="quick">Add an expense</button> <a href="/split/">Split a bill</a></section>'
  if (page === 'Insights') content.innerHTML = ledger ? insightsView(ledger,today) : ''
  if (page === 'Home') content.innerHTML = homeView(current, today) + `<section class="panel"><header class="section-heading"><h2>Spending</h2><a class="button minor" href="/insights/">Open insights</a></header>${spendingSummary(current,today)}</section>`
  if (page === 'Plan') content.innerHTML = planView(current, today, monthOffset, Boolean(ledger), selectedDate)
  if (page === 'Accounts') content.innerHTML = accountsView(current)
  if (page === 'Settings') content.innerHTML = settingsView(ledger) + (ledger ? progressView(ledger,today) : '')
  const payday = content.querySelector<HTMLFormElement>('[data-form=payday]')
  if (payday) syncPayday(payday)
  content.setAttribute('aria-busy', 'false')
  redraw()
}

function redraw() {
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#runway')
    if (canvas) drawRunway(canvas, displayLedger(), displayDay())
  })
}

function open(title: string, body: string) {
  document.querySelector('#dialog-title')!.textContent = title
  dialogBody.innerHTML = body
  if (!dialog.open) dialog.showModal()
  dialogBody.querySelector<HTMLElement>('input:not([type=hidden]), select, button')?.focus()
  const payday = dialogBody.querySelector<HTMLFormElement>('form:has([name=rule])')
  if (payday) syncPayday(payday)
}

function form(kind: string, fields: string, label: string) {
  return `<form data-form="${kind}">${fields}<p class="form-error" role="alert" hidden></p><button class="button light submit" type="submit">${label}</button></form>`
}

function setup() {
  confirmationId = crypto.randomUUID()
  open('Set up your ledger', form('setup', `<p class="muted">Choose your payday and add the first account you spend from.</p>
    <fieldset><legend>Payday</legend>${paydayFields(defaultPayday)}</fieldset>
    <fieldset><legend>First account</legend>${accountFields()}</fieldset>
    <details><summary>Personal setup (optional)</summary>${profileFields()}
      <label>Monthly bill template<select name="template"><option value="">Skip</option><option>Kos rent</option><option>Internet</option><option>Electricity</option></select></label>
      <label>Monthly bill amount (Rp)<input name="template-amount" inputmode="numeric"></label>
      <label>Goal name<input name="goal-name" maxlength="120"></label><label>Goal reserve (Rp)<input name="goal-reserve" inputmode="numeric"></label>
      <label>First expense description<input name="first-expense" maxlength="120"></label><label>First expense amount (Rp)<input name="first-amount" inputmode="numeric"></label>
      <p class="muted">Use Quick Add to post expenses or Inbox to review pasted payment details first.</p>
    </details>`, 'Create ledger'))
}

function accountFrom(data: FormData, id = crypto.randomUUID() as string): Account {
  const kind = value(data, 'kind')
  if (kind !== 'bank' && kind !== 'wallet' && kind !== 'cash') throw new Error('Choose an account type.')
  return { id, kind, name: nameValue(data), balance: parseAmount(value(data, 'balance')), included: data.has('included') }
}

function paydayFrom(data: FormData): Payday {
  const lastWorking = value(data, 'rule') === 'last'
  const day = lastWorking ? 31 : Number(value(data, 'day'))
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('Choose a payday from 1 to 31.')
  return { day, earlier: data.has('earlier'), lastWorking }
}

function positiveAmount(data: FormData, key: string, min: bigint) {
  const amount = parseAmount(value(data, key))
  if (amount < min) throw new Error(min === 0n ? 'Enter zero or a positive amount.' : 'Enter a positive amount.')
  return amount
}

function readExisting(current: Ledger | undefined) {
  if (!current) throw new Error('Set up your ledger first.')
  return current
}

function showAction(action: string, id = '') {
  if (action === 'close') { dialog.close(); return }
  if (action === 'setup') { setup(); return }
  if (action === 'select-date') {
    selectedDate = id || undefined
    render()
    content.querySelector<HTMLElement>(`[data-action="select-date"][data-id="${id}"]`)?.focus()
    return
  }
  if (action === 'previous' || action === 'next') {
    selectedDate = undefined
    monthOffset += action === 'previous' ? -1 : 1
    render()
    content.querySelector<HTMLElement>(`[data-action="${action}"]`)?.focus()
    return
  }
  if (action === 'import') { document.querySelector<HTMLInputElement>('#backup-file')?.click(); return }
  if (!ledger) { setup(); return }
  if (action === 'capture') {
    confirmationId = id || crypto.randomUUID()
    open('Capture expense', form('capture', captureFields(ledger, id), 'Save to inbox'))
  }
  if (action === 'entry' || action === 'reverse') {
    const entry = ledger.entries.find(row => row.id === id)
    if (!entry) return
    const eligible = !entry.kind && !entry.bill && entry.personal === undefined
    const hidden = `<input type="hidden" name="id" value="${escapeHtml(id)}">`
    if (action === 'reverse' && eligible) open('Reverse expense', form('reverse', hidden + '<p>Return the amount to its account and remove this expense?</p>', 'Reverse expense'))
    if (action === 'entry') open(entry.name, `<p>${formatMoney(movement(entry))} · ${dateLabel(todayInJakarta(new Date(entry.at)))}</p>
      <p>${escapeHtml(ledger.accounts.find(row=>row.id===entry.accountId)?.name ?? '')}</p>
      ${form('entry', hidden + `<label>Category<select name="category">${categoryOptions(ledger,entry.category)}</select></label><label class="check"><input type="checkbox" name="excluded" ${entry.excluded ? 'checked' : ''}>Exclude from spending budget</label>`, 'Save details')}
      ${eligible ? `<a class="button minor" href="/split/?expense=${encodeURIComponent(id)}">Split this bill</a> <button class="button minor" data-action="reverse" data-id="${escapeHtml(id)}">Reverse expense</button>` : ''}`)
  }
  if (action === 'alert') {
    void updateLedger(current=>{
      const active=readExisting(current)
      active.alertsRead=[...new Set([...(active.alertsRead??[]),id])]
      return active
    }).then(next=>{
      ledger=next
      render()
      const details=content.querySelector<HTMLDetailsElement>('#alert-filter')?.closest('details')
      if (details) { details.open=true; details.querySelector('select')?.focus() }
    }).catch(error=>showNotice(messageOf(error),true))
  }
  if (action === 'profile') open('Profile', form('profile',profileFields(ledger.profile),'Save profile'))
  if (action === 'reset') open('Delete local data', form('reset', '<p>Delete this ledger, including its splits and drafts, from this browser?</p>', 'Delete ledger'))
  if (action === 'export' || action === 'csv') {
    const url = URL.createObjectURL(new Blob([action === 'csv' ? csv(ledger) : serialize(ledger)], { type: action === 'csv' ? 'text/csv' : 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `monway-${currentDay}.${action === "csv" ? "csv" : "json"}`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  if (action === 'categories') {
    const expense = dialogBody.querySelector<HTMLFormElement>('[data-form=expense]')
    if (expense) heldExpense={fields:new FormData(expense),phrase:dialogBody.querySelector<HTMLInputElement>('[name=phrase]')?.value ?? '',id:confirmationId}
    open('Manage categories',form('category',categoryEditor(ledger,id,!!heldExpense),'Save category'))
  }
  if (action === 'quick' || action === 'resume-quick') {
    const draft = action==='resume-quick' ? heldExpense : undefined
    heldExpense=undefined
    confirmationId = draft?.id ?? crypto.randomUUID()
    open('New expense', `<a class="button minor" href="/split/">Split a bill</a><form data-form="shorthand" class="shorthand"><label>Describe the expense<input name="phrase" maxlength="200" placeholder="Try “kopi 25rb pake GoPay”"></label><button class="button primary" type="submit">Preview</button></form>
      ${form('expense', `<output class="expense-value" id="expense-value">Rp 0</output><p id="parse-note" class="muted" role="status" hidden></p>
      <label>Description<input name="name" maxlength="120" placeholder="e.g. Lunch" required></label>
      <div class="field-grid"><label>Amount (Rp)<input name="amount" inputmode="numeric" placeholder="0" required></label>
      <label>Paid with<select name="account" required>${accountOptions(ledger)}</select></label></div><label>Category<select name="category">${categoryOptions(ledger)}</select></label><button type="button" class="button minor" data-action="categories">Manage categories</button>`, 'Save expense')}`)
    if (draft) {
      const expense=dialogBody.querySelector<HTMLFormElement>('[data-form=expense]')!
      for (const [name,value] of draft.fields) field(expense,name).value=String(value)
      field(expense,'amount').dispatchEvent(new Event('input',{bubbles:true}))
      dialogBody.querySelector<HTMLInputElement>('[name=phrase]')!.value=draft.phrase
    }
  }
  if (action === 'account') {
    const account = ledger.accounts.find(item => item.id === id)
    editingAccount = account
    confirmationId = crypto.randomUUID()
    open(account ? 'Edit account' : 'Add an account', form('account', `<input type="hidden" name="id" value="${escapeHtml(account?.id ?? '')}">${accountFields(account)}`, 'Save account') + (account ? `<p>${account.checked ? 'Last checked ' + dateLabel(todayInJakarta(new Date(account.checked))) : 'Balance check needed'}</p>
      <h3>Account history</h3><ul class="items">${ledger.entries.filter(entry=>entry.accountId===id).slice().reverse().map(entry=>`<li class="item-row"><span>${escapeHtml(entry.name)}</span><span>${formatMoney(movement(entry))}</span></li>`).join('')}</ul>
      ${form('account-topup', `<input type="hidden" name="id" value="${escapeHtml(id)}"><label>Top up (Rp)<input name="amount" inputmode="numeric" required></label>`, 'Record top-up')}
      ${form('account-retire', `<input type="hidden" name="id" value="${escapeHtml(id)}">`, account.retired ? 'Restore account' : 'Retire account')}` : ''))
  }
  if (action === 'bill') {
    const existing = ledger.bills.find(bill => bill.id === id && !bill.retired)
    const progress = existing && billProgress(ledger, id)
    open(existing ? 'Commitment details' : 'Add a commitment', form('bill', `<input type="hidden" name="id" value="${escapeHtml(id)}">
      ${progress ? `<p>${progress.paid} paid occurrences${progress.end ? ' · Last scheduled ' + dateLabel(progress.end,{month:'long',year:'numeric'}) : ''}</p>` : ''}
      <label>Bill name<input name="name" maxlength="120" value="${escapeHtml(existing?.name ?? '')}" required></label>
      <label>Amount (Rp)<input name="amount" inputmode="numeric" value="${existing?.amount ?? ''}" required></label>
      <div class="field-grid"><label>First due date<input name="first" type="date" value="${existing?.first ?? currentDay}" required></label>
      <label>Monthly due day<input name="day" type="number" min="1" max="31" value="${existing?.day ?? Number(currentDay.slice(-2))}" required></label></div>
      <label>Number of instalments<input name="count" type="number" min="1" max="1200" value="${existing?.count ?? ''}" placeholder="Leave blank for recurring bills"></label>
      <label>Source account<select name="account"><option value="">Choose at payment</option>${accountOptions(ledger,existing?.accountId)}</select></label>`, 'Save bill') + (existing ? form('bill-retire', `<input type="hidden" name="id" value="${escapeHtml(id)}">`, 'Retire schedule') : ''))
  }
  if (action === 'envelope') {
    const row=ledger.envelopes?.find(item=>item.id===id)
    open(row?'Edit envelope':'Add envelope',form('envelope',`<input name="id" type="hidden" value="${escapeHtml(id)}">
    <label>Name<input name="name" value="${escapeHtml(row?.name??'')}" maxlength="120" required></label>
    <label>Due date<input name="date" type="date" value="${row?.date??currentDay}" required></label>
    <label>Target (Rp)<input name="amount" inputmode="numeric" value="${row?.amount??''}" required></label>
    <label>Saved (Rp)<input name="saved" inputmode="numeric" value="${row?.saved??0n}" required></label>`,'Save envelope'))
  }
  if (action === 'goal') {
    const row=id ? ledger.goals[Number(id)] : undefined
    open(row?'Edit goal':'Add a goal',form('goal',`<input name="id" type="hidden" value="${escapeHtml(id)}">
      <label>Goal name<input name="name" maxlength="120" value="${escapeHtml(row?.name??'')}" required></label>
      <label>Set aside per payday (Rp)<input name="amount" inputmode="numeric" value="${row?.automatic ? '' : row?.amount??''}" placeholder="Calculate from target and due date"></label>
      <label>Target (Rp)<input name="target" inputmode="numeric" value="${row?.target??''}"></label>
      <label>Saved (Rp)<input name="saved" inputmode="numeric" value="${row?.saved??0n}"></label>
      <label>Target date<input name="date" type="date" value="${row?.date??''}"></label>
      <label class="check"><input name="emergency" type="checkbox" ${row?.emergency?'checked':''}>Emergency fund</label>`,'Save goal'))
  }
  if (action === 'buffer') open('Edit buffer', form('buffer',
    `<label>Keep untouched (Rp)<input name="amount" inputmode="numeric" value="${ledger.buffer}" required></label>`, 'Save buffer'))
  if (action === 'pay') {
    const bill = scheduledBill(ledger.bills, id)
    if (!bill || bill.retired || ledger.entries.some(entry => entry.bill === id)) return
    open(`Pay ${bill.name}`, form('pay', `<p class="expense-value">${formatMoney(bill.amount)}</p>
      <input type="hidden" name="id" value="${escapeHtml(id)}">
      <label>Paid with<select name="account" required>${accountOptions(ledger,bill.accountId)}</select></label>`, 'Record payment'))
  }
}

document.addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]')
  if (button?.dataset.action) {
    if (!dialog.open) opener = button
    showAction(button.dataset.action, button.dataset.id)
  }
})

function syncPayday(formElement: HTMLFormElement) {
  const last = field(formElement, 'rule').value === 'last'
  field(formElement, 'day').disabled = last
  field(formElement, 'earlier').disabled = last
}

document.addEventListener('change', async event => {
  const input = event.target as HTMLInputElement
  if (input.id === 'alert-filter') for (const row of content.querySelectorAll<HTMLElement>('[data-alert]')) row.hidden=!!input.value && input.value!==row.dataset.alert
  if (input.name === 'rule'  && input.form) syncPayday(input.form)
  if (input.id !== 'backup-file') return
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (file.size > 25_000_000) throw new Error('Choose a Monway backup under 25 MB.')
    const incoming = restore(await file.text())
    const original = await readLedger()
    replacement = { ledger: incoming, original: original ? serialize(original) : '' }
    open('Restore backup', form('restore', `<p class="muted">${original ? 'This replaces the current ledger on this browser.' : 'This restores the ledger to this browser.'} The backup contains ${incoming.accounts.length} ${incoming.accounts.length === 1 ? 'account' : 'accounts'} and ${incoming.entries.length} ${incoming.entries.length === 1 ? 'entry' : 'entries'}.</p>`, original ? 'Replace ledger' : 'Restore ledger'))
  } catch (error) {
    showNotice(messageOf(error), true)
  }
})

document.addEventListener('input', event => {
  const input = event.target as HTMLInputElement
  if (ledger && (input.id === 'activity-query' || input.id === 'activity-category')) {
    const query = document.querySelector<HTMLInputElement>('#activity-query')!.value
    const category = document.querySelector<HTMLSelectElement>('#activity-category')!.value
    document.querySelector('#activity-list')!.innerHTML = activityRows(ledger, query, category)
  }
  if (input.form?.dataset.form === 'ask' || input.form?.dataset.form === 'afford') {
    for (const button of input.form.querySelectorAll<HTMLButtonElement>('button[name="intent"]')) button.disabled=true
  }
  if (input.name !== 'amount'   || input.form?.dataset.form !== 'expense') return
  const output = document.querySelector<HTMLOutputElement>('#expense-value')!
  try { output.value = formatMoney(parseAmount(input.value)) } catch { output.value = 'Rp 0' }
})

document.addEventListener('submit', async event => {
  const element = event.target as HTMLFormElement
  const kind = element.dataset.form
  if (!kind) return
  event.preventDefault()
  const data = new FormData(element, (event as SubmitEvent).submitter)
  if (kind === 'ambiguity') {
    const expense = document.querySelector<HTMLFormElement>('[data-form="expense"]')!
    field(expense, 'amount').value = value(data, 'choice')
    field(expense, 'amount').dispatchEvent(new Event('input', { bubbles: true }))
    element.remove()
    field(expense, 'name').focus()
    return
  }
  if (kind === 'shorthand') {
    const expense = document.querySelector<HTMLFormElement>('[data-form="expense"]')!
    try {
      const parsed = parseExpense(value(data, 'phrase'), readExisting(ledger).accounts)
      field(expense, 'name').value = parsed.description.slice(0, 120)
      field(expense, 'amount').value = parsed.amount?.toString() ?? ''
      field(expense, 'amount').dispatchEvent(new Event('input', { bubbles: true }))
      if (parsed.account) field(expense, 'account').value = parsed.account.id
      const note = document.querySelector<HTMLElement>('#parse-note')!
      note.textContent = parsed.amount ? 'Check the details before saving.' : 'Enter the exact amount in rupiah.'
      note.hidden = false
      dialogBody.querySelector('[data-form=ambiguity]')?.remove()
      const ambiguous = !parsed.amount && /(?:^|\s)(\d{1,12})(?=\s|$)/.exec(value(data, 'phrase'))
      if (ambiguous) {
        const units = BigInt(ambiguous[1])
        field(expense, 'name').value = value(data, 'phrase').replace(ambiguous[0], ' ').trim().slice(0,120)
        expense.insertAdjacentHTML('beforebegin', `<form data-form="ambiguity"><button type="submit" class="button minor" name="choice" value="${units}">${formatMoney(units)}</button> <button type="submit" class="button minor" name="choice" value="${units * 1000n}">${formatMoney(units * 1000n)}</button></form>`)
      }
      field(expense, parsed.amount ? 'name' : 'amount').focus()
    } catch (error) { showNotice(messageOf(error), true) }
    return
  }
  if (ledger && (kind === 'ask' || kind === 'afford') && !value(data,'intent')) {
    const output=element.querySelector('output')!
    try {
      const result = kind==='ask' ? answerQuestion(ledger,currentDay,value(data,'question')) : comparePurchase(data,ledger,currentDay)
      output.textContent=result.text
      for (const button of element.querySelectorAll<HTMLButtonElement>('button[name="intent"]')) {
        button.disabled=kind==='ask' && !('amount' in result && result.amount)
      }
      confirmationId=crypto.randomUUID()
    } catch (error) { output.textContent=messageOf(error) }
    return
  }
  const submit = (event as SubmitEvent).submitter as HTMLButtonElement ?? element.querySelector<HTMLButtonElement>('button[type="submit"]')!
  if (submit.disabled) return
  submit.disabled = true
  const draftId = confirmationId
  const originalAccount = editingAccount
  const backup = replacement
  const trigger = dialog.contains(element) ? opener : undefined
  const messages: Record<string, string> = { setup: 'Ledger created.', account: 'Account saved.', payday: 'Payday updated.',
    expense: 'Expense saved.', bill: 'Bill added.', pay: 'Payment recorded.', goal: 'Goal saved.', buffer: 'Buffer saved.', restore: 'Ledger restored.', afford: 'Planned purchase saved.', ask: 'Amount set aside.', reset: 'Ledger deleted.', category: 'Category saved.' }
  try {
    ledger = await updateLedger(current => {
      if (kind === 'restore') {
        if (!backup || backup.original !== (current ? serialize(current) : '')) {
          throw new Error('The ledger changed. Select the backup again before replacing it.')
        }
        return backup.ledger
      }
      if (kind === 'setup') {
        if (current) throw new Error('A ledger already exists. Reopen this page to use it.')
        const account = accountFrom(data)
        const next: Ledger = {version:2,splits:[],payday:paydayFrom(data),accounts:[account],bills:[],goals:[],entries:[],buffer:0n,profile:profileFrom(data)}
        const template = value(data,'template')
        if (template) next.bills.push({id:crypto.randomUUID(), name:template, day:Number(currentDay.slice(-2)), first:currentDay, amount:positiveAmount(data,'template-amount',1n), count:null})
        const goal = value(data,'goal-name')
        if (goal) next.goals.push({name:goal,amount:positiveAmount(data,'goal-reserve',0n)})
        const expense = value(data,'first-expense')
        if (expense) record(next,{id:draftId,name:expense,accountId:account.id,amount:positiveAmount(data,'first-amount',1n),at:new Date().toISOString()})
        return next
      }
      if (kind === 'reset') return undefined
      const active = readExisting(current)
      if (kind === 'profile') active.profile = profileFrom(data)
      const category = value(data, 'category')
      const categoryExists = categoryDefinitions(active).some(row=>row.id===category)
      if (kind === 'category') {
        const existingId=value(data,'id')
        if (existingId && !categoryDefinitions(active).some(row=>row.id===existingId)) throw Error('This category is unavailable.')
        saveCategory(active,{id:existingId||crypto.randomUUID(),name:nameValue(data),icon:value(data,'icon'),color:value(data,'color')})
      }
      if (kind === 'budget') {
        if (!categoryExists) throw Error('Choose a valid category.')
        active.budgets = {...active.budgets,[category]:positiveAmount(data,'amount',0n)}
      }
      if (kind === 'approve') approvePayday(active,currentDay)
      if (kind === 'ask' && value(data,'intent')==='reserve') {
        const result=answerQuestion(active,currentDay,value(data,'question'))
        if (result.amount) active.goals.push({name:'Purchase set-aside',amount:result.amount})
      }
      if (kind === 'afford') {
        const method=value(data,'intent')
        if (method!=='cash' && method!=='instalment') throw Error('Choose a payment method.')
        savePurchase(active,comparePurchase(data,active,currentDay),draftId,method)
      }
      if (kind === 'capture') {
        const phrase = value(data,'phrase')
        const parsed = parseExpense(phrase, active.accounts.filter(row=>!row.retired))
        const name = value(data,'name') || parsed.description
        const amount = value(data,'amount') ? positiveAmount(data,'amount',1n) : parsed.amount
        const accountId = parsed.account?.id ?? value(data,'account')
        if (!name || name.length > 120 || !amount || !categoryExists || !active.accounts.some(row=>row.id===accountId && !row.retired))
          throw new Error('Enter a description, positive amount and active account.')
        const previous = active.drafts?.find(row=>row.id===draftId)
        if (value(data,'id') && !previous) throw new Error('This draft has already been reviewed.')
        active.drafts = [...(active.drafts ?? []).filter(row=>row.id!==draftId), { id:draftId, name, accountId, amount, category, at:previous?.at ?? new Date().toISOString(), source:phrase ? 'Pasted' : previous?.source ?? 'Manual' }]
      }
      if (kind === 'review') reviewDrafts(active, data.getAll('draft').map(String), value(data,'intent')==='confirm')
      if (kind === 'reverse') reverseExpense(active,value(data,'id'))
      if (kind === 'entry') {
        const entry = active.entries.find(row => row.id === value(data,'id'))
        if (!entry || !categoryExists) throw new Error('Choose a valid transaction and category.')
        entry.category = category
        entry.excluded = data.has('excluded')
      }
      if (kind === 'payday') active.payday = paydayFrom(data)
      if (kind === 'account') {
        const id = value(data, 'id')
        const account = accountFrom(data, id || undefined)
        if (id) {
          const index = active.accounts.findIndex(item => item.id === id)
          if (index < 0) throw new Error('This account is no longer available.')
          const currentAccount = active.accounts[index]
          if (originalAccount && account.balance === originalAccount.balance) account.balance = currentAccount.balance
          else if (originalAccount && currentAccount.balance !== originalAccount.balance) {
            throw new Error('This balance changed in another tab. Reopen the account before correcting it.')
          }
          const adjustment = account.balance - currentAccount.balance
          if (adjustment) record(active, {id:draftId, accountId:id, name:'Balance correction', amount:adjustment>0n?adjustment:-adjustment, at:new Date().toISOString(), kind:adjustment>0n?'adjust-up':'adjust-down'})
          active.accounts[index] = {...currentAccount, ...account, checked:new Date().toISOString()}
        } else active.accounts.push(account)
      }
      if (kind === 'account-topup' || kind === 'account-retire') {
        const account = active.accounts.find(row=>row.id===value(data,'id'))
        if (!account) throw Error('Choose an account.')
        if (kind === 'account-topup') record(active, {id:draftId, accountId:account.id, name:'Top-up', amount:positiveAmount(data,'amount',1n), at:new Date().toISOString(), kind:'topup'})
        else {
          if (!account.retired && active.accounts.filter(row=>!row.retired).length===1) throw Error('Keep at least one active account.')
          account.retired = !account.retired
        }
      }
      if (kind === 'expense' && categoryExists) record(active, { id: draftId, name: nameValue(data), accountId: value(data, 'account'),
        at: new Date().toISOString(), category, amount: positiveAmount(data, 'amount', 1n) })
      if (kind === 'pay') payBill(active, value(data, 'id'), value(data, 'account'), new Date().toISOString())
      if (kind === 'bill') {
        const first = value(data, 'first')
        const day = Number(value(data, 'day'))
        const count = value(data, 'count') ? Number(value(data, 'count')) : null
        if (!validDate(first) || !Number.isInteger(day) || day < 1 || day > 31 ||
          (count !== null && (!Number.isInteger(count) || count < 1 || count > 1200))) throw new Error('Check the schedule dates and instalment count.')
        const editId = value(data,'id')
        const previous = active.bills.find(row=>row.id===editId && !row.retired)
        if (editId && !previous) throw Error('This schedule is no longer active.')
        const lastPaid = active.entries.filter(row=>row.bill?.startsWith(editId+':')).map(row=>row.bill!.split(':')[1]).sort().at(-1)
        if (lastPaid && first<=lastPaid) throw Error('Choose a first date after the last paid occurrence (' + lastPaid + ').')
        if (previous) previous.retired = true
        const accountId = value(data,'account')
        active.bills.push({ id: crypto.randomUUID(), name: nameValue(data), amount: positiveAmount(data, 'amount', 1n), first, day, count, ...(accountId ? {accountId} : {}), ...(previous ? {replaces:previous.id} : {}) })
      }
      if (kind === 'bill-retire') {
        const bill=active.bills.find(row=>row.id===value(data,'id'))
        if (bill) bill.retired=true
      }
      if (kind === 'thr') {
        const months=Number(value(data,'months'))
        if (!Number.isInteger(months) || months<0 || months>1200) throw Error('Enter a valid number of months.')
        const date=value(data,'date')
        if (!validDate(date)) throw Error('Enter a valid Lebaran date.')
        active.lebaranDate=date
        active.serviceMonths=months
      }
      if (kind === 'envelope') {
        const date=value(data,'date')
        if (!validDate(date)) throw Error('Enter a valid date.')
        const id=value(data,'id') || crypto.randomUUID()
        const row={id,date,name:nameValue(data),amount:positiveAmount(data,'amount',0n),saved:positiveAmount(data,'saved',0n)}
        active.envelopes=[...(active.envelopes??[]).filter(item=>item.id!==id),row]
      }
      if (kind === 'goal') {
        const date=value(data,'date')
        if (date && !validDate(date)) throw Error('Enter a valid target date.')
        const id=value(data,'id')
        const target=value(data,'target') ? positiveAmount(data,'target',0n) : 0n
        const saved=positiveAmount(data,'saved',0n)
        const cycles=goalMonths(cycle(currentDay,active.payday).next,date || undefined)
        const amount=value(data,'amount') ? positiveAmount(data,'amount',0n) : goalContribution(target,saved,cycles)
        const goal={...(id ? active.goals[Number(id)] : undefined),name:nameValue(data),amount,target,saved,automatic:!value(data,'amount'),emergency:data.has('emergency'),date:date || undefined}
        if (id && !active.goals[Number(id)]) throw Error('This goal is no longer available.')
        if (id) active.goals[Number(id)]=goal
        else active.goals.push(goal)
      }
      if (kind === 'buffer') active.buffer = positiveAmount(data, 'amount', 0n)
      return active
    })
    if (kind==='category' && heldExpense) {
      showAction('resume-quick')
      showNotice('Category saved.')
      return
    }
    if (kind === 'reset') Object.keys(sessionStorage).filter(key=>key.startsWith('monway-split-draft:')).forEach(key=>sessionStorage.removeItem(key))
    if (dialog.open) dialog.close()
    replacement = undefined
    render()
    const saved = ledger ? figures(ledger, currentDay).safe : 0n
    showNotice(kind === 'expense'
      ? `Expense saved. ${saved < 0n ? 'Shortfall' : 'Safe to spend now'} ${formatMoney(saved < 0n ? -saved : saved)}.`
      : (messages[kind] ?? 'Saved.'))
    if (trigger?.isConnected && !trigger.closest('[hidden]')) trigger.focus()
    else if (trigger?.dataset.action) {
      const action = trigger.dataset.action
      const id = trigger.dataset.id
      const selector = `button[data-action="${CSS.escape(action)}"]${id ? `[data-id="${CSS.escape(id)}"]` : ''}`
      const next = document.querySelector<HTMLButtonElement>(selector)
      if (next && !next.closest('[hidden]')) next.focus()
      else { notice.tabIndex = -1; notice.focus() }
    }
  } catch (error) {
    const inline = element.querySelector<HTMLElement>('.form-error')
    if (inline) { inline.textContent = messageOf(error); inline.hidden = false }
    else showNotice(messageOf(error), true)
  } finally {
    submit.disabled = false
  }
})

dialog.addEventListener('close', () => { if (!dialog.open) { dialogBody.replaceChildren(); heldExpense=undefined } })
window.addEventListener('resize', redraw)
async function refresh(force = false) {
  try {
    const current = await readLedger()
    const today = todayInJakarta()
    const changed = (current ? serialize(current) : '') !== (ledger ? serialize(ledger) : '')
    if (force || changed || today !== currentDay) {
      ledger = current
      currentDay = today
      render()
    }
  } catch {
    content.setAttribute('aria-busy', 'false')
    showNotice('This browser could not open local storage. Check your browser settings and reload.', true)
  }
}
window.addEventListener('focus', () => void refresh())
window.setInterval(() => {
  if (!document.hidden && todayInJakarta() !== currentDay) void refresh()
}, 1000)
void refresh(true)
