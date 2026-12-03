/**
 * DEV-R02-M01-P03 — cliente HTTP tipado de `/api/osc-revenue-plan-conferences`.
 * Nenhuma decisão de autorização ocorre no navegador; falhas de infraestrutura nunca viram sucesso;
 * respostas fora do contrato são recusadas (`invalid-response`). Não acessa o Firestore.
 */
import { CONFERENCE_CONTENT_FIELDS, CONFERENCE_ID_PATTERN } from '../../domain/revenuePlanConferences.ts'
import { isValidDate } from '../../domain/partnerships.ts'
import { isVersionId } from '../../domain/workPlanVersions.ts'
import type { ConferenceApiError, ConferenceFailure, ConferenceInput, ConferenceView, ConferenceWrite, RevenuePlanConferencesApi } from './types.ts'

export const CONFERENCES_ENDPOINT = '/api/osc-revenue-plan-conferences'

interface Dependencies {
  readonly fetch: typeof fetch
  readonly getIdToken: () => Promise<string | null>
  readonly endpoint?: string
}

const KNOWN_ERRORS: readonly ConferenceApiError[] = [
  'invalid-request', 'forbidden', 'not-found', 'stale', 'idempotency-conflict', 'conference-finalized', 'invalid-conference',
  'version-not-finalized', 'supersede-invalid', 'conference-conflict', 'invalid-plan-state', 'invalid-conference-state',
  'invalid-state', 'conflict', 'not-configured', 'internal',
]
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1
const optionalText = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length > 0 && v.length <= 2000)
const nullableString = (v: unknown): string | null | undefined => (v === undefined || v === null ? null : typeof v === 'string' ? v : undefined)
const idList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string' && CONFERENCE_ID_PATTERN.test(x))

/** Validação estrita de uma conferência recebida. Dados malformados → `null` (nunca tratados como válidos). */
export function parseConferenceView(raw: unknown): ConferenceView | null {
  if (!object(raw) || typeof raw.id !== 'string' || !CONFERENCE_ID_PATTERN.test(raw.id) || (raw.status !== 'draft' && raw.status !== 'finalized')) return null
  if ((raw.workPlanId !== null && !isVersionId(raw.workPlanId)) || (raw.periodStart !== null && !isValidDate(raw.periodStart)) ||
      (raw.periodEnd !== null && !isValidDate(raw.periodEnd)) || !optionalText(raw.documentaryStatus) || !optionalText(raw.justification) ||
      !optionalText(raw.documentReference) || !idList(raw.supersedes) || !idList(raw.supersededBy)) return null
  const revalidation = raw.revalidation
  if (revalidation !== null && revalidation !== 'applicable' && revalidation !== 'not-applicable' && revalidation !== 'indeterminate') return null
  // Concluída: conteúdo completo e revalidação presente; rascunho: nunca avaliado.
  if (raw.status === 'finalized' && (raw.workPlanId === null || raw.periodStart === null || raw.periodEnd === null || raw.documentaryStatus === null ||
      raw.justification === null || raw.documentReference === null || revalidation === null)) return null
  if (raw.status === 'draft' && revalidation !== null) return null
  const meta = ['createdBy', 'finalizedBy', 'finalizedAt', 'createdAt', 'updatedBy', 'updatedAt'].map((k) => [k, nullableString(raw[k])] as const)
  if (meta.some(([, v]) => v === undefined)) return null
  if (raw.revision !== undefined && !isRevision(raw.revision)) return null
  const m = Object.fromEntries(meta) as Record<string, string | null>
  return {
    id: raw.id, status: raw.status, workPlanId: raw.workPlanId as string | null, periodStart: raw.periodStart as string | null,
    periodEnd: raw.periodEnd as string | null, documentaryStatus: raw.documentaryStatus as string | null,
    justification: raw.justification as string | null, documentReference: raw.documentReference as string | null,
    supersedes: [...raw.supersedes], supersededBy: [...raw.supersededBy], revalidation: revalidation as ConferenceView['revalidation'],
    createdBy: m.createdBy ?? null, finalizedBy: m.finalizedBy ?? null, finalizedAt: m.finalizedAt ?? null,
    revision: isRevision(raw.revision) ? raw.revision : null, createdAt: m.createdAt ?? null, updatedBy: m.updatedBy ?? null, updatedAt: m.updatedAt ?? null,
  }
}

function parseWrite(raw: unknown, changedKey: 'created' | 'updated' | 'finalized', body: Record<string, unknown>): ConferenceWrite | null {
  if (!object(raw) || typeof raw.id !== 'string' || !CONFERENCE_ID_PATTERN.test(raw.id) || typeof body[changedKey] !== 'boolean') return null
  if (raw.revision !== undefined && !isRevision(raw.revision)) return null
  // Criação nova e todas as edições/conclusões devolvem a revisão; só o reenvio da criação pode omiti-la.
  if (raw.revision === undefined && !(changedKey === 'created' && body.created === false)) return null
  return { id: raw.id, revision: isRevision(raw.revision) ? raw.revision : null, changed: body[changedKey] as boolean }
}

/** Corpo enviado: exatamente os campos do contrato, na ordem do domínio. */
function contentBody(data: ConferenceInput): Record<string, unknown> {
  return Object.fromEntries(CONFERENCE_CONTENT_FIELDS.map((k) => [k, k === 'supersedes' ? [...data.supersedes] : data[k]]))
}

export function createRevenuePlanConferencesApi({ fetch, getIdToken, endpoint = CONFERENCES_ENDPOINT }: Dependencies): RevenuePlanConferencesApi {
  async function call(method: 'GET' | 'POST', query: URLSearchParams | null, payload?: unknown): Promise<{ ok: true; body: Record<string, unknown> } | ConferenceFailure> {
    let token: string | null
    try {
      token = await getIdToken()
    } catch {
      token = null
    }
    if (!token) return { ok: false, error: 'session-expired', status: null }
    let response: Response
    try {
      response = await fetch(endpoint + (query ? `?${query.toString()}` : ''), {
        method,
        headers: method === 'GET' ? { Authorization: `Bearer ${token}`, Accept: 'application/json' } : { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(payload) : undefined,
        credentials: 'same-origin',
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network', status: null }
    }
    // Resposta HTML (ex.: página de erro da plataforma) ou corpo ilegível: indisponível, nunca sucesso.
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, error: 'unavailable', status: response.status }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      return { ok: false, error: 'unavailable', status: response.status }
    }
    if (!object(body)) return { ok: false, error: 'invalid-response', status: response.status }
    if (!response.ok) {
      const code = body.error
      const error: ConferenceApiError =
        response.status === 401 ? 'session-expired' : KNOWN_ERRORS.find((e) => e === code) ?? (response.status >= 500 ? 'unavailable' : 'unknown')
      return {
        ok: false, error, status: response.status,
        ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
        ...(object(body.fields) && Object.values(body.fields).every((v) => typeof v === 'string') ? { fields: body.fields as Record<string, string> } : {}),
        ...(idList(body.conflictingIds) ? { conflictingIds: body.conflictingIds } : {}),
        ...(isRevision(body.revision) ? { revision: body.revision } : {}),
      }
    }
    if (body.ok !== true) return { ok: false, error: 'invalid-response', status: response.status }
    return { ok: true, body }
  }
  const bad = (status: number | null = 200): ConferenceFailure => ({ ok: false, error: 'invalid-response', status })

  async function write(payload: Record<string, unknown>, key: 'created' | 'updated' | 'finalized') {
    const r = await call('POST', null, payload)
    if (!r.ok) return r
    const conference = parseWrite(r.body.conference, key, r.body)
    return conference ? ({ ok: true as const, conference }) : bad()
  }

  return {
    async list(oscId, partnershipId) {
      const r = await call('GET', new URLSearchParams({ oscId, partnershipId }))
      if (!r.ok) return r
      if (!Array.isArray(r.body.items)) return bad()
      const items = r.body.items.map(parseConferenceView)
      return items.some((x) => x === null) ? bad() : { ok: true, items: items as ConferenceView[] }
    },
    async get(oscId, partnershipId, conferenceId) {
      const r = await call('GET', new URLSearchParams({ oscId, partnershipId, conferenceId }))
      if (!r.ok) return r
      const conference = parseConferenceView(r.body.conference)
      return conference && conference.id === conferenceId ? { ok: true, conference } : bad()
    },
    create: (oscId, partnershipId, requestId, data) => write({ action: 'create', oscId, partnershipId, requestId, data: contentBody(data) }, 'created'),
    update: (oscId, partnershipId, conferenceId, expectedRevision, requestId, data) =>
      write({ action: 'update', oscId, partnershipId, requestId, conferenceId, expectedRevision, data: contentBody(data) }, 'updated'),
    finalize: (oscId, partnershipId, conferenceId, expectedRevision, requestId) =>
      write({ action: 'finalize', oscId, partnershipId, requestId, conferenceId, expectedRevision }, 'finalized'),
  }
}
