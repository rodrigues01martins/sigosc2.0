import type { ReactNode } from 'react'
import { FinancialPartnershipContextApiContext } from '../hooks/financialPartnershipContextContext.ts'
import type { FinancialPartnershipContextApi } from '../services/financialPartnershipContext/types.ts'

/** Disponibiliza o cliente do Serviço Contextual Financeiro (DEV-REC-E1/E2). */
export function FinancialPartnershipContextProvider({ api, children }: { api: FinancialPartnershipContextApi; children: ReactNode }) {
  return <FinancialPartnershipContextApiContext value={api}>{children}</FinancialPartnershipContextApiContext>
}
