/** Cliente HTTP tipado; nenhuma decisão de autorização ocorre no navegador. */
import type { RevenueInput } from '../../domain/revenues.ts'
import type { RevenueView, RevenueApiResult } from './types.ts'
export interface RevenueApiDeps {
  readonly getIdToken:()=>Promise<string|null>
  readonly fetch:typeof fetch
  readonly endpoint?:string
}
export function createRevenuesApi({getIdToken,fetch:fetcher,endpoint='/api/osc-revenues'}:RevenueApiDeps){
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
  return {
    create:(oscId:string,partnershipId:string,requestId:string,data:RevenueInput)=>
      call('POST',new URLSearchParams(),{oscId,partnershipId,requestId,data}),
    get:(oscId:string,partnershipId:string,revenueId:string):Promise<RevenueApiResult<{revenue:RevenueView}>>=>
      call('GET',new URLSearchParams({oscId,partnershipId,revenueId})) as Promise<RevenueApiResult<{revenue:RevenueView}>>,
    list:(oscId:string,partnershipId:string,options:{
      categoryId?:string;receivedFrom?:string;receivedTo?:string;pageSize?:number;cursor?:string
    }={}):Promise<RevenueApiResult<{items:RevenueView[],nextCursor:string|null}>>=>
      call('GET',new URLSearchParams(Object.entries({oscId,partnershipId,
        ...options}).filter(([,v])=>v!==undefined).map(([k,v])=>[k,String(v)]))) as Promise<RevenueApiResult<{items:RevenueView[],nextCursor:string|null}>>,
  }
}
