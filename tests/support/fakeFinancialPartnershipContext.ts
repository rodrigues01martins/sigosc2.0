/** DEV-REC-E2 — Serviço Contextual Financeiro SIMULADO (dados fictícios, sem rede). */
import type { FinancialContextFailure, FinancialContextPartnership, FinancialContextResult, FinancialPartnershipContextApi } from '../../src/services/financialPartnershipContext/types.ts'

export const FINANCIAL_PARTNERSHIPS: FinancialContextPartnership[] = [
  { id: 'pAlfaColaboracao06', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' },
  { id: 'pAlfaFomento02xxxxx', label: 'Termo de Fomento 02/2026', administrativeStatus: 'suspensa' },
  { id: 'pAlfaFomento03Arq', label: 'Termo de Fomento 03/2025', administrativeStatus: 'arquivada' },
]

export function fakeFinancialContext({ relations = { 'osc-alfa': FINANCIAL_PARTNERSHIPS } as Record<string, FinancialContextPartnership[]>, omitted = 0 } = {}) {
  const calls: string[] = []
  const state: { fail?: FinancialContextFailure; relations: Record<string, FinancialContextPartnership[]>; omitted: number } = { relations, omitted }
  /** Respostas retidas até `release()` (simula resposta tardia após troca de contexto). */
  const held: (() => void)[] = []
  let hold = false
  const api: FinancialPartnershipContextApi = {
    async partnerships(oscId) {
      calls.push(oscId)
      // O conteúdo é fixado no MOMENTO da requisição (resposta tardia carrega dados antigos).
      const value: FinancialContextResult = state.fail ?? { ok: true, items: [...(state.relations[oscId] ?? [])], omitted: state.omitted }
      return hold ? new Promise((resolve) => held.push(() => resolve(value))) : value
    },
  }
  return {
    api, calls, state,
    holdResponses: () => void (hold = true),
    release: () => { hold = false; held.splice(0).forEach((r) => r()) },
  }
}
