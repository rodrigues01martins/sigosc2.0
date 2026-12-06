/**
 * DEV-REC-E1 — cliente HTTP tipado de `/api/osc-financial-partnership-context` (DEC-REC-TEC-001/B).
 * Mesmo padrão do cliente contextual existente: token Firebase, `same-origin`, `no-store`, validação estrita.
 * HTML, rede ou corpo fora do contrato nunca viram sucesso (resposta 200 malformada = falha de contrato).
 * Não depende de `partnerships.view` nem acessa o Firestore.
 */
import { isAdministrativeStatus } from '../../domain/partnerships.ts'
import type {
  FinancialContextApiError, FinancialContextFailure, FinancialContextPartnership, FinancialPartnershipContextApi,
} from './types.ts'

export const FINANCIAL_CONTEXT_ENDPOINT = '/api/osc-financial-partnership-context'
const ID = /^[A-Za-z0-9_-]{1,128}$/
const KNOWN: readonly FinancialContextApiError[] = ['invalid-request', 'forbidden', 'method-not-allowed', 'conflict', 'not-configured', 'internal']

interface Dependencies {
  readonly fetch: typeof fetch
  readonly getIdToken: () => Promise<string | null>
  readonly endpoint?: string
}

const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const exactKeys = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o)

export function parseFinancialContextPartnership(raw: unknown): FinancialContextPartnership | null {
  if (!object(raw) || !exactKeys(raw, ['id', 'label', 'administrativeStatus'])) return null
  if (typeof raw.id !== 'string' || !ID.test(raw.id) || typeof raw.label !== 'string' || raw.label.trim().length < 1 || raw.label.length > 200 ||
      !isAdministrativeStatus(raw.administrativeStatus)) return null
  return { id: raw.id, label: raw.label, administrativeStatus: raw.administrativeStatus }
}

export function createFinancialPartnershipContextApi({ fetch, getIdToken, endpoint = FINANCIAL_CONTEXT_ENDPOINT }: Dependencies): FinancialPartnershipContextApi {
  const bad = (status: number | null): FinancialContextFailure => ({ ok: false, error: 'invalid-response', status })
  return {
    async partnerships(oscId) {
      // Identificador inválido não chega ao servidor (o contrato o recusaria com 400).
      if (!ID.test(oscId)) return { ok: false, error: 'invalid-request', status: null }
      let token: string | null
      try {
        token = await getIdToken()
      } catch {
        token = null
      }
      if (!token) return { ok: false, error: 'session-expired', status: null }
      let response: Response
      try {
        response = await fetch(`${endpoint}?${new URLSearchParams({ oscId }).toString()}`, {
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
      if (!object(body)) return bad(response.status)
      if (!response.ok) {
        const error: FinancialContextApiError = response.status === 401
          ? 'session-expired'
          : KNOWN.find((e) => e === body.error) ?? (response.status >= 500 ? 'unavailable' : 'unknown')
        return { ok: false, error, status: response.status, ...(typeof body.reason === 'string' ? { reason: body.reason } : {}) }
      }
      if (response.status !== 200 || !exactKeys(body, ['ok', 'items', 'omitted']) || body.ok !== true) return bad(response.status)
      const { items, omitted } = body
      if (!Array.isArray(items) || typeof omitted !== 'number' || !Number.isSafeInteger(omitted) || omitted < 0) return bad(200)
      const parsed = items.map(parseFinancialContextPartnership)
      if (parsed.some((p) => p === null) || new Set(parsed.map((p) => p?.id)).size !== parsed.length) return bad(200)
      return { ok: true, items: parsed as FinancialContextPartnership[], omitted }
    },
  }
}
