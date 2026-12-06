/**
 * DEV-REC-E1 — GET /api/osc-financial-partnership-context?oscId=… (somente leitura).
 * Serviço Contextual Financeiro (DEC-REC-TEC-001/B): independente das Conferências Administrativas.
 *
 * Sequência: contrato HTTP → token verificado → OSC e vínculo relidos AGORA (transação somente leitura) →
 * `decideFinancialPartnershipContextAccess` (consult financial.view OU operate financial.edit) → somente
 * então a coleção `oscs/{oscId}/partnerships` → validação defensiva, projeção mínima e ordem determinística.
 * O Admin SDK ignora as Security Rules: a autorização é explícita aqui. Nenhuma escrita é feita.
 */
import type { AuthorizationContext } from '../../src/domain/authorization.ts'
import { decideFinancialPartnershipContextAccess } from '../../src/domain/financialPartnershipContext.ts'
import { membershipFacts, organizationFacts, type ApiRequest, type ApiResponse, type ServerDeps } from './permissionsService.ts'
import { isAbortedError } from './revenuePlanConferencesService.ts'
import { readContextPartnerships } from './revenuePlanContextService.ts'
import { authErrorCode } from './workPlansService.ts'

const json = (status: number, body: Record<string, unknown>): ApiResponse => ({ status, body })
const ID = /^[A-Za-z0-9_-]{1,128}$/

/** Contrato ESTRITO: somente `oscId`, uma única vez; qualquer outro parâmetro é recusado. */
export function parseFinancialContextQuery(query: URLSearchParams): { oscId: string } | null {
  const names = Array.from(query.keys())
  if (names.length !== 1 || names[0] !== 'oscId') return null
  const oscId = query.get('oscId')
  return oscId && ID.test(oscId) ? { oscId } : null
}

export async function handleFinancialPartnershipContextRequest(request: ApiRequest, deps: ServerDeps | null): Promise<ApiResponse> {
  if (!deps) return json(503, { error: 'not-configured' })
  if (request.method !== 'GET') return json(405, { error: 'method-not-allowed' })
  const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(request.authorization ?? '')?.[1]
  if (!token) return json(401, { error: 'invalid-token' })
  let uid: string
  try { uid = (await deps.verifyIdToken(token)).uid } catch (e) { return json(401, { error: authErrorCode(e) }) }
  const parsed = parseFinancialContextQuery(request.query)
  if (!parsed) return json(400, { error: 'invalid-request' })
  const { oscId } = parsed
  const db = deps.db
  try {
    return await db.runTransaction(async (tx) => {
      const [o, m] = await tx.getAll(db.doc('oscs/' + oscId), db.doc('oscs/' + oscId + '/members/' + uid))
      const ctx: AuthorizationContext = { uid, oscId, organization: organizationFacts(o, oscId), membership: membershipFacts(m, oscId, uid) }
      const decision = decideFinancialPartnershipContextAccess(ctx)
      if (!decision.allowed) return json(403, { error: 'forbidden', reason: decision.reason })
      return json(200, { ok: true, ...(await readContextPartnerships(tx, db, oscId)) })
    }, { readOnly: true })
  } catch (e) {
    if (isAbortedError(e)) return json(409, { error: 'conflict' })
    const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : 'unknown'
    console.error('[osc-financial-partnership-context] erro de servidor (' + code + ')')
    return json(500, { error: 'internal' })
  }
}
