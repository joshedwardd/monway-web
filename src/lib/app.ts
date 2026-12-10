import { example } from './example.ts'
import { cycle, dateLabel, figures, formatMoney, parseAmount, parseExpense, payBill, scheduledBill,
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
let frame: number | undefined
let confirmationId = ''
let editingAccount: Account | undefined
let opener: HTMLButtonElement | undefined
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
  if (page === 'Home') content.innerHTML = homeView(current, today)
  if (page === 'Plan') content.innerHTML = planView(current, today, monthOffset, Boolean(ledger))
  if (page === 'Accounts') content.innerHTML = accountsView(current)
  if (page === 'Settings') content.innerHTML = settingsView(ledger)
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
  open('Set up your ledger', form('setup', `<p class="muted">Choose your payday and add the first account you spend from.</p>
    <fieldset><legend>Payday</legend>${paydayFields(defaultPayday)}</fieldset>
    <fieldset><legend>First account</legend>${accountFields()}</fieldset>`, 'Create ledger'))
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
  if (action === 'previous' || action === 'next') {
    monthOffset += action === 'previous' ? -1 : 1
    render()
    content.querySelector<HTMLElement>(`[data-action="${action}"]`)?.focus()
    return
  }
  if (action === 'import') { document.querySelector<HTMLInputElement>('#backup-file')?.click(); return }
  if (!ledger) { setup(); return }
  if (action === 'export') {
    const url = URL.createObjectURL(new Blob([serialize(ledger)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `monway-${currentDay}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  if (action === 'quick') {
    confirmationId = crypto.randomUUID()
    open('New expense', `<form data-form="shorthand" class="shorthand"><label>Describe the expense<input name="phrase" maxlength="200" placeholder="Try “kopi 25rb pake GoPay”"></label><button class="button primary" type="submit">Preview</button></form>
      ${form('expense', `<output class="expense-value" id="expense-value">Rp 0</output><p id="parse-note" class="muted" role="status" hidden></p>
      <label>Description<input name="name" maxlength="120" placeholder="e.g. Lunch" required></label>
      <div class="field-grid"><label>Amount (Rp)<input name="amount" inputmode="numeric" placeholder="0" required></label>
      <label>Paid with<select name="account" required>${accountOptions(ledger)}</select></label></div>`, 'Save expense')}`)
  }
  if (action === 'account') {
    const account = ledger.accounts.find(item => item.id === id)
    editingAccount = account
    open(account ? 'Edit account' : 'Add an account', form('account', `<input type="hidden" name="id" value="${escapeHtml(account?.id ?? '')}">${accountFields(account)}`, 'Save account'))
  }
  if (action === 'bill') {
    open('Add a commitment', form('bill', `<label>Bill name<input name="name" maxlength="120" placeholder="e.g. Kos rent" required></label>
      <label>Amount (Rp)<input name="amount" inputmode="numeric" required></label>
      <div class="field-grid"><label>First due date<input name="first" type="date" value="${currentDay}" required></label>
      <label>Monthly due day<input name="day" type="number" min="1" max="31" value="${Number(currentDay.slice(-2))}" required></label></div>
      <label>Number of instalments<input name="count" type="number" min="1" max="1200" placeholder="Leave blank for recurring bills"></label>`, 'Save bill'))
  }
  if (action === 'goal' || action === 'buffer') {
    const goal = action === 'goal'
    open(goal ? 'Add a goal' : 'Edit buffer', form(action, `${goal ? '<label>Goal name<input name="name" maxlength="120" required></label>' : ''}
      <label>${goal ? 'Set aside per payday' : 'Keep untouched'} (Rp)<input name="amount" inputmode="numeric" value="${goal ? '' : ledger.buffer}" required></label>`, goal ? 'Save goal' : 'Save buffer'))
  }
  if (action === 'pay') {
    const bill = scheduledBill(ledger.bills, id)
    if (!bill || ledger.entries.some(entry => entry.bill === id)) return
    open(`Pay ${bill.name}`, form('pay', `<p class="expense-value">${formatMoney(bill.amount)}</p>
      <input type="hidden" name="id" value="${escapeHtml(id)}">
      <label>Paid with<select name="account" required>${accountOptions(ledger)}</select></label>`, 'Record payment'))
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
  if (input.name === 'rule' && input.form) syncPayday(input.form)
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
  if (input.name !== 'amount' || input.form?.dataset.form !== 'expense') return
  const output = document.querySelector<HTMLOutputElement>('#expense-value')!
  try { output.value = formatMoney(parseAmount(input.value)) } catch { output.value = 'Rp 0' }
})

document.addEventListener('submit', async event => {
  const element = event.target as HTMLFormElement
  const kind = element.dataset.form
  if (!kind) return
  event.preventDefault()
  const data = new FormData(element)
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
      field(expense, parsed.amount ? 'name' : 'amount').focus()
    } catch (error) { showNotice(messageOf(error), true) }
    return
  }
  const submit = element.querySelector<HTMLButtonElement>('button[type="submit"]')!
  if (submit.disabled) return
  submit.disabled = true
  const draftId = confirmationId
  const originalAccount = editingAccount
  const backup = replacement
  const trigger = dialog.contains(element) ? opener : undefined
  const messages: Record<string, string> = { setup: 'Ledger created.', account: 'Account saved.', payday: 'Payday updated.',
    expense: 'Expense saved.', bill: 'Bill added.', pay: 'Payment recorded.', goal: 'Goal saved.', buffer: 'Buffer saved.', restore: 'Ledger restored.' }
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
        return { version: 1, payday: paydayFrom(data), accounts: [accountFrom(data)], bills: [], goals: [], entries: [], buffer: 0n }
      }
      const active = readExisting(current)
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
          active.accounts[index] = account
        } else active.accounts.push(account)
      }
      if (kind === 'expense') record(active, { id: draftId, name: nameValue(data), accountId: value(data, 'account'),
        at: new Date().toISOString(), amount: positiveAmount(data, 'amount', 1n) })
      if (kind === 'pay') payBill(active, value(data, 'id'), value(data, 'account'), new Date().toISOString())
      if (kind === 'bill') {
        const first = value(data, 'first')
        const day = Number(value(data, 'day'))
        const count = value(data, 'count') ? Number(value(data, 'count')) : null
        if (!validDate(first) || !Number.isInteger(day) || day < 1 || day > 31 ||
          (count !== null && (!Number.isInteger(count) || count < 1 || count > 1200))) throw new Error('Check the schedule dates and instalment count.')
        active.bills.push({ id: crypto.randomUUID(), name: nameValue(data), amount: positiveAmount(data, 'amount', 1n), first, day, count })
      }
      if (kind === 'goal') active.goals.push({ name: nameValue(data), amount: positiveAmount(data, 'amount', 0n) })
      if (kind === 'buffer') active.buffer = positiveAmount(data, 'amount', 0n)
      return active
    })
    if (dialog.open) dialog.close()
    replacement = undefined
    render()
    const saved = figures(ledger, currentDay).safe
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

dialog.addEventListener('close', () => { if (!dialog.open) dialogBody.replaceChildren() })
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
