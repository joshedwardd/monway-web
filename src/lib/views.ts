import { movement } from './money.ts'
import { addDays, dateLabel, difference, dueInMonth, figures, formatMoney, occurrences, todayInJakarta } from './money.ts'
import type { Ledger, Payday } from './money.ts'

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
const amount = (value: bigint) => escapeHtml(formatMoney(value))

export function paydayFields(payday: Payday) {
  return `
    <div class="field-grid"><label>Payday rule<select name="rule">
      <option value="fixed" ${payday.lastWorking ? '' : 'selected'}>Day of the month</option>
      <option value="last" ${payday.lastWorking ? 'selected' : ''}>Last working day</option>
    </select></label>
    <label>Payday date<input name="day" type="number" min="1" max="31" value="${payday.day}" required></label></div>
    <label class="check"><input type="checkbox" name="earlier" ${payday.earlier ? 'checked' : ''}> Move payday earlier for weekends and holidays</label>`
}

export function accountFields(account?: Ledger['accounts'][number]) {
  return `<label>Account name<input name="name" maxlength="120" placeholder="e.g. GoPay" value="${escapeHtml(account?.name ?? '')}" required></label>
    <div class="field-grid"><label>Account type<select name="kind">${[['bank', 'Bank'], ['wallet', 'E-wallet'], ['cash', 'Cash']].map(([kind, label]) => `<option value="${kind}" ${account?.kind === kind ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <label>Current balance (Rp)<input name="balance" inputmode="numeric" placeholder="0" value="${account?.balance ?? ''}" required></label></div>
    <label class="check"><input type="checkbox" name="included" ${account?.included === false ? '' : 'checked'}> Include in safe to spend</label>`
}

export function accountOptions(ledger: Ledger, selected?: string) {
  return ledger.accounts.filter(account => !account.retired).map(account => `<option ${selected === account.id ? 'selected' : ''} value="${escapeHtml(account.id)}">${escapeHtml(account.name)}</option>`).join('')
}

function billRow(item: ReturnType<typeof occurrences>[number], today: string, enabled: boolean, firstDue?: string) {
  const overdue = item.due < today
  return `<li class="item-row">
    <span class="item-mark bill-mark">${escapeHtml(initials(item.bill.name))}</span>
    <div class="item-name"><strong>${escapeHtml(item.bill.name)}</strong><small class="${overdue ? 'amber' : ''}">${overdue ? 'Overdue · ' : ''}${dateLabel(item.due)}</small></div>
    <strong class="row-amount">${amount(item.bill.amount)}</strong>
    ${enabled && firstDue === item.due ? `<button class="button minor" data-action="pay" data-id="${escapeHtml(item.id)}" aria-label="Record payment for ${escapeHtml(item.bill.name)}">Pay</button>` : enabled && firstDue ? `<small>Pay ${dateLabel(firstDue)} first</small>` : ''}
  </li>`
}

export function homeView(ledger: Ledger, today: string) {
  const view = figures(ledger, today)
  const setAside = view.goals + ledger.buffer
  const progress = Math.round(view.progress * 100)
  const entries = [...ledger.entries].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5)
  return `
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-label"><span class="local-dot"></span>${view.safe < 0n ? 'Shortfall before payday' : 'Safe to spend'}</div>
        <div class="hero-amount">${amount(view.safe < 0n ? -view.safe : view.safe)}</div>
        <p>After bills, goals and your buffer.</p>
        <div class="hero-metrics"><div><span>Daily allowance</span><strong>${amount(view.daily)}</strong></div><div><span>Left today</span><strong>${amount(view.left)}</strong></div></div>
      </div>
      <div class="payday-card">
        <span>Next payday</span><strong class="day-number">${view.days}</strong><span>days to payday</span>
        <div class="cycle-progress" role="progressbar" aria-label="Payday cycle progress" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
        <div class="cycle-date"><span>${dateLabel(view.start)}</span><strong>${dateLabel(view.next)}</strong></div>
      </div>
    </section>
    ${view.covered || (!ledger.payday.earlier && !ledger.payday.lastWorking) ? '' : '<p class="amber calendar-note">The holiday calendar has limited coverage for this cycle.</p>'}
    <div class="dashboard-grid">
      <section class="panel runway">
        <header class="section-heading"><div><h2>Runway to payday</h2><p>${view.bills.length} ${view.bills.length === 1 ? 'bill' : 'bills'} · ${amount(view.reserve)} reserved</p></div><a class="button minor" href="/plan/">View plan <span aria-hidden="true">↗</span></a></header>
        ${setAside > 0n ? `<p class="runway-target">Set aside · ${amount(setAside)}</p>` : ''}
        <canvas id="runway" height="154" role="img" aria-label="Projected balance falling toward payday as bills and daily spending are deducted"></canvas>
        <div class="chart-labels"><span>Today · ${amount(view.balance)}</span><span>Payday · ${amount(view.balance - view.reserve - (view.safe > 0n ? view.safe : 0n))}</span></div>
      </section>
      <section class="panel recent">
        <header class="section-heading"><div><h2>Recent activity</h2><p><a href="/activity/">All activity</a> · <a href="/inbox/">Inbox</a></p></div><a class="button minor" href="/split/">Split bill</a></header>
        <ul class="items">${entries.map(entry => `<li class="item-row">
          <span class="item-mark">${escapeHtml(initials(entry.name))}</span>
          <div class="item-name"><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(ledger.accounts.find(account => account.id === entry.accountId)?.name ?? '')} · ${dateLabel(todayInJakarta(new Date(entry.at)))}</small></div>
          ${!entry.bill && !entry.kind && entry.personal === undefined ? `<a href="/split/?expense=${encodeURIComponent(entry.id)}">Split</a>` : ''}<strong class="row-amount">${amount(movement(entry))}</strong>
        </li>`).join('')}</ul>
        ${entries.length ? '' : '<p class="empty">Your confirmed expenses and bill payments will appear here.</p>'}
      </section>
    </div>`
}

export function planView(ledger: Ledger, today: string, month: number, enabled: boolean, selected?: string) {
  const view = figures(ledger, today)
  const first = dueInMonth(today, month, 1)
  const end = dueInMonth(today, month + 1, 1)
  const startCell = addDays(first, -((new Date(first).getUTCDay() + 6) % 7))
  const cells = Math.ceil(difference(startCell, end) / 7) * 7
  const endOfGrid = addDays(startCell, cells)
  const outstanding = occurrences(ledger, endOfGrid,today)
  const days = Array.from({ length: cells }, (_, index) => {
    const date = addDays(startCell, index)
    const bill = outstanding.some(item => item.due === date)
    return `<button type="button" data-action="select-date" data-id="${date}" aria-pressed="${selected === date}" class="calendar-day ${date < first || date >= end ? 'outside' : ''} ${date === today ? 'today' : ''} ${date === view.next ? 'payday' : ''}" ${date === today ? 'aria-current="date"' : ''} aria-label="${dateLabel(date)}${bill ? ', bill due' : ''}${date === view.next ? ', payday' : ''}">${Number(date.slice(-2))}${date === view.next ? '<i class="payday-marker" aria-hidden="true">P</i>' : bill ? '<i aria-hidden="true"></i>' : ''}</button>`
  }).join('')
  const candidates = occurrences(ledger, selected && selected >= endOfGrid ? addDays(selected,1) : endOfGrid > view.next ? endOfGrid : view.next,today)
  const upcoming = candidates.filter(item => !selected || item.due === selected)
  return `
    <section class="section-summary"><p>Due before payday</p><strong>${amount(view.reserve)}</strong></section>
    <div class="plan-grid">
      <section class="panel calendar">
        <header class="section-heading"><button class="icon-button" data-action="previous" aria-label="Previous month">‹</button><h2>${dateLabel(first, { month: 'long', year: 'numeric' })}</h2><button class="icon-button" data-action="next" aria-label="Next month">›</button></header>
        <div class="calendar-grid">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => `<span class="weekday">${day}</span>`).join('')}${days}</div><div class="calendar-legend"><span>□ Today</span><span>• Bill due</span><span>P Payday</span></div>
      </section>
      <section class="panel"><header class="section-heading"><div><h2>Commitments</h2><p>${selected ? dateLabel(selected) : 'Unpaid occurrences'}</p></div><button class="button minor" data-action="bill">+ Add bill</button></header>
        <ul class="items">${upcoming.map(item => billRow(item, today, enabled, candidates.find(row=>row.bill.id===item.bill.id)?.due)).join('')}</ul>
        ${upcoming.length ? '' : '<p class="empty">No bills due in this period.</p>'}
        ${selected ? '<button class="button minor" data-action="select-date">Show all dates</button>' : ''}
        <details><summary>Manage schedules</summary><ul class="items">${ledger.bills.filter(b=>!b.retired).map(b=>`<li class="item-row"><span>${escapeHtml(b.name)}</span><button class="button minor" data-action="bill" data-id="${escapeHtml(b.id)}">Details</button></li>`).join('')}</ul></details>
      </section>
      <section class="panel goals"><header class="section-heading"><div><h2>Set aside</h2><p>Reserved every payday</p></div><button class="button minor" data-action="goal">+ Add goal</button></header>
        <ul class="items">${ledger.goals.map(goal => `<li class="item-row"><strong class="item-name">${escapeHtml(goal.name)}</strong><strong class="row-amount">${amount(goal.amount)}</strong></li>`).join('')}
        <li class="item-row"><strong class="item-name">Buffer</strong><strong class="row-amount">${amount(ledger.buffer)}</strong><button class="button minor" data-action="buffer">Edit</button></li></ul>
      </section>
    </div>`
}

export function accountsView(ledger: Ledger) {
  const balance = ledger.accounts.reduce((total, account) => total + (account.retired ? 0n : account.balance), 0n)
  return `
    <section class="section-summary with-action"><div><p>Across ${ledger.accounts.length} ${ledger.accounts.length === 1 ? 'account' : 'accounts'}</p><strong>${amount(balance)}</strong></div><button class="button light" data-action="account">+ Add account</button></section>
    <div class="wallet">${ledger.accounts.map((account, index) => `
      <button class="account-card color-${account.kind === 'cash' ? 3 : account.kind === 'wallet' ? 2 : index % 2}" data-action="account" data-id="${escapeHtml(account.id)}">
        <span class="account-card-top"><span class="item-mark">${escapeHtml(initials(account.name))}</span><strong>${escapeHtml(account.name)}</strong><span aria-hidden="true">↗</span></span>
        <span class="account-card-amount">${amount(account.balance)}</span>
        <span class="account-card-foot"><span>${{ bank: 'Bank account', wallet: 'E-wallet', cash: 'Cash' }[account.kind]}</span><span>${account.retired ? 'Retired' : account.included ? 'Included in safe to spend' : 'Excluded from safe to spend'}</span></span>
      </button>`).join('')}</div>`
}

export function settingsView(ledger?: Ledger) {
  return `<div class="settings-grid">${ledger ? `<section class="panel"><h2>${escapeHtml(ledger.profile?.name || 'Profile')}</h2><button class="button minor" data-action="profile">Edit profile and income</button> <button class="button minor" data-action="categories">Manage categories</button></section>` : ''}<section class="panel"><header class="section-heading"><div><h2>Payday</h2><p>Your monthly cycle</p></div></header>
    ${ledger ? `<form data-form="payday">${paydayFields(ledger.payday)}<button class="button light" type="submit">Save payday</button></form>` : '<p class="empty">Set up your ledger to choose a payday.</p><button class="button light" data-action="setup">Get started</button>'}
    </section><section class="panel" id="backup"><header class="section-heading"><div><h2>Your data</h2><p>${ledger ? ledger.entries.length + ' entries stored on this device. Receipt scanning uploads a selected image only when you submit it. Your browser profile controls access to the ledger.' : 'Back up this browser’s ledger or restore a Monway file.'}</p></div></header>
    <div class="backup-actions"><button class="button minor" data-action="export" ${ledger ? '' : 'disabled'}>Export backup</button><button class="button minor" data-action="import">Restore backup</button>${ledger ? '<button class="button minor" data-action="csv">Export CSV</button><button class="button minor" data-action="reset">Delete local data</button>' : ''}</div>
    <input id="backup-file" type="file" accept=".json,application/json" hidden>
  </section></div>`
}

export function drawRunway(canvas: HTMLCanvasElement, ledger: Ledger, today: string) {
  const view = figures(ledger, today)
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!width || !height) return
  const ratio = window.devicePixelRatio
  canvas.width = width * ratio
  canvas.height = height * ratio
  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(ratio, ratio)
  const values = Array.from({ length: view.days + 1 }, (_, index) => {
    const due = view.bills.reduce((total, item) =>
      Math.max(1, difference(today, item.due)) <= index ? total + item.bill.amount : total, 0n)
    return Number(view.balance - due - (view.safe > 0n ? view.safe * BigInt(index) / BigInt(view.days) : 0n))
  })
  const setAside = Number(view.goals + ledger.buffer)
  const scale = setAside > 0 ? [...values, setAside] : values
  const max = Math.max(...scale)
  const min = Math.min(...scale)
  const yFor = (value: number) => 16 + (max - value) / (max - min || 1) * (height - 35)
  const points = values.map((value, index) => [4 + index / view.days * (width - 8), yFor(value)])
  context.strokeStyle = '#292d39'
  context.setLineDash([3, 4])
  for (const y of [16, height / 2, height - 17]) {
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke()
  }
  context.setLineDash([])
  const gradient = context.createLinearGradient(0, 16, 0, height)
  gradient.addColorStop(0, '#4d8cff55')
  gradient.addColorStop(1, '#4d8cff06')
  context.beginPath()
  points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y))
  context.lineTo(width - 4, height); context.lineTo(4, height); context.closePath()
  context.fillStyle = gradient; context.fill()
  context.beginPath()
  points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y))
  context.strokeStyle = '#83b5ff'; context.lineWidth = 2; context.stroke()
  if (setAside > 0) {
    const y = yFor(setAside)
    context.beginPath(); context.moveTo(4, y); context.lineTo(width - 4, y)
    context.strokeStyle = '#c5cede'
    context.lineWidth = 1
    context.setLineDash([6, 4])
    context.stroke()
    context.setLineDash([])
  }
  for (const index of new Set(view.bills.map(item => Math.max(1, difference(today, item.due))))) {
    const [x, y] = points[index]
    context.beginPath(); context.arc(x, y, 4, 0, Math.PI * 2)
    context.fillStyle = '#f5ac4d'; context.fill()
  }
}
