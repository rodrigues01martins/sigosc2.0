/** Contratos do cliente: servidor permanece fonte de verdade. */
import type { RevenueCategory, RevenuePlanReference } from '../../domain/revenues.ts'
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
