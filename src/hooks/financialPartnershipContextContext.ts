import { createContext, useContext } from 'react'
import type { FinancialPartnershipContextApi } from '../services/financialPartnershipContext/types.ts'

/** DEV-REC-E2: cliente do Serviço Contextual Financeiro da Entrega 1 (substituível em testes). */
export const FinancialPartnershipContextApiContext = createContext<FinancialPartnershipContextApi | null>(null)

export function useFinancialPartnershipContextApi(): FinancialPartnershipContextApi {
  const value = useContext(FinancialPartnershipContextApiContext)
  if (value === null) throw new Error('useFinancialPartnershipContextApi deve ser usado dentro de <FinancialPartnershipContextProvider>.')
  return value
}
