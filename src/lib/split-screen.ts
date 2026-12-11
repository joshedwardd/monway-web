import { formatMoney, parseAmount, type Ledger } from './money.ts'
import { allocate, postSplit, settle, type Receipt, type Split } from './split.ts'
import { updateLedger } from './storage.ts'
import { escapeHtml as h } from './views.ts'

const params = new URLSearchParams(location.search)
const original = params.get('expense') || undefined
const key = 'monway-split-draft:' + (original || 'new')
const button = (label: string, cmd: string, index = '') =>
  `<button type="button" class="button minor" data-cmd="${cmd}" data-index="${h(index)}">${h(label)}</button>`
const input = (label: string, name: string, value: string, numeric = false) =>
  `<label>${label}<input name="${name}" value="${h(value)}" maxlength="${numeric ? 24 : 120}" ${numeric ? 'inputmode="numeric"' : ''} required></label>`
const newLine = () => ({name: '', quantity: '1', amount: '', people: ['you'] as string[]})
function initial(ledger: Ledger) {
  const entry = ledger.entries.find(e => e.id === original)
  return { id: crypto.randomUUID() as string, merchant: entry?.name || '', account: entry?.accountId || ledger.accounts[0].id,
    mode: 'equal', printedTotal: '', confirmedTotal: '', service: '0', tax: '0', discount: '0', stage: 'receipt',
    people: [{id:'you',name:'You'}], items: [{...newLine(), name:entry?.name || '', amount:entry?.amount.toString() || ''}] }
}
type Draft = ReturnType<typeof initial>
let draft: Draft
let selected = params.get('id') || ''
let current: Ledger
let host: HTMLElement
let uploading: AbortController | undefined
let photo: File | undefined
let scanning = false
const options = (active: string) => current.accounts.filter(a => !a.retired).map(a =>
  `<option value="${h(a.id)}" ${active === a.id ? 'selected' : ''}>${h(a.name)}</option>`).join('')

function receipt(): Receipt {
  const items = draft.items.map(item => {
    const quantity = Number(item.quantity)
    if (!item.name.trim() || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error('Check each item name and quantity.')
    return {...item, name:item.name.trim(), quantity, amount:parseAmount(item.amount)}
  })
  const service = parseAmount(draft.service), tax = parseAmount(draft.tax), discount = parseAmount(draft.discount)
  if (!draft.merchant.trim() || [service,tax,discount].some(x => x < 0n)) throw new Error('Check the merchant and receipt charges.')
  const total = parseAmount(items.reduce((sum,item)=>sum+item.amount,service+tax-discount).toString())
  return {merchant:draft.merchant.trim(), mode:draft.mode === 'item' ? 'item' : 'equal', total,
    service, tax, discount, people:draft.people, items}
}

function scanner() {
  const replace = draft.stage==='allocation' || draft.items.some(item=>item.name || item.amount) ||
    draft.merchant || draft.printedTotal || [draft.service,draft.tax,draft.discount].some(value=>value!=='0')
  return `<section class="panel split-stack"><h2>Scan a receipt</h2>
    <p>Send this photo to Cloudflare to read the receipt. Review every amount before saving.</p>
    <label>Take a photo<input type="file" accept="image/*" capture="environment" name="camera"></label>
    <label>Choose a photo<input type="file" accept="image/*" name="photo"></label>
    ${replace ? '<label class="check"><input type="checkbox" name="replace-receipt">Replace the current receipt if scanning succeeds</label>' : ''}
    <div class="split-actions">${button('Send photo to scan','scan')} ${button('Cancel scan','cancel-scan')}</div></section>`
}

function editor() {
  const expense = current.entries.find(entry=>entry.id===original)
  return `<section class="panel split-stack"><h2>Check receipt</h2>
    ${button(draft.printedTotal || draft.items.some(item=>item.amount) ? 'Scan again' : 'Scan a receipt','open-scan')}
    ${input('Merchant','merchant',draft.merchant)}
    ${draft.items.map((item,i) => `<fieldset><legend>Item ${i+1}</legend>${input('Item name','name-'+i,item.name)}
      <div class="field-grid">${input('Quantity','quantity-'+i,item.quantity,true)}${input('Line total (Rp)','amount-'+i,item.amount,true)}</div>
      ${button('Remove item','remove-line',String(i))}</fieldset>`).join('')}
    ${button('+ Item','line')}
    <div class="field-grid">${input('Service (Rp)','service',draft.service,true)}${input('Tax (Rp)','tax',draft.tax,true)}</div>
    ${input('Discount (Rp)','discount',draft.discount,true)}
    ${draft.printedTotal ? `<p>Printed total · ${formatMoney(parseAmount(draft.printedTotal))}</p>` : ''}
    <output id="difference" aria-live="polite"></output>
    ${expense ? `<p>Original charge · ${formatMoney(expense.amount)}</p>` : ''}
    <label>Paid with<select name="account" ${expense?'disabled':''}>${options(draft.account)}</select></label>
    ${button('Use corrected total','confirm-total')} ${button('Continue to split','next')}</section>`
}

function allocation() {
  const r = receipt()
  return `<section class="panel split-stack"><h2>Patungan</h2><p>${h(r.merchant)} · ${formatMoney(r.total)}</p>
    <label>Split method<select name="mode"><option value="equal">Split equally</option><option value="item" ${draft.mode === 'item' ? 'selected' : ''}>By what they had</option></select></label>
    <div id="shares" aria-live="polite"></div>
    <label>Friend’s name<input name="friend" maxlength="120"></label>${button('Add friend','friend')}
    ${draft.people.slice(1).map(p=>`<div>${h(p.name)} ${button('Remove','remove-person',p.id)}</div>`).join('')}
    ${draft.mode === 'item' ? draft.items.map((item,i)=>`<fieldset><legend>${h(item.name)}</legend>${draft.people.map(p=>`<label class="check"><input type="checkbox" name="assign-${i}" value="${h(p.id)}" ${item.people.includes(p.id)?'checked':''}>${h(p.name)}</label>`).join('')}</fieldset>`).join('') : ''}
    <div class="split-actions">${button('Back to receipt','back')}${button('Scan again','open-scan')}${button('Confirm split','save')}</div></section>`
}

function summary(split: Split, who = '') {
  const shares = allocate(split)
  const entry = current.entries.find(e=>e.id===split.entryId)!
  const account = current.accounts.find(a=>a.id===entry.accountId)!
  return [split.merchant,...split.people.filter(p=>!who || p.id===who).map(p=>p.name+' · '+formatMoney(shares.get(p.id)!)), 'Paid with '+account.name].join('\n')
}

function saved(split: Split) {
  const shares = allocate(split)
  return `<section class="panel split-stack"><h2>${h(split.merchant)}</h2><p>${formatMoney(split.total)}</p>
    <details><summary>Receipt items</summary>${split.items.map(i=>`<p>${h(i.name)} × ${i.quantity} · ${formatMoney(i.amount)}</p>`).join('')}</details>
    <label>Share with<select name="recipient"><option value="">Everyone</option>${split.people.filter(p=>p.id!=='you').map(p=>`<option value="${h(p.id)}">${h(p.name)}</option>`).join('')}</select></label>
    <pre id="share-text">${h(summary(split))}</pre><div>${button('Share text','share')} ${button('Share image','image')}</div>
    <h2>Friends &amp; patungan</h2><label>Receive into<select name="receive">${options('')}</select></label>
    ${split.people.filter(p=>p.id!=='you').map(p=>`<div>${h(p.name)} · ${formatMoney(shares.get(p.id)!)} ${split.settlements.some(s=>s.person===p.id)?'Paid':shares.get(p.id) ? button('Mark paid','settle',p.id):''}</div>`).join('')}
    <a class="button minor" href="/split/">New split</a></section>`
}

function projections() {
  const out = host.querySelector('#difference')
  if (out) {
    const approve = host.querySelector<HTMLButtonElement>('[data-cmd="confirm-total"]')!
    try {
      const total = receipt().total
      const difference = draft.printedTotal ? total-parseAmount(draft.printedTotal) : 0n
      const confirmed = draft.confirmedTotal===String(total)
      out.textContent = 'Calculated total · '+formatMoney(total) + (difference ?
        ' · Difference from printed total '+formatMoney(difference)+(confirmed?' · Corrected total confirmed':'') : '')
      approve.hidden = !difference || confirmed || total<=0n
    } catch {
      out.textContent = 'Enter each amount to calculate the receipt total.'
      approve.hidden = true
    }
  }
  const shares = host.querySelector('#shares')
  if (shares) {
    try {
      const amounts = allocate(receipt())
      shares.innerHTML = `<ul class="split-shares">${draft.people.map(person=>`<li><span>${h(person.name)}</span><strong>${formatMoney(amounts.get(person.id)!)}</strong></li>`).join('')}</ul>`
    }
    catch (error) { shares.textContent = String((error as Error).message) }
  }
}

function paint() {
  const split = current.splits.find(s=>s.id===selected)
  host.innerHTML = `<div class="split-layout"><div>${split?saved(split):scanning?scanner():draft.stage==='receipt'?editor():allocation()}<p role="status" id="split-message"></p></div>
    <aside class="panel"><h2>Saved splits</h2>${current.splits.length ? current.splits.slice().reverse().map(s=>`<p><a href="/split/?id=${encodeURIComponent(s.id)}">${h(s.merchant)} · ${formatMoney(s.total)}</a></p>`).join(''):'<p>No splits yet.</p>'}</aside></div>`
  projections()
}

async function shareImage(text: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  ctx.font = '24px sans-serif'
  const lines: string[] = []
  for (const source of text.split('\n')) {
    let line = ''
    for (const char of source) {
      if (ctx.measureText(line+char).width>620) { lines.push(line); line='' }
      line+=char
    }
    lines.push(line)
  }
  canvas.width=700; canvas.height=90+lines.length*36
  ctx.fillStyle='#151823'; ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#fff'; ctx.font='24px sans-serif'
  lines.forEach((line,i)=>ctx.fillText(line,40,54+i*36))
  const blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not create image.'))))
  const file = new File([blob],'patungan.png',{type:'image/png'})
  if (navigator.canShare?.({files:[file]})) await navigator.share({files:[file]})
  else {
    const a=document.createElement('a'); a.href=URL.createObjectURL(file); a.download=file.name; a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
}

function persist() { sessionStorage.setItem(key,JSON.stringify(draft)) }
const msg = (text:string) => { host.querySelector('#split-message')!.textContent=text }

async function action(cmd:string,index:string) {
  const split = current.splits.find(s=>s.id===selected)
  const get = (name:string) => host.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value
  if (cmd==='open-scan') {
    scanning=true
  } else if (cmd==='scan') {
    if (!photo) throw Error('Select a receipt photo first.')
    const replace=host.querySelector<HTMLInputElement>('[name="replace-receipt"]')
    if (replace && !replace.checked) throw Error('Confirm that the scan may replace the current receipt.')
    uploading?.abort()
    const controller = new AbortController()
    uploading = controller
    msg('Reading receipt…')
    try {
      const scan = await import('./scan-client.ts')
      const {total,...result} = await scan.readPhoto(photo,controller.signal)
      if (controller.signal.aborted) return
      const items = result.items.map(item=>({...item,people:draft.people.length>1?[]:['you']}))
      let printedTotal = ''
      try { if (total) printedTotal=String(parseAmount(total)) } catch { printedTotal='' }
      Object.assign(draft,result,{items,printedTotal,confirmedTotal:'',stage:'receipt'})
      scanning=false
      photo=undefined
    } catch (error) {
      if (controller.signal.aborted) return
      throw error
    } finally {
      if (uploading===controller) uploading=undefined
    }
  } else if (cmd==='cancel-scan') {
    uploading?.abort()
    photo=undefined
    scanning=false
  } else if (cmd==='line' || cmd==='remove-line') {
    draft.confirmedTotal=''
    if (cmd==='line') draft.items.push(newLine())
    else draft.items.splice(Number(index),1)
  } else if (cmd==='confirm-total' || cmd==='next') {
    const r=receipt()
    if (!r.items.length || r.total<=0n) throw Error('Enter a positive receipt total before continuing.')
    const expense = original && current.entries.find(entry=>entry.id===original)
    if (expense && (expense.amount!==r.total || expense.accountId!==draft.account))
      throw Error('Match the original charge and account before continuing.')
    const mismatch = draft.printedTotal && BigInt(draft.printedTotal)!==r.total
    if (cmd==='next' && mismatch && draft.confirmedTotal!==String(r.total)) throw Error('Confirm the corrected total before continuing.')
    draft.confirmedTotal=String(r.total)
    if (cmd==='next') draft.stage='allocation'
  } else if (cmd==='back') draft.stage='receipt'
  else if (cmd==='friend') {
    const name=get('friend').trim()
    if (!name) throw Error('Enter a friend’s name.')
    draft.people.push({id:crypto.randomUUID(),name})
  } else if (cmd==='remove-person') {
    draft.people=draft.people.filter(p=>p.id!==index)
    for (const line of draft.items) line.people=line.people.filter(id=>id!==index)
  } else if (cmd==='save' || cmd==='settle') {
    const account=cmd==='save'?draft.account:get('receive')
    current=await updateLedger(ledger=>{
      if (!ledger) throw Error('Set up your ledger first.')
      if (cmd==='save') {
        const reviewed = receipt()
        if (draft.confirmedTotal!==String(reviewed.total)) throw Error('Review and confirm the receipt total first.')
        postSplit(ledger,reviewed,draft.id,account,new Date().toISOString(),original)
      }
      else settle(ledger,selected,index,account,new Date().toISOString())
      return ledger
    })
    if (cmd==='save') {
      selected=draft.id; sessionStorage.removeItem(key)
      history.replaceState({},'', '/split/?id='+encodeURIComponent(selected))
    }
    paint(); return
  } else if (split && (cmd==='image'||cmd==='share')) {
    const text=summary(split,get('recipient'))
    if (cmd==='image') await shareImage(text)
    else if (navigator.share) await navigator.share({text})
    else if (navigator.clipboard) { await navigator.clipboard.writeText(text); msg('Copied share details.') }
    else msg('Select the share details above to copy.')
    return
  }
  uploading?.abort()
  persist()
  paint()
  if (['next','back','open-scan','cancel-scan','scan'].includes(cmd)) {
    const heading=host.querySelector<HTMLElement>('h2')!
    heading.tabIndex=-1
    heading.focus()
  }
  if (cmd==='line') host.querySelector<HTMLInputElement>(`[name="name-${draft.items.length-1}"]`)?.focus()
  if (cmd==='friend') host.querySelector<HTMLInputElement>('[name="friend"]')?.focus()
}

export function renderSplit(container:HTMLElement, ledger: Ledger) {
  current=ledger;host=container
  if (!draft) {
    draft=initial(ledger)
    try {
      const cached=sessionStorage.getItem(key)
      if (cached) {
        const previous = JSON.parse(cached)
        draft={...draft,...previous}
        if (previous.confirmedTotal===undefined) {
          draft.stage='receipt'
          if (previous.total) draft.printedTotal=String(parseAmount(previous.total))
          delete (draft as Draft & {total?: string}).total
        }
      }
    } catch { draft=initial(ledger); sessionStorage.removeItem(key) }
  }
  paint()
  host.onclick=event=>{
    const b=(event.target as Element).closest<HTMLButtonElement>('[data-cmd]')
    if (!b) return
    b.disabled=true
    action(b.dataset.cmd!,b.dataset.index!).catch(e=>{if(e.name!=='AbortError') msg(e.message)}).finally(()=>{b.disabled=false})
  }
  host.oninput=event=>{
    const el=event.target as HTMLInputElement
    if(el.name==='camera'||el.name==='photo') { uploading?.abort();photo=el.files?.[0];return }
    if(el.name==='recipient') {
      host.querySelector('#share-text')!.textContent=summary(current.splits.find(s=>s.id===selected)!,el.value);return
    }
    if(!el.name || ['friend','receive','replace-receipt'].includes(el.name)) return
    if (uploading) { uploading.abort(); uploading=undefined; msg('Continue editing your receipt.') }
    const [field,n]=el.name.split('-')
    if (['quantity','amount','service','tax','discount'].includes(field)) draft.confirmedTotal=''
    if (field==='assign') {
      const item=draft.items[Number(n)]
      item.people=el.checked?[...item.people,el.value]:item.people.filter(p=>p!==el.value)
    } else if (field==='name'||field==='quantity'||field==='amount') draft.items[Number(n)][field]=el.value
    else if (field==='mode'||field==='merchant'||field==='account'||field==='service'||field==='tax'||field==='discount') draft[field]=el.value
    persist()
    if(field==='mode') paint()
    else projections()
  }
}
