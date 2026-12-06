/** Contratos do cliente: servidor permanece fonte de verdade. */
import type { RevenueCategory, RevenueInput, RevenuePlanReference } from '../../domain/revenues.ts'
export interface RevenueView {
  id:string
  categoryId:RevenueCategory
  description:string|null
  amountCents:number
  netAmountCents:number
  allocatedReturnsCents:number
  receivedOn:string
  exceptionJustification:string|null
  planningLink:null
  bankAccountId:null
  receiptDocumentRef:null
  /** C01: versão do Plano usada e base da determinação; null em receitas anteriores ao C01 (schema 1). */
  planReference:RevenuePlanReference|null
}
/** `conference` (DEC-UI-CONF-006/B): situação da conferência quando `error==='plan-version-indeterminate'`. */
export type RevenueApiFailure={ok:false,error:string,reason?:string,fields?:Record<string,string>,conference?:string}
export type RevenueApiResult<T>=({ok:true}&T)|RevenueApiFailure

/**
 * DEV-REC-E3 — falhas TIPADAS das consultas (GET). Validação estrita (DEC-REC-TEC-003/B): resposta 200 fora do
 * contrato é `invalid-response`; HTML/texto/JSON inválido é `unavailable`; nada é corrigido nem omitido.
 */
export type RevenueReadError =
  | 'session-expired' | 'network' | 'unavailable' | 'invalid-response' | 'invalid-request' | 'invalid-cursor'
  | 'forbidden' | 'not-found' | 'invalid-state' | 'cursor-not-configured' | 'not-configured' | 'internal'
  | 'method-not-allowed' | 'unknown'
export interface RevenueReadFailure {
  readonly ok:false
  readonly error:RevenueReadError
  readonly status:number|null
  readonly reason?:string
}
export interface RevenueListOptions {
  readonly categoryId?:RevenueCategory
  readonly receivedFrom?:string
  readonly receivedTo?:string
  readonly pageSize?:number
  readonly cursor?:string
}
export type RevenueListResult = { readonly ok:true; readonly items:readonly RevenueView[]; readonly nextCursor:string|null } | RevenueReadFailure
export type RevenueGetResult = { readonly ok:true; readonly revenue:RevenueView } | RevenueReadFailure

export interface RevenuesApi {
  /** POST (Entrega 4): comportamento preservado sem alteração (REG-E3-08). */
  create(oscId:string,partnershipId:string,requestId:string,data:RevenueInput):Promise<RevenueApiResult<Record<string,unknown>>>
  get(oscId:string,partnershipId:string,revenueId:string):Promise<RevenueGetResult>
  list(oscId:string,partnershipId:string,options?:RevenueListOptions):Promise<RevenueListResult>
}
