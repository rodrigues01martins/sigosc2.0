/**
 * DEV-R02-M01-P03-C01 — GET /api/osc-revenue-plan-context (somente leitura).
 *   ?scope=partnerships&oscId=…                 → parcerias financeiras da OSC (DEC-UI-CONF-007/B)
 *   ?scope=versions&oscId=…&partnershipId=…      → versões FINALIZADAS do Plano (DEC-UI-CONF-008/B)
 *
 * Etapas separadas: contrato HTTP → decisão (`decideConferenceContextAccess`, competência administrativa
 * relida AGORA) → leitura contextual (somente o caminho da OSC autorizada) → projeção mínima → resposta.
 * O Admin SDK ignora as Security Rules: a autorização é explícita aqui e precede qualquer leitura de
 * parceria ou Plano. Nenhuma gravação, ativação ou correção de dados é feita.
 */
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import type { AuthorizationContext } from '../../src/domain/authorization.ts'
import { hasFinancialTransfer } from '../../src/domain/partnerships.ts'
import {
  contextPartnershipItem, contextVersions, decideConferenceContextAccess, sortContextPartnerships, type ContextPartnership,
} from '../../src/domain/revenuePlanContext.ts'
import type { VersionTimelineEntry } from '../../src/domain/workPlanVersions.ts'
import { membershipFacts, organizationFacts, type ApiRequest, type ApiResponse, type ServerDeps } from './permissionsService.ts'
import { isAbortedError, planEntry } from './revenuePlanConferencesService.ts'
import { authErrorCode, partnershipFacts } from './workPlansService.ts'

const json = (status: number, body: Record<string, unknown>): ApiResponse => ({ status, body })
const ID = /^[A-Za-z0-9_-]{1,128}$/

type Parsed = { scope: 'partnerships'; oscId: string } | { scope: 'versions'; oscId: string; partnershipId: string }

/** Contrato ESTRITO: cada parâmetro uma única vez; nenhum parâmetro estranho ao escopo. */
export function parseContextQuery(query: URLSearchParams): Parsed | null {
  const names = Array.from(new Set(query.keys()))
  if (names.some((k) => query.getAll(k).length !== 1)) return null
  const scope = query.get('scope'), oscId = query.get('oscId'), partnershipId = query.get('partnershipId')
  if (!oscId || !ID.test(oscId)) return null
  if (scope === 'partnerships' && names.length === 2 && partnershipId === null) return { scope, oscId }
  if (scope === 'versions' && names.length === 3 && partnershipId !== null && ID.test(partnershipId)) return { scope, oscId, partnershipId }
  return null
}

async function authorize(tx: Transaction, db: Firestore, uid: string, oscId: string) {
  const [o, m] = await tx.getAll(db.doc('oscs/' + oscId), db.doc('oscs/' + oscId + '/members/' + uid))
  const ctx: AuthorizationContext = { uid, oscId, organization: organizationFacts(o, oscId), membership: membershipFacts(m, oscId, uid) }
  return decideConferenceContextAccess(ctx)
}

/** Somente os campos necessários à projeção e ao leitor íntegro de fatos (`partnershipFacts`). */
const PARTNERSHIP_FIELDS = ['oscId', 'instrument', 'instrumentNumber', 'administrativeStatus', 'formalizationDate', 'termStart', 'termEnd'] as const

/**
 * Leitura contextual das parcerias da OSC já AUTORIZADA pelo chamador (projeção mínima, ordem determinística).
 * Compartilhada com o Serviço Contextual Financeiro (DEV-REC-E1) para não duplicar leitor nem projeção.
 */
export async function readContextPartnerships(tx: Transaction, db: Firestore, oscId: string): Promise<{ items: ContextPartnership[]; omitted: number }> {
  // Leitura limitada à coleção da OSC autorizada (sem consulta entre OSCs) e SEM limite silencioso:
  // a relação de parcerias de uma OSC é integralmente percorrida, projetando apenas os campos acima.
  const snaps = await tx.get(db.collection('oscs/' + oscId + '/partnerships').select(...PARTNERSHIP_FIELDS))
  const items: ContextPartnership[] = []
  let omitted = 0
  for (const snap of snaps.docs) {
    const item = contextPartnershipItem(snap.id, {
      instrument: snap.get('instrument'), instrumentNumber: snap.get('instrumentNumber'), administrativeStatus: snap.get('administrativeStatus'),
    }, partnershipFacts(snap, oscId) !== null)
    if (item === 'inconsistent') omitted += 1
    else if (item !== 'not-financial') items.push(item)
  }
  // `omitted`: cadastros inconsistentes não oferecidos (nada é corrigido ou inventado), informados ao usuário.
  return { items: sortContextPartnerships(items), omitted }
}

async function partnerships(tx: Transaction, db: Firestore, oscId: string) {
  return json(200, { ok: true, ...(await readContextPartnerships(tx, db, oscId)) })
}

async function versions(tx: Transaction, db: Firestore, oscId: string, partnershipId: string) {
  const base = db.doc('oscs/' + oscId + '/partnerships/' + partnershipId)
  const facts = partnershipFacts(await tx.get(base), oscId)
  // Inexistente, de outra OSC (fora do caminho autorizado) ou ilegível: mesma resposta neutra.
  if (!facts) return json(404, { error: 'not-found' })
  if (!hasFinancialTransfer(facts.instrument)) return json(403, { error: 'forbidden', reason: 'financial-not-applicable' })
  const snaps = await tx.get(base.collection('workPlans'))
  // MESMO leitor da conclusão de conferências: nenhuma segunda interpretação da cadeia de versões.
  const entries = snaps.docs.map(planEntry)
  const items = contextVersions(entries.some((e) => e === null) ? null : (entries as VersionTimelineEntry[]))
  if (items === null) return json(409, { error: 'invalid-plan-state' })
  return json(200, { ok: true, items })
}

export async function handleRevenuePlanContextRequest(request: ApiRequest, deps: ServerDeps | null): Promise<ApiResponse> {
  if (!deps) return json(503, { error: 'not-configured' })
  if (request.method !== 'GET') return json(405, { error: 'method-not-allowed' })
  const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(request.authorization ?? '')?.[1]
  if (!token) return json(401, { error: 'invalid-token' })
  let uid: string
  try { uid = (await deps.verifyIdToken(token)).uid } catch (e) { return json(401, { error: authErrorCode(e) }) }
  const parsed = parseContextQuery(request.query)
  if (!parsed) return json(400, { error: 'invalid-request' })
  const db = deps.db
  try {
    return await db.runTransaction(async (tx) => {
      const decision = await authorize(tx, db, uid, parsed.oscId)
      if (!decision.allowed) return json(403, { error: 'forbidden', reason: decision.reason })
      return parsed.scope === 'partnerships' ? partnerships(tx, db, parsed.oscId) : versions(tx, db, parsed.oscId, parsed.partnershipId)
    }, { readOnly: true })
  } catch (e) {
    if (isAbortedError(e)) return json(409, { error: 'conflict' })
    const code = typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : 'unknown'
    console.error('[osc-revenue-plan-context] erro de servidor (' + code + ')')
    return json(500, { error: 'internal' })
  }
}
