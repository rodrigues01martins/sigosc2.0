/** DEV-R02-M01-P01 — execução financeira: criação + consulta; servidor, fail-closed. */
import { FieldPath, FieldValue, type DocumentSnapshot, type Query, type Transaction } from 'firebase-admin/firestore'
import { evaluate, type AuthorizationContext } from '../../src/domain/authorization.ts'
import { isValidDate } from '../../src/domain/partnerships.ts'
import { applicableVersionOn, parseStoredActivation, type VersionTimelineEntry } from '../../src/domain/workPlanVersions.ts'
import { decideRevenueConsultation } from '../../src/domain/revenuePrerequisites.ts'
import { REVENUE_SCHEMA_VERSION, REVENUE_CATEGORIES, validateRevenueInput, type RevenueInput } from '../../src/domain/revenues.ts'
import { membershipFacts, organizationFacts, type ApiRequest, type ApiResponse, type ServerDeps } from './permissionsService.ts'
import { readRevenueCreationPrerequisites } from './revenuePrerequisites.ts'
import { authErrorCode, partnershipFacts } from './workPlansService.ts'
import { serverToday } from './partnershipsService.ts'
import { MAX_BODY_BYTES } from './limits.ts'
import { revenuePayloadDigest, revenueRequestKey, cursorFilterKey, decodeRevenueCursor, encodeRevenueCursor, CURSOR_TTL_SECONDS } from './revenueIdempotency.ts'

type Outcome = { readonly status: number; readonly body: Record<string, unknown> }
const json = (status: number, body: Record<string, unknown>): Outcome => ({ status, body })
const ID = /^[A-Za-z0-9_-]{1,128}$/
const REQUEST = /^[A-Za-z0-9_-]{8,64}$/
const keys = (o: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(k => Object.prototype.hasOwnProperty.call(o,k)) &&
  Object.keys(o).every(k => required.includes(k) || optional.includes(k))
const object = (v: unknown): v is Record<string,unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const error = (status: number, code: string): never => { throw json(status, { error: code }) }
export interface RevenueServerOptions {
  readonly today?: string
  readonly cursorSecret?: string
  readonly nowSeconds?: number
}
function planEntry(snap: DocumentSnapshot): VersionTimelineEntry | null {
  const sequence = snap.get('origin.sequence')
  const registration = snap.get('registrationStatus')
  if (!Number.isSafeInteger(sequence) || sequence < 1 ||
      (snap.id === 'original' ? sequence !== 1 : snap.id !== 'v' + sequence) ||
      (registration !== 'finalized' && registration !== 'in-registration')) return null
  const effective = snap.get('formalAct.effectiveDate')
  if (sequence > 1 && effective !== null && effective !== undefined && !isValidDate(effective)) return null
  return {
    id: snap.id, sequence, registrationStatus: registration,
    activationStatus: parseStoredActivation(snap.get('activation.status')),
    effectiveDate: sequence === 1 ? null : (effective ?? null),
    activatedAt: null,
  }
}
function executionPeriod(snap: DocumentSnapshot): { start: string; end: string } | null {
  const start = snap.get('values.executionStart')
  const end = snap.get('values.executionEnd')
  if (!object(start) || !object(end) || start.state !== 'informed' || end.state !== 'informed' ||
      !isValidDate(start.value) || !isValidDate(end.value) || end.value < start.value) return null
  return { start: start.value, end: end.value }
}
function responseRecord(snap: DocumentSnapshot, oscId: string, partnershipId: string): Record<string, unknown> | null {
  if (!snap.exists) return null
  const d = snap.data()
  if (!d || d.schemaVersion !== REVENUE_SCHEMA_VERSION || d.oscId !== oscId ||
      d.partnershipId !== partnershipId || !REVENUE_CATEGORIES.includes(d.categoryId) ||
      !Number.isSafeInteger(d.amountCents) || d.amountCents <= 0 ||
      !Number.isSafeInteger(d.netAmountCents) || d.netAmountCents < 0 ||
      !Number.isSafeInteger(d.allocatedReturnsCents) || d.allocatedReturnsCents < 0 ||
      d.allocatedReturnsCents > d.netAmountCents ||
      !isValidDate(d.receivedOn) || typeof d.createdBy !== 'string' || !d.createdAt) return null
  return {
    id: snap.id, categoryId: d.categoryId, description: d.description ?? null,
    amountCents: d.amountCents, netAmountCents: d.netAmountCents,
    allocatedReturnsCents: d.allocatedReturnsCents, receivedOn: d.receivedOn,
    exceptionJustification: d.exceptionJustification ?? null,
    planningLink: d.planningLink ?? null, bankAccountId: d.bankAccountId ?? null,
    receiptDocumentRef: d.receiptDocumentRef ?? null,
  }
}
function parseCreate(raw: string): { oscId: string; partnershipId: string; requestId: string; data: unknown } | null {
  if (!raw || Buffer.byteLength(raw) > MAX_BODY_BYTES) return null
  try {
    const v: unknown = JSON.parse(raw)
    if (!object(v) || !keys(v, ['oscId','partnershipId','requestId','data']) ||
      typeof v.oscId !== 'string' || !ID.test(v.oscId) ||
      typeof v.partnershipId !== 'string' || !ID.test(v.partnershipId) ||
      typeof v.requestId !== 'string' || !REQUEST.test(v.requestId) || !object(v.data)) return null
    return { oscId: v.oscId, partnershipId: v.partnershipId, requestId: v.requestId, data: v.data }
  } catch { return null }
}
function parseGet(query: URLSearchParams):
 | { kind: 'one'; oscId: string; partnershipId: string; revenueId: string }
 | { kind: 'list'; oscId: string; partnershipId: string; category: string | null; from: string | null; to: string | null; pageSize: number; cursor: string | null }
 | null {
  const pairs = Array.from(query.keys())
  if (pairs.some(k => query.getAll(k).length !== 1)) return null
  const oscId = query.get('oscId'), partnershipId = query.get('partnershipId'), revenueId = query.get('revenueId')
  if (!oscId || !partnershipId || !ID.test(oscId) || !ID.test(partnershipId)) return null
  if (revenueId !== null) {
    if (!ID.test(revenueId) || pairs.some(k => !['oscId','partnershipId','revenueId'].includes(k))) return null
    return { kind:'one', oscId, partnershipId, revenueId }
  }
  if (pairs.some(k => !['oscId','partnershipId','categoryId','receivedFrom','receivedTo','pageSize','cursor'].includes(k))) return null
  const category = query.get('categoryId'), from = query.get('receivedFrom'), to = query.get('receivedTo')
  if (category !== null && !REVENUE_CATEGORIES.some(x => x === category)) return null
  if ((from !== null && !isValidDate(from)) || (to !== null && !isValidDate(to)) ||
      (from !== null && to !== null && from > to)) return null
  const rawPage = query.get('pageSize')
  const pageSize = rawPage === null ? 25 : Number(rawPage)
  if (rawPage !== null && !/^[1-9]\d{0,2}$/.test(rawPage)) return null
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) return null
  const cursor = query.get('cursor')
  if (cursor !== null && (cursor.length < 1 || cursor.length > 2400)) return null
  return { kind:'list', oscId, partnershipId, category, from, to, pageSize, cursor }
}
async function authorizedContext(deps: ServerDeps, uid: string, oscId: string): Promise<AuthorizationContext> {
  const [o, m] = await deps.db.getAll(
    deps.db.doc('oscs/' + oscId), deps.db.doc('oscs/' + oscId + '/members/' + uid))
  return { uid, oscId, organization: organizationFacts(o, oscId), membership: membershipFacts(m, oscId, uid) }
}
async function create(deps: ServerDeps, uid: string, request: NonNullable<ReturnType<typeof parseCreate>>, today: string): Promise<Outcome> {
  const { oscId, partnershipId, requestId } = request
  const root = deps.db.collection('oscs/' + oscId + '/partnerships/' + partnershipId)
  const key = revenueRequestKey(uid,requestId)
  const markerRef = root.doc().parent.doc(partnershipId) // unused: markers below partnership, not under revenues
  void markerRef
  const requestRef = deps.db.doc('oscs/' + oscId + '/partnerships/' + partnershipId + '/revenueRequests/' + key)
  const revenues = root.doc(partnershipId).collection('revenues') // corrected to direct partnership reference below
  void revenues
  const partnershipRef = deps.db.doc('oscs/' + oscId + '/partnerships/' + partnershipId)
  const revenueCollection = partnershipRef.collection('revenues')
  const versionsRef = partnershipRef.collection('workPlans')
  try {
    return await deps.db.runTransaction(async (tx: Transaction) => {
      const permission = await readRevenueCreationPrerequisites(tx,deps.db,uid,oscId,partnershipId)
      if (!permission.allowed) return json(403, { error:'forbidden', reason:permission.reason })
      const [marker,versions] = await Promise.all([tx.get(requestRef),tx.get(versionsRef)])
      const entries = versions.docs.map(planEntry)
      if (entries.some(x => x === null)) return json(409,{error:'invalid-plan-state'})
      const applicable = applicableVersionOn(entries as VersionTimelineEntry[], String(request.data && object(request.data) ? request.data.receivedOn : ''))
      if (applicable.status !== 'determined') return json(409,{error:'plan-version-indeterminate',reason:applicable.reason})
      const applicableSnap = versions.docs.find(x=>x.id===applicable.workPlanId)
      const period = applicableSnap && executionPeriod(applicableSnap)
      if (!period) return json(409,{error:'invalid-plan-period'})
      const validation = validateRevenueInput(request.data,today,period)
      if (!validation.ok) return json(422,{error:'invalid-revenue',fields:validation.fields})
      const data = validation.data
      const digest = revenuePayloadDigest(data)
      if (marker.exists) {
        if (marker.get('operation') !== 'revenue.create' || marker.get('actorUid') !== uid ||
            marker.get('requestId') !== requestId || marker.get('payloadDigest') !== digest ||
            typeof marker.get('revenueId') !== 'string') return json(409,{error:'idempotency-conflict'})
        const saved = await tx.get(revenueCollection.doc(marker.get('revenueId')))
        if (!responseRecord(saved,oscId,partnershipId)) return json(409,{error:'invalid-state'})
        return json(200,{ok:true,created:false,revenue:{id:saved.id}})
      }
      const revenueRef = revenueCollection.doc()
      const now=FieldValue.serverTimestamp()
      tx.create(revenueRef,{
        schemaVersion:REVENUE_SCHEMA_VERSION,id:revenueRef.id,oscId,partnershipId,...data,
        netAmountCents:data.amountCents,allocatedReturnsCents:0,createdAt:now,createdBy:uid,
      })
      tx.create(requestRef,{schemaVersion:1,operation:'revenue.create',actorUid:uid,requestId,
        payloadDigest:digest,revenueId:revenueRef.id,result:'created',createdAt:now})
      tx.create(deps.db.collection('oscs/' + oscId + '/revenueEvents').doc(),{
        action:'revenue-created',oscId,partnershipId,revenueId:revenueRef.id,
        actorUid:uid,actorAuthority:permission.authority,requestId,referenceWorkPlanId:applicable.workPlanId,at:now,
      })
      return json(201,{ok:true,created:true,revenue:{id:revenueRef.id}})
    })
  } catch(e) {
    if (object(e) && typeof e.code === 'string' && e.code === 'aborted') return json(409,{error:'conflict'})
    throw e
  }
}
async function consult(deps:ServerDeps, uid:string, request:NonNullable<ReturnType<typeof parseGet>>, secret:string, nowSeconds:number):Promise<Outcome> {
  const context = await authorizedContext(deps,uid,request.oscId)
  const permission = decideRevenueConsultation(context)
  if (!permission.allowed) return json(403,{error:'forbidden',reason:permission.reason})
  const col = deps.db.collection('oscs/' + request.oscId + '/partnerships/' + request.partnershipId + '/revenues')
  if (request.kind === 'one') {
    const snap = await col.doc(request.revenueId).get()
    if (!snap.exists) return json(404,{error:'not-found'})
    const rec = responseRecord(snap,request.oscId,request.partnershipId)
    return rec ? json(200,{ok:true,revenue:rec}) : json(409,{error:'invalid-state'})
  }
  if (Buffer.byteLength(secret,'utf8')<32) return json(503,{error:'cursor-not-configured'})
  const filterKey=cursorFilterKey(request.category,request.from,request.to)
  const cursor=request.cursor?decodeRevenueCursor(request.cursor,secret,nowSeconds):null
  if (request.cursor && (!cursor || cursor.oscId!==request.oscId ||
    cursor.partnershipId!==request.partnershipId || cursor.filterKey!==filterKey || !ID.test(cursor.revenueId))) return json(400,{error:'invalid-cursor'})
  let q:Query = col
  if (request.category !== null) q=q.where('categoryId','==',request.category)
  if (request.from !== null) q=q.where('receivedOn','>=',request.from)
  if (request.to !== null) q=q.where('receivedOn','<=',request.to)
  q=q.orderBy('receivedOn','desc').orderBy(FieldPath.documentId(),'desc')
  if (cursor) q=q.startAfter(cursor.receivedOn,cursor.revenueId)
  const snap=await q.limit(request.pageSize+1).get()
  const window=snap.docs.slice(0,request.pageSize)
  const items:Record<string,unknown>[]=[]
  for(const doc of window){
    const record=responseRecord(doc,request.oscId,request.partnershipId)
    if(!record) return json(409,{error:'invalid-state'})
    items.push(record)
  }
  const more=snap.size>request.pageSize
  const last=window[window.length-1]
  const nextCursor=more && last ? encodeRevenueCursor({
    v:1,oscId:request.oscId,partnershipId:request.partnershipId,filterKey,
    receivedOn:last.get('receivedOn'),revenueId:last.id,expiresAt:nowSeconds+CURSOR_TTL_SECONDS,
  },secret):null
  return json(200,{ok:true,items,nextCursor})
}
export async function handleRevenuesRequest(request:ApiRequest,deps:ServerDeps|null,options:RevenueServerOptions={}):Promise<ApiResponse>{
  if (!deps) return json(503,{error:'not-configured'})
  if(request.method!=='GET' && request.method!=='POST') return json(405,{error:'method-not-allowed'})
  const token=/^Bearer ([A-Za-z0-9._-]+)$/.exec(request.authorization??'')?.[1]
  if(!token) return json(401,{error:'invalid-token'})
  let uid:string
  try { uid=(await deps.verifyIdToken(token)).uid } catch(e){ return json(401,{error:authErrorCode(e)}) }
  try {
    if(request.method==='POST'){
      const parsed=parseCreate(request.rawBody)
      return parsed?await create(deps,uid,parsed,options.today??serverToday()):json(400,{error:'invalid-request'})
    }
    const parsed=parseGet(request.query)
    return parsed?await consult(deps,uid,parsed,options.cursorSecret??process.env.SIGOSC_REVENUE_CURSOR_SECRET??'',options.nowSeconds??Math.floor(Date.now()/1000)):json(400,{error:'invalid-request'})
  }catch(e){
    const code=object(e)&&typeof e.code==='string'?e.code:'unknown'
    console.error('[osc-revenues] erro de servidor ('+code+')')
    return json(500,{error:'internal'})
  }
}
