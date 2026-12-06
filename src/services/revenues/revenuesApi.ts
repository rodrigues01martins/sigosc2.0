/** Cliente HTTP tipado; nenhuma decisão de autorização ocorre no navegador. */
import { isValidDate } from '../../domain/partnerships.ts'
import { REVENUE_CATEGORIES, REVENUE_PLAN_BASES, type RevenueInput, type RevenuePlanReference } from '../../domain/revenues.ts'
import type {
  RevenueApiResult, RevenueGetResult, RevenueListOptions, RevenueListResult, RevenueReadError, RevenueReadFailure, RevenuesApi, RevenueView,
} from './types.ts'
export interface RevenueApiDeps {
  readonly getIdToken:()=>Promise<string|null>
  readonly fetch:typeof fetch
  readonly endpoint?:string
}

const ID = /^[A-Za-z0-9_-]{1,128}$/
const REVENUE_FIELDS = ['id','categoryId','description','amountCents','netAmountCents','allocatedReturnsCents','receivedOn',
  'exceptionJustification','planningLink','bankAccountId','receiptDocumentRef','planReference'] as const
const KNOWN: readonly RevenueReadError[] = ['invalid-request','invalid-cursor','forbidden','not-found','invalid-state',
  'cursor-not-configured','not-configured','internal','method-not-allowed']
const object = (v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null && !Array.isArray(v)
const exactKeys = (o:Record<string,unknown>,keys:readonly string[]) => Object.keys(o).length===keys.length && keys.every(k=>Object.prototype.hasOwnProperty.call(o,k))
const cents = (v:unknown):v is number => typeof v==='number' && Number.isSafeInteger(v)
const textOrNull = (v:unknown):v is string|null => v===null || typeof v==='string'

/** Referência ao Plano (schema 2): mesma coerência do leitor do servidor (`conference` ⇔ conferências informadas). */
export function parsePlanReference(raw:unknown):RevenuePlanReference|null|'invalid'{
  if (raw===null) return null
  if (!object(raw) || !exactKeys(raw,['workPlanId','basis','conferenceIds'])) return 'invalid'
  const { workPlanId, basis, conferenceIds } = raw
  if (typeof workPlanId!=='string' || !ID.test(workPlanId) || !REVENUE_PLAN_BASES.some(b=>b===basis) ||
      !Array.isArray(conferenceIds) || conferenceIds.some(c=>typeof c!=='string' || !ID.test(c)) ||
      new Set(conferenceIds).size!==conferenceIds.length) return 'invalid'
  if ((basis==='conference')!==(conferenceIds.length>0)) return 'invalid'
  return { workPlanId, basis:basis as RevenuePlanReference['basis'], conferenceIds:[...conferenceIds as string[]] }
}

/** Estrutura COMPLETA de `RevenueView`; registro inválido invalida a resposta (não é omitido nem corrigido). */
export function parseRevenueView(raw:unknown):RevenueView|null{
  if (!object(raw) || !exactKeys(raw,REVENUE_FIELDS)) return null
  const r = raw
  if (typeof r.id!=='string' || !ID.test(r.id) || !REVENUE_CATEGORIES.some(c=>c===r.categoryId) ||
      !textOrNull(r.description) || !textOrNull(r.exceptionJustification) || !isValidDate(r.receivedOn) ||
      !cents(r.amountCents) || r.amountCents<=0 || !cents(r.netAmountCents) || r.netAmountCents<0 ||
      !cents(r.allocatedReturnsCents) || r.allocatedReturnsCents<0 || r.allocatedReturnsCents>r.netAmountCents ||
      r.planningLink!==null || r.bankAccountId!==null || r.receiptDocumentRef!==null) return null
  const planReference = parsePlanReference(r.planReference)
  if (planReference==='invalid') return null
  return {
    id:r.id, categoryId:r.categoryId as RevenueView['categoryId'], description:r.description, amountCents:r.amountCents,
    netAmountCents:r.netAmountCents, allocatedReturnsCents:r.allocatedReturnsCents, receivedOn:r.receivedOn as string,
    exceptionJustification:r.exceptionJustification, planningLink:null, bankAccountId:null, receiptDocumentRef:null, planReference,
  }
}

export function createRevenuesApi({getIdToken,fetch:fetcher,endpoint='/api/osc-revenues'}:RevenueApiDeps):RevenuesApi{
  /** POST (Entrega 4) — PRESERVADO sem alteração semântica (REG-E3-08); a validação do sucesso do cadastro é da E4. */
  async function call(method:'GET'|'POST',query:URLSearchParams,body?:unknown):Promise<RevenueApiResult<Record<string,unknown>>>{
    const token=await getIdToken().catch(()=>null)
    if(!token) return {ok:false,error:'session-expired'}
    let response:Response
    try{
      response=await fetcher(endpoint+(method==='GET'?'?'+query.toString():''),
        {method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},
          body:method==='POST'?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'})
    }catch{return {ok:false,error:'network'}}
    let payload:Record<string,unknown>
    try{payload=await response.json() as Record<string,unknown>}catch{return {ok:false,error:'unavailable'}}
    if(!response.ok) return {ok:false,error:String(payload.error??'unknown'),
      reason:typeof payload.reason==='string'?payload.reason:undefined,
      conference:typeof payload.conference==='string'?payload.conference:undefined,
      fields:payload.fields&&typeof payload.fields==='object'?payload.fields as Record<string,string>:undefined}
    return {ok:true,...payload}
  }

  /** GET (DEV-REC-E3): status, Content-Type JSON, corpo JSON válido e objeto; o sucesso exige 200 e `ok:true`. */
  async function read(query:URLSearchParams):Promise<{ok:true;body:Record<string,unknown>}|RevenueReadFailure>{
    let token:string|null
    try{token=await getIdToken()}catch{token=null}
    if(!token) return {ok:false,error:'session-expired',status:null}
    let response:Response
    try{
      response=await fetcher(endpoint+'?'+query.toString(),{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},
        credentials:'same-origin',cache:'no-store'})
    }catch{return {ok:false,error:'network',status:null}}
    if(!(response.headers.get('content-type')??'').includes('application/json')) return {ok:false,error:'unavailable',status:response.status}
    let body:unknown
    try{body=await response.json()}catch{return {ok:false,error:'unavailable',status:response.status}}
    if(!object(body)) return {ok:false,error:'invalid-response',status:response.status}
    if(!response.ok){
      const error:RevenueReadError=response.status===401?'session-expired':KNOWN.find(e=>e===body.error)??(response.status>=500?'unavailable':'unknown')
      return {ok:false,error,status:response.status,...(typeof body.reason==='string'?{reason:body.reason}:{})}
    }
    if(response.status!==200 || body.ok!==true) return {ok:false,error:'invalid-response',status:response.status}
    return {ok:true,body}
  }
  const bad=():RevenueReadFailure=>({ok:false,error:'invalid-response',status:200})
  const invalidRequest=():RevenueReadFailure=>({ok:false,error:'invalid-request',status:null})

  return {
    create:(oscId:string,partnershipId:string,requestId:string,data:RevenueInput)=>
      call('POST',new URLSearchParams(),{oscId,partnershipId,requestId,data}),
    async get(oscId,partnershipId,revenueId):Promise<RevenueGetResult>{
      if(!ID.test(oscId)||!ID.test(partnershipId)||!ID.test(revenueId)) return invalidRequest()
      const r=await read(new URLSearchParams({oscId,partnershipId,revenueId}))
      if(!r.ok) return r
      if(!exactKeys(r.body,['ok','revenue'])) return bad()
      const revenue=parseRevenueView(r.body.revenue)
      // O registro devolvido deve ser o solicitado.
      if(!revenue || revenue.id!==revenueId) return bad()
      return {ok:true,revenue}
    },
    async list(oscId,partnershipId,options:RevenueListOptions={}):Promise<RevenueListResult>{
      if(!ID.test(oscId)||!ID.test(partnershipId)) return invalidRequest()
      const query=new URLSearchParams({oscId,partnershipId})
      for(const k of ['categoryId','receivedFrom','receivedTo','pageSize','cursor'] as const){
        const v=options[k]
        if(v!==undefined) query.set(k,String(v))
      }
      const r=await read(query)
      if(!r.ok) return r
      const {items,nextCursor}=r.body
      if(!exactKeys(r.body,['ok','items','nextCursor']) || !Array.isArray(items) ||
         (nextCursor!==null && (typeof nextCursor!=='string' || nextCursor.length<1 || nextCursor.length>2400))) return bad()
      const parsed=items.map(parseRevenueView)
      if(parsed.some(x=>x===null)) return bad()
      const views=parsed as RevenueView[]
      if(new Set(views.map(v=>v.id)).size!==views.length) return bad()
      // Ordem do servidor (receivedOn desc, id desc): conferida, NUNCA reordenada no cliente.
      for(let i=1;i<views.length;i++){
        const a=views[i-1] as RevenueView, b=views[i] as RevenueView
        if(a.receivedOn<b.receivedOn || (a.receivedOn===b.receivedOn && a.id<b.id)) return bad()
      }
      if(options.pageSize!==undefined && views.length>options.pageSize) return bad()
      return {ok:true,items:views,nextCursor:nextCursor as string|null}
    },
  }
}
