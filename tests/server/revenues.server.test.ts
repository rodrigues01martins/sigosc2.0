/** DEV-R02-M01-P01 — integração real Admin SDK + emuladores (npm run test:server). */
import { before, beforeEach, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteApp, getApps } from 'firebase-admin/app'
import { getServerDeps, resetServerDepsForTests } from '../../api/_lib/serverDeps.ts'
import { handleRevenuesRequest } from '../../api/_lib/revenuesService.ts'
import type { ServerDeps } from '../../api/_lib/permissionsService.ts'
const project=process.env.GCLOUD_PROJECT ?? 'demo-sigosc-server'
process.env.GCLOUD_PROJECT=project
const host=process.env.FIRESTORE_EMULATOR_HOST
if(!host || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Emuladores ausentes: npm run test:server')
let deps:ServerDeps
const partnership='partnership1'
const secret='dev-r02-revenue-cursor-secret-for-emulator-tests-2026'
const today='2026-12-03'
const doc='oscs/oscA/partnerships/'+partnership
const request=(uid:string,method:'GET'|'POST',body:Record<string,unknown>|null=null,query='')=>
  handleRevenuesRequest({
    method,authorization:'Bearer token',query:new URLSearchParams(query),
    rawBody:body===null?'':JSON.stringify(body),
  },{...deps,verifyIdToken:async()=>({uid})},{today,cursorSecret:secret,nowSeconds:1780000000})
async function seed() {
  await fetch('http://'+host+'/emulator/v1/projects/'+project+'/databases/(default)/documents',{method:'DELETE'})
  const b=deps.db.batch()
  b.set(deps.db.doc('oscs/oscA'),{id:'oscA',registrationStatus:'active',commercialStatus:'active',administratorUid:'admin'})
  b.set(deps.db.doc('oscs/oscA/members/writer'),{uid:'writer',oscId:'oscA',status:'active',canManagePermissions:false,permissions:['financial.edit','financial.view']})
  b.set(deps.db.doc('oscs/oscA/members/viewer'),{uid:'viewer',oscId:'oscA',status:'active',canManagePermissions:false,permissions:['financial.view']})
  b.set(deps.db.doc('oscs/oscA/members/other'),{uid:'other',oscId:'oscA',status:'active',canManagePermissions:false,permissions:[]})
  b.set(deps.db.doc(doc),{oscId:'oscA',instrument:'termo-colaboracao',administrativeStatus:'em-execucao',
    formalizationDate:'2026-01-01',termStart:'2026-01-01',termEnd:'2027-12-31',workPlan:{approvalDeclared:true}})
  b.set(deps.db.doc(doc+'/workPlans/original'),{id:'original',oscId:'oscA',partnershipId:partnership,registrationStatus:'finalized',
    origin:{sequence:1},values:{executionStart:{state:'informed',value:'2026-02-01'},executionEnd:{state:'informed',value:'2026-12-01'}}})
  await b.commit()
}
const data={categoryId:'public-transfer',amountCents:100000,receivedOn:'2026-11-30'}
const post=(uid='writer',id='request-0001',d:Record<string,unknown>=data)=>request(uid,'POST',{oscId:'oscA',partnershipId:partnership,requestId:id,data:d})
const get=(uid='writer',more='')=>request(uid,'GET',null,'oscId=oscA&partnershipId='+partnership+more)
before(()=>{ const result=getServerDeps(); assert.ok(result);deps=result })
beforeEach(seed)
after(async()=>{resetServerDepsForTests();for(const app of getApps().filter(x=>x.name==='sigosc-server')) await deleteApp(app)})
test('cria receita, materializa valores e não duplica no reenvio',async()=>{
  const first=await post()
  assert.equal(first.status,201,JSON.stringify(first))
  const second=await post()
  assert.equal(second.status,200,JSON.stringify(second))
  assert.deepEqual(second.body.revenue,first.body.revenue)
  const stored=await deps.db.collection(doc+'/revenues').get()
  assert.equal(stored.size,1)
  assert.equal(stored.docs[0]?.get('netAmountCents'),100000)
  assert.equal(stored.docs[0]?.get('allocatedReturnsCents'),0)
  assert.equal((await deps.db.collection('oscs/oscA/revenueEvents').get()).size,1)
  assert.equal((await post('writer','request-0001',{...data,amountCents:200000})).status,409)
})
test('somente financial.edit cria; visualizador consulta',async()=>{
  assert.equal((await post('viewer')).status,403)
  assert.equal((await post('other')).status,403)
  const created=await post()
  assert.equal(created.status,201)
  const id=(created.body.revenue as {id:string}).id
  assert.equal((await get('viewer','&revenueId='+id)).status,200)
  assert.equal((await get('other','&revenueId='+id)).status,403)
  assert.equal((await get('writer','&revenueId='+id)).status,200)
})
test('data fora do período exige justificativa; data futura é recusada',async()=>{
  assert.equal((await post('writer','request-0002',{...data,receivedOn:'2025-12-30'})).status,422)
  assert.equal((await post('writer','request-0003',{...data,receivedOn:'2025-12-30',exceptionJustification:'Receita histórica identificada no extrato'})).status,201)
  assert.equal((await post('writer','request-0004',{...data,receivedOn:'2027-01-01'})).status,422)
})
test('concorrência idempotente cria uma única receita',async()=>{
  const results=await Promise.all(Array.from({length:4},()=>post()))
  assert.equal(results.filter(r=>r.status===201).length,1,JSON.stringify(results))
  assert.equal(results.filter(r=>r.status===200).length,3,JSON.stringify(results))
  assert.equal((await deps.db.collection(doc+'/revenues').get()).size,1)
})
test('listagem paginada e cursor adulterado',async()=>{
  assert.equal((await post('writer','request-0005')).status,201)
  assert.equal((await post('writer','request-0006',{...data,receivedOn:'2026-11-29'})).status,201)
  const first=await get('viewer','&pageSize=1')
  assert.equal(first.status,200,JSON.stringify(first))
  const cursor=first.body.nextCursor as string
  assert.ok(cursor)
  const second=await get('viewer','&pageSize=1&cursor='+encodeURIComponent(cursor))
  assert.equal(second.status,200,JSON.stringify(second))
  assert.equal((second.body.items as unknown[]).length,1)
  assert.equal((await get('viewer','&pageSize=1&cursor='+encodeURIComponent(cursor+'x'))).status,400)
})
