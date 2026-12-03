/**
 * DEV-R02-M01-P03 — contratos do cliente de `/api/osc-revenue-plan-conferences` (C01/C02).
 * Nomes idênticos ao domínio. O servidor é a fonte de verdade da autorização e da visibilidade.
 */
import type { ConferenceStatus, Revalidation } from '../../domain/revenuePlanConferences.ts'

export type { ConferenceStatus, Revalidation }

/** Conteúdo editável (rascunho admite nulos; a conclusão exige todos, salvo `supersedes`). */
export interface ConferenceInput {
  readonly workPlanId: string | null
  readonly periodStart: string | null
  readonly periodEnd: string | null
  readonly documentaryStatus: string | null
  readonly justification: string | null
  readonly documentReference: string | null
  readonly supersedes: readonly string[]
}

/**
 * Conferência como devolvida pelo servidor. Metadados do histórico de rascunho (`revision`, `createdAt`,
 * `updatedBy`, `updatedAt`) só existem na modalidade administrativa (C02): ausentes → `null`.
 */
export interface ConferenceView extends ConferenceInput {
  readonly id: string
  readonly status: ConferenceStatus
  /** `null` em rascunhos (não avaliados). */
  readonly revalidation: Revalidation | null
  readonly supersededBy: readonly string[]
  readonly createdBy: string | null
  readonly finalizedBy: string | null
  readonly finalizedAt: string | null
  readonly revision: number | null
  readonly createdAt: string | null
  readonly updatedBy: string | null
  readonly updatedAt: string | null
}

export type ConferenceApiError =
  | 'session-expired'
  | 'network'
  | 'unavailable'
  | 'invalid-response'
  | 'invalid-request'
  | 'forbidden'
  | 'not-found'
  | 'stale'
  | 'idempotency-conflict'
  | 'conference-finalized'
  | 'invalid-conference'
  | 'version-not-finalized'
  | 'supersede-invalid'
  | 'conference-conflict'
  | 'invalid-plan-state'
  | 'invalid-conference-state'
  | 'invalid-state'
  | 'conflict'
  | 'not-configured'
  | 'internal'
  | 'unknown'

export interface ConferenceFailure {
  readonly ok: false
  readonly error: ConferenceApiError
  /** HTTP (null quando não houve resposta). */
  readonly status: number | null
  readonly reason?: string
  readonly fields?: Readonly<Record<string, string>>
  readonly conflictingIds?: readonly string[]
  /** Revisão atual informada pelo servidor em `stale`. */
  readonly revision?: number
}

export type ConferenceResult<T> = ({ readonly ok: true } & T) | ConferenceFailure

/** Resultado de gravação: `changed=false` indica reenvio idempotente já aplicado. */
export interface ConferenceWrite {
  readonly id: string
  /** Ausente no reenvio idempotente da criação (o servidor devolve só o id). */
  readonly revision: number | null
  readonly changed: boolean
}

export interface RevenuePlanConferencesApi {
  list(oscId: string, partnershipId: string): Promise<ConferenceResult<{ items: readonly ConferenceView[] }>>
  get(oscId: string, partnershipId: string, conferenceId: string): Promise<ConferenceResult<{ conference: ConferenceView }>>
  create(oscId: string, partnershipId: string, requestId: string, data: ConferenceInput): Promise<ConferenceResult<{ conference: ConferenceWrite }>>
  update(oscId: string, partnershipId: string, conferenceId: string, expectedRevision: number, requestId: string, data: ConferenceInput): Promise<ConferenceResult<{ conference: ConferenceWrite }>>
  finalize(oscId: string, partnershipId: string, conferenceId: string, expectedRevision: number, requestId: string): Promise<ConferenceResult<{ conference: ConferenceWrite }>>
}
