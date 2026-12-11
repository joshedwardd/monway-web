const maxBytes = 4 * 1024 * 1024
const model = '@cf/mistralai/mistral-small-3.1-24b-instruct'
const prompt = 'Transcribe an itemized receipt as JSON with merchant, date (YYYY-MM-DD), currency (ISO), total, service, tax, discount, items:[{name,quantity,amount}]. Amounts are printed strings. Use extended line totals. Omit quantities from amounts. Use negative lines for item discounts. Only include additional taxes and fees charged on top of subtotal. Omit VAT breakdown summaries, change and payment. Return empty string for an unreadable amount and zero for absent extras. Never invent prices.'
const printedAmount = {type:'string'}
const schema = {
  type:'object', required:['merchant','currency','total','service','tax','discount','items'],
  properties:{
    merchant:{type:'string'},date:{type:'string'},currency:{type:'string'},
    total:printedAmount,service:printedAmount,tax:printedAmount,discount:printedAmount,
    items:{type:'array',items:{type:'object',required:['name','quantity','amount'],
      properties:{name:{type:'string'},quantity:{type:'integer'},amount:printedAmount}}}
  }
}
const response = (payload, status = 200) => Response.json(payload, {status,headers:{'cache-control':'no-store'}})
const error = (message,status) => response({error:message},status)

function printed(value) {
  const text = String(value ?? '').trim().replace(/^Rp\s*/i,'')
  if (/^-?\d{1,15}$/.test(text)) return text
  if (/^-?\d{1,3}([.,]\d{3}){1,4}$/.test(text)) return text.replace(/[.,]/g,'')
  return ''
}

export function normalize(reply) {
  const envelope = reply?.result ?? reply
  const raw = envelope?.answer || envelope?.response
  if (!raw || (typeof raw !== 'object' && (typeof raw !== 'string' || raw.length>64000))) throw Error('Unreadable response')
  const data = typeof raw === 'string' ? JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,'')) : raw
  if (typeof data?.currency !== 'string' || data.currency.toUpperCase() !== 'IDR') throw Error('Currency must be IDR')
  if (!Array.isArray(data.items) || !data.items.length || data.items.length>200) throw Error('Invalid receipt lines')
  const name = value => typeof value === 'string' ? value.trim().slice(0,120) : ''
  const total = printed(data.total)
  const items = data.items.map(line=>({
    name:name(line.name), quantity:Number.isInteger(line.quantity)&&line.quantity>=1&&line.quantity<=9999?line.quantity:1, amount:printed(line.amount),
  }))
  let service = printed(data.service)
  let tax = printed(data.tax)
  let discount = printed(data.discount)
  const knownTotal = items.reduce((sum,line)=>sum + BigInt(line.amount || '0'), BigInt(service || '0') + BigInt(tax || '0') - BigInt(discount || '0'))
  if (total && items.every(line=>line.amount) && knownTotal === BigInt(total)) {
    service ||= '0'
    tax ||= '0'
    discount ||= '0'
  }
  return {merchant:name(data.merchant),currency:'IDR',date:/^\d{4}-\d{2}-\d{2}$/.test(data.date)?data.date:'',
    total, service, tax, discount, items}
}

function detect(bytes) {
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg'
  if ([137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b)) return 'image/png'
  if (String.fromCharCode(...bytes.slice(0,4))==='RIFF' && String.fromCharCode(...bytes.slice(8,12))==='WEBP') return 'image/webp'
}

export default {async fetch(req,env) {
  const url = new URL(req.url)
  if (url.pathname !== '/api/receipts/scan') return url.pathname.startsWith('/api/') ? error('Unknown route.',404) : env.ASSETS.fetch(req)
  if (req.method !== 'POST') return error('Use POST.',405)
  if (req.headers.get('origin') !== url.origin) return error('Open the scanner in Monway.',403)
  if (env.SCAN_ENABLED !== 'true') return error('Scanning is unavailable. Enter the receipt by hand.',503)
  if (Number(req.headers.get('content-length'))>maxBytes) return error('Image exceeds 4 MiB.',413)
  const type = req.headers.get('content-type')
  if (!['image/jpeg','image/png','image/webp'].includes(type)) return error('Choose a JPEG, PNG or WebP.',415)
  if (!(await env.SCAN_LIMIT.limit({key:req.headers.get('cf-connecting-ip') || 'local'})).success) return error('Scan limit reached. Try again later.',429)
  if (!req.body) return error('Choose a receipt photo.',400)
  const reader = req.body.getReader()
  const chunks = []
  let size=0
  while(true) {
    const {done,value}=await reader.read()
    if(done) break
    size+=value.length
    if(size>maxBytes) { await reader.cancel(); return error('Image exceeds 4 MiB.',413) }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset=0
  for (const chunk of chunks) {bytes.set(chunk,offset);offset+=chunk.length}
  if (detect(bytes)!==type) return error('Image format does not match the file.',415)
  let binary=''
  for(let i=0;i<size;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
  let result
  try {
    result=await env.AI.run(model,{messages:[{role:'user',content:[{type:'text',text:prompt},{type:'image_url',image_url:{url:'data:'+type+';base64,'+btoa(binary)}}]}],max_tokens:4096,guided_json:schema,stream:false})
  } catch (failure) {
    console.warn('Receipt inference failed', {name:failure?.name, code:failure?.code, status:failure?.status})
    return error('Receipt scanning is temporarily unavailable. Retry or enter the amounts by hand.',502)
  }
  try {
    return response(normalize(result))
  } catch (failure) {
    const envelope = result?.result ?? result
    console.warn('Invalid receipt response', {reason:failure instanceof SyntaxError ? 'invalid_json' : 'invalid_data',
      answerType:typeof envelope?.answer,responseType:typeof envelope?.response})
    return error('Could not read an IDR receipt. Retry or enter the amounts by hand.',502)
  }
}}
