export async function readPhoto(file: File, signal: AbortSignal) {
  let image: ImageBitmap
  try { image=await createImageBitmap(file) } catch { throw Error('This photo could not be opened. Try JPEG, use the camera or enter items by hand.') }
  let blob: Blob
  try {
    const scale=Math.min(1,1600/Math.max(image.width,image.height))
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(image.width*scale))
    canvas.height=Math.max(1,Math.round(image.height*scale))
    canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
    blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not prepare photo.')),'image/jpeg',0.86))
  } finally { image.close() }
  const response=await fetch('/api/receipts/scan',{method:'POST',body:blob,signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])})
  if(!response.headers.get('content-type')?.includes('application/json')) throw Error('Scanning is unavailable. Enter items by hand.')
  const data=await response.json()
  if(!response.ok) throw Error(data.error || 'Could not scan receipt.')
  if(data.currency!=='IDR'||!Array.isArray(data.items)||!data.items.length||data.items.length>200) throw Error('Check the currency and enter IDR amounts by hand.')
  const text=(value:unknown)=>typeof value==='string'?value.slice(0,120):''
  const rows: {name?: unknown; amount?: unknown; quantity?: unknown}[] = data.items
  return {merchant:text(data.merchant),total:text(data.total),tax:text(data.tax),service:text(data.service),discount:text(data.discount),
    items:rows.map(row=>({name:text(row?.name),amount:text(row?.amount),quantity:String(row?.quantity ?? ''),people:['you']}))}
}
