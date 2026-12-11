import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker/index.mjs'

const origin='https://monway.example'
function scan(bytes, overrides={}, status=true) {
  let calls=0
  const receipt={merchant:'Warung',currency:'IDR',total:'1.250',service:'0',tax:'0',discount:'0',items:[{name:'Tea',quantity:2,amount:''},{name:'Discount',quantity:1,amount:'-100'}]}
  const env={SCAN_ENABLED:'true',SCAN_LIMIT:{limit:async()=>({success:status})},AI:{run:async()=>{
    calls++
    return {result:{answer:'```json\n'+JSON.stringify({...receipt,...overrides})+'\n```'}}
  }}}
  const req=new Request(origin+'/api/receipts/scan',{method:'POST',headers:{origin,'content-type':'image/jpeg'},body:bytes})
  return worker.fetch(req,env).then(async res=>({status:res.status,data:await res.json(),cache:res.headers.get('cache-control'),calls}))
}
test('bounded scan returns an editable IDR draft without caching',async()=>{
  const image=new Uint8Array([255,216,255,217])
  const result=await scan(image)
  assert.equal(result.calls,1)
  assert.equal(result.status,200)
  assert.equal(result.cache,'no-store')
  assert.equal(result.data.total,'1250')
  assert.equal(result.data.tax,'0')
  assert.equal(result.data.items[0].amount,'')
  assert.equal(result.data.items[1].amount,'-100')
  assert.equal((await scan(image,{currency:'USD'})).status,502)
  for(const [body,allowed,status] of [[image,false,429],[new Uint8Array(5),true,415],[new Uint8Array(4194305),true,413]]){
    const r=await scan(body,{},allowed)
    assert.equal(r.status,status);assert.equal(r.calls,0)
  }
})

test('upstream failure keeps model output private and manual recovery available',async()=>{
  const req=new Request(origin+'/api/receipts/scan',{method:'POST',headers:{origin,'content-type':'image/jpeg'},body:new Uint8Array([255,216,255,217])})
  const res=await worker.fetch(req,{SCAN_ENABLED:'true',SCAN_LIMIT:{limit:async()=>({success:true})},AI:{run:async()=>{throw Error('private upstream detail')}}})
  assert.equal(res.status,502)
  assert.match((await res.json()).error,/enter the amounts by hand/)
})

test('guided JSON may arrive as a structured response object', async ()=>{
  const { normalize } = await import('../worker/index.mjs')
  assert.equal(normalize({response:{merchant:'Warung',currency:'IDR',total:'38.000',items:[{name:'Nasi',quantity:1,amount:'38.000'}]}}).total,'38000')
})

test('only infer absent charges when all line amounts reconcile',async ()=>{
  const { normalize } = await import('../worker/index.mjs')
  const receipt={currency:'IDR',items:[{name:'Lunch',amount:'30000'}],service:'3000'}
  assert.equal(normalize({response:{...receipt,total:'33000'}}).tax,'0')
  assert.equal(normalize({response:{...receipt,total:'35000'}}).tax,'')
})
