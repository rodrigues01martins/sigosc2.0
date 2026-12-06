/**
 * DEV-REC-E1 — contratos do cliente de `/api/osc-financial-partnership-context` (somente leitura).
 * Independente do cliente das Conferências Administrativas: projeção MÍNIMA (id, rótulo, situação), distinta
 * de `Partnership` (objeto completo do módulo geral de parcerias).
 */
import type { AdministrativeStatus } from '../../domain/partnerships.ts'

export interface FinancialContextPartnership {
  readonly id: string
  readonly label: string
  readonly administrativeStatus: AdministrativeStatus
}

export type FinancialContextApiError =
  | 'session-expired' | 'network' | 'unavailable' | 'invalid-response' | 'invalid-request' | 'forbidden'
  | 'method-not-allowed' | 'conflict' | 'not-configured' | 'internal' | 'unknown'

export interface FinancialContextFailure {
  readonly ok: false
  readonly error: FinancialContextApiError
  readonly status: number | null
  readonly reason?: string
}

export type FinancialContextResult =
  | { readonly ok: true; readonly items: readonly FinancialContextPartnership[]; readonly omitted: number }
  | FinancialContextFailure

export interface FinancialPartnershipContextApi {
  /** Parcerias financeiras da OSC para a consulta contextual de Receitas (`omitted`: cadastros inconsistentes não oferecidos). */
  partnerships(oscId: string): Promise<FinancialContextResult>
}
