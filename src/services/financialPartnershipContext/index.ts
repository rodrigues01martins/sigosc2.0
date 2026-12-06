/** Ponto único do cliente do Serviço Contextual Financeiro (DEV-REC-E1). */
import { getFirebaseServices } from '../firebase/index.ts'
import { createFinancialPartnershipContextApi } from './financialPartnershipContextApi.ts'
import type { FinancialPartnershipContextApi } from './types.ts'

let api: FinancialPartnershipContextApi | null = null

export function getFinancialPartnershipContextApi(): FinancialPartnershipContextApi {
  api ??= createFinancialPartnershipContextApi({
    fetch: (...args) => globalThis.fetch(...args),
    getIdToken: async () => (await getFirebaseServices().auth?.currentUser?.getIdToken()) ?? null,
  })
  return api
}

export type * from './types.ts'
