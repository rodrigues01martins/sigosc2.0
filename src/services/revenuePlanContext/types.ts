/**
 * DEV-R02-M01-P03-C01 — contratos do cliente de `/api/osc-revenue-plan-context` (somente leitura).
 * Projeções MÍNIMAS, deliberadamente distintas de `Partnership` e `WorkPlan` (objetos completos dos módulos gerais).
 */
import type { ContextPartnership, ContextVersion } from '../../domain/revenuePlanContext.ts'

export type { ContextPartnership, ContextVersion }

export type ContextApiError =
  | 'session-expired' | 'network' | 'unavailable' | 'invalid-response' | 'invalid-request' | 'forbidden'
  | 'not-found' | 'invalid-plan-state' | 'conflict' | 'not-configured' | 'internal' | 'unknown'

export interface ContextFailure {
  readonly ok: false
  readonly error: ContextApiError
  readonly status: number | null
  readonly reason?: string
}

export type ContextResult<T> = ({ readonly ok: true } & T) | ContextFailure

export interface RevenuePlanContextApi {
  /** Parcerias financeiras da OSC (`omitted`: cadastros inconsistentes não oferecidos). */
  partnerships(oscId: string): Promise<ContextResult<{ items: readonly ContextPartnership[]; omitted: number }>>
  /** Versões FINALIZADAS do Plano da parceria, em ordem de sequência formal. */
  versions(oscId: string, partnershipId: string): Promise<ContextResult<{ items: readonly ContextVersion[] }>>
}
