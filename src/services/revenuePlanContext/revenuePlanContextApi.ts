/**
 * DEV-R02-M01-P03-C01 — cliente HTTP tipado de `/api/osc-revenue-plan-context`.
 * Mesmo padrão do cliente de conferências: token Firebase, `same-origin`, `no-store`, validação estrita.
 * HTML, rede ou corpo fora do contrato nunca viram sucesso; nada é presumido. Não acessa o Firestore.
 */
import { isAdministrativeStatus, isValidDate } from '../../domain/partnerships.ts'
import { isVersionId, parseStoredActivation, versionIdFor } from '../../domain/workPlanVersions.ts'
import type { ContextApiError, ContextFailure, ContextPartnership, ContextVersion, RevenuePlanContextApi } from './types.ts'

export const CONTEXT_ENDPOINT = '/api/osc-revenue-plan-context'
const ID = /^[A-Za-z0-9_-]{1,128}$/
const KNOWN: readonly ContextApiError[] = ['invalid-request', 'forbidden', 'not-found', 'invalid-plan-state', 'conflict', 'not-configured', 'internal']

interface Dependencies {
  readonly fetch: typeof fetch
  readonly getIdToken: () => Promise<string | null>
  readonly endpoint?: string
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const exactKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o)

export function parseContextPartnership(raw: unknown): ContextPartnership | null {
  if (!object(raw) || !exactKeys(raw, ['id', 'label', 'administrativeStatus'])) return null
  if (typeof raw.id !== 'string' || !ID.test(raw.id) || typeof raw.label !== 'string' || raw.label.length < 1 || raw.label.length > 200 ||
      !isAdministrativeStatus(raw.administrativeStatus)) return null
  return { id: raw.id, label: raw.label, administrativeStatus: raw.administrativeStatus }
}

export function parseContextVersion(raw: unknown): ContextVersion | null {
  if (!object(raw) || !exactKeys(raw, ['id', 'sequence', 'effectiveDate', 'activationStatus'])) return null
  const { id, sequence, effectiveDate, activationStatus } = raw
  if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1 || !isVersionId(id) || id !== versionIdFor(sequence)) return null
  // A original nunca tem data de efeitos presumida; as demais: data válida ou `null`.
  if (effectiveDate !== null && (sequence === 1 || !isValidDate(effectiveDate))) return null
  const activation = activationStatus === null ? null : parseStoredActivation(activationStatus)
  if (activation === null && activationStatus !== null) return null
  return { id, sequence, effectiveDate: effectiveDate as string | null, activationStatus: activation }
}

export function createRevenuePlanContextApi({ fetch, getIdToken, endpoint = CONTEXT_ENDPOINT }: Dependencies): RevenuePlanContextApi {
  async function call(query: URLSearchParams): Promise<{ ok: true; body: Record<string, unknown> } | ContextFailure> {
    let token: string | null
    try {
      token = await getIdToken()
    } catch {
      token = null
    }
    if (!token) return { ok: false, error: 'session-expired', status: null }
    let response: Response
    try {
      response = await fetch(`${endpoint}?${query.toString()}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network', status: null }
    }
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, error: 'unavailable', status: response.status }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      return { ok: false, error: 'unavailable', status: response.status }
    }
    if (!object(body)) return { ok: false, error: 'invalid-response', status: response.status }
    if (!response.ok) {
      const error: ContextApiError = response.status === 401 ? 'session-expired' : KNOWN.find((e) => e === body.error) ?? (response.status >= 500 ? 'unavailable' : 'unknown')
      return { ok: false, error, status: response.status, ...(typeof body.reason === 'string' ? { reason: body.reason } : {}) }
    }
    if (body.ok !== true) return { ok: false, error: 'invalid-response', status: response.status }
    return { ok: true, body }
  }
  const bad = (): ContextFailure => ({ ok: false, error: 'invalid-response', status: 200 })

  return {
    async partnerships(oscId) {
      const r = await call(new URLSearchParams({ scope: 'partnerships', oscId }))
      if (!r.ok) return r
      const { items, omitted } = r.body
      if (!Array.isArray(items) || typeof omitted !== 'number' || !Number.isSafeInteger(omitted) || omitted < 0) return bad()
      const parsed = items.map(parseContextPartnership)
      if (parsed.some((p) => p === null) || new Set(parsed.map((p) => p?.id)).size !== parsed.length) return bad()
      return { ok: true, items: parsed as ContextPartnership[], omitted }
    },
    async versions(oscId, partnershipId) {
      const r = await call(new URLSearchParams({ scope: 'versions', oscId, partnershipId }))
      if (!r.ok) return r
      if (!Array.isArray(r.body.items)) return bad()
      const parsed = r.body.items.map(parseContextVersion)
      if (parsed.some((v) => v === null)) return bad()
      const versions = parsed as ContextVersion[]
      // Sequência formal estritamente crescente: ordem e unicidade garantidas pelo contrato.
      if (versions.some((v, i) => i > 0 && v.sequence <= (versions[i - 1] as ContextVersion).sequence)) return bad()
      return { ok: true, items: versions }
    },
  }
}
