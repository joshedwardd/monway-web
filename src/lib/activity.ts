import { categoryDefinitions, categoryColors, categoryIcons } from './categories.ts'
import { formatMoney, movement, type Ledger } from './money.ts'
import { accountOptions, escapeHtml } from './views.ts'
import { possibleDuplicate } from './workflows.ts'

export function categoryOptions(ledger: Ledger, active?: string) {
  return categoryDefinitions(ledger).map(row=>`<option value="${escapeHtml(row.id)}" ${active===row.id?'selected':''}>${escapeHtml(row.name)}</option>`).join('')
}

export function categoryEditor(ledger: Ledger, id: string, returnToQuickAdd: boolean) {
  const definitions=categoryDefinitions(ledger)
  const current=definitions.find(row=>row.id===id)
  return `<div class="category-list">${definitions.map(row=>`<button type="button" class="button minor" data-action="categories" data-id="${escapeHtml(row.id)}"><span style="color:${row.color}" aria-hidden="true">${row.icon}</span> ${escapeHtml(row.name)}</button>`).join('')}
    <button type="button" class="button minor" data-action="categories">New category</button></div>
    <h3>${current?'Edit category':'Add category'}</h3>
    <input type="hidden" name="id" value="${escapeHtml(current?.id??'')}">
    <label>Name<input name="name" maxlength="64" value="${escapeHtml(current?.name??'')}" required></label>
    <div class="field-grid"><label>Icon<select name="icon">${categoryIcons.map(icon=>`<option ${icon===current?.icon?'selected':''}>${icon}</option>`).join('')}</select></label>
    <label>Color<select name="color">${categoryColors.map((color,index)=>`<option value="${color}" ${color===current?.color?'selected':''}>${['Blue','Amber','Green','Purple','Coral'][index]}</option>`).join('')}</select></label></div>
    ${returnToQuickAdd?'<button type="button" class="button minor" data-action="resume-quick">Back to expense</button>':''}`
}

export function activityView(ledger: Ledger, inbox: boolean) {
  if (inbox) return `<section class="panel"><header class="section-heading"><h2>Review captured expenses</h2>
    <button class="button minor" data-action="capture">Capture expense</button></header>
    <p class="muted">Paste payment details or enter an expense to review before posting.</p>
    <form data-form="review"><ul class="items">${(ledger.drafts ?? []).map(draft => `<li class="item-row">
      <label class="check"><input type="checkbox" name="draft" value="${escapeHtml(draft.id)}">${escapeHtml(draft.name)}</label>
      <span>${formatMoney(draft.amount)} · ${draft.source}${possibleDuplicate(ledger, draft) ? ' · Possible duplicate' : ''}</span>
      <button type="button" class="button minor" data-action="capture" data-id="${escapeHtml(draft.id)}">Edit</button>
    </li>`).join('')}</ul>${ledger.drafts?.length ? '<button class="button light" type="submit" name="intent" value="confirm">Confirm selected</button> <button class="button minor" type="submit" name="intent" value="discard">Discard selected</button>' : '<p>No expenses to review.</p>'}
    <p class="form-error" role="alert" hidden></p></form></section>`
  return `<section class="panel"><header class="section-heading"><h2>Transactions</h2><a class="button minor" href="/inbox/">Inbox</a></header>
    <div class="field-grid"><label>Search transactions<input id="activity-query" type="search"></label>
    <label>Category<select id="activity-category"><option value="">All categories</option>${categoryOptions(ledger)}</select></label></div>
    <div id="activity-list">${activityRows(ledger)}</div></section>`
}

export function activityRows(ledger: Ledger, query = '', category = '') {
  const entries = ledger.entries.filter(entry => (!category || entry.category === category) &&
    entry.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => b.at.localeCompare(a.at))
  const names = new Map(categoryDefinitions(ledger).map(row=>[row.id,row.name]))
  const days = Map.groupBy(entries, entry => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date(entry.at)))
  return [...days].map(([day, rows]) => `<h3>${day}</h3><ul class="items">${rows.map(entry => `<li class="item-row">
    <div class="item-name"><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(names.get(entry.category ?? '') ?? 'Uncategorized')} · ${escapeHtml(ledger.accounts.find(a=>a.id===entry.accountId)?.name ?? '')}</small></div>
    <strong>${formatMoney(movement(entry))}</strong><button class="button minor" data-action="entry" data-id="${escapeHtml(entry.id)}">Details</button></li>`).join('')}</ul>`).join('') || '<p>No matching transactions.</p>'
}

export function captureFields(ledger: Ledger, id: string) {
  const draft = ledger.drafts?.find(row=>row.id === id)
  return `<input type="hidden" name="id" value="${escapeHtml(id)}">
    <label>Paste payment details<input name="phrase" maxlength="200" placeholder="kopi 25rb pake GoPay"></label>
    <label>Description<input name="name" maxlength="120" value="${escapeHtml(draft?.name ?? '')}"></label>
    <label>Amount (Rp)<input name="amount" inputmode="numeric" value="${draft?.amount ?? ''}"></label>
    <label>Paid with<select name="account">${accountOptions(ledger).replace(`value="${escapeHtml(draft?.accountId ?? '')}"`, `selected value="${escapeHtml(draft?.accountId ?? '')}"`)}</select></label>
    <label>Category<select name="category">${categoryOptions(ledger,draft?.category)}</select></label>`
}
