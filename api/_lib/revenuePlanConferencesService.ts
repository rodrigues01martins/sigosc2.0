/**
 * DEV-R02-M01-P01-C01 — conferências administrativas da versão do Plano aplicável a receitas.
 * Servidor, fail-closed. O Admin SDK ignora as Security Rules: TODA autorização é verificada aqui,
 * com fatos relidos na mesma transação das escritas. Sem acesso direto pelo cliente (regras: negar tudo).
 */
import { FieldValue, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore'
import type { AuthorizationContext } from '../../src/domain/authorization.ts'
import { isValidDate } from '../../src/domain/partnerships.ts'
import {
  CONFERENCE_CONTENT_FIELDS, CONFERENCE_ID_PATTERN, CONFERENCE_SCHEMA_VERSION, MAX_CONFERENCE_TEXT,
  MAX_SUPERSEDED_CONFERENCES, checkConferenceFinalization, decideConferenceAccess, isFinalized,
  revalidateConference, validateConferenceContent,
  type ChainElement, type ConferenceContent, type ConferenceDecision, type ConferenceFacts,
} from '../../src/domain/revenuePlanConferences.ts'
import { isAcceptableRevenueText } from '../../src/domain/revenues.ts'
import { isVersionId, parseStoredActivation, versionIdFor, type VersionTimelineEntry } from '../../src/domain/workPlanVersions.ts'
import { MAX_BODY_BYTES } from './limits.ts'
import { membershipFacts, organizationFacts, type ApiRequest, type ApiResponse, type ServerDeps } from './permissionsService.ts'
import { canonicalJson, conferenceContentDigest, conferenceIdFor, sha256Hex } from './revenueIdempotency.ts'
import { authErrorCode, partnershipFacts } from './workPlansService.ts'

type Outcome = { readonly status: number; readonly body: Record<string, unknown> }
const json = (status: number, body: Record<string, unknown>): Outcome => ({ status, body })
const ID = /^[A-Za-z0-9_-]{1,128}$/
const REQUEST = /^[A-Za-z0-9_-]{8,64}$/
const object = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1

// ---------------------------------------------------------------------------
// Leitores defensivos compartilhados (também usados pelo serviço de receitas)
// ---------------------------------------------------------------------------

/**
 * AUD-M01-004: alinhado a `workPlansService.sequenceOf` — `origin.sequence` válido; na ausência, a original
 * vale 1 (mesma regra do módulo de Planos). Nenhum estado ou data é presumido: situação de cadastro
 * desconhecida, versão posterior sem sequência coerente ou data de efeitos inválida invalidam a cadeia.
 */
export function planEntry(snap: DocumentSnapshot): VersionTimelineEntry | null {
  const raw: unknown = snap.get('origin.sequence')
  const sequence = isRevision(raw) ? raw : snap.id === 'original' ? 1 : 0
  const registration: unknown = snap.get('registrationStatus')
  if (sequence < 1 || snap.id !== versionIdFor(sequence) ||
      (registration !== 'finalized' && registration !== 'in-registration')) return null
  const effective: unknown = snap.get('formalAct.effectiveDate')
  if (sequence > 1 && effective !== null && effective !== undefined && !isValidDate(effective)) return null
  return {
    id: snap.id, sequence, registrationStatus: registration,
    activationStatus: parseStoredActivation(snap.get('activation.status')),
    effectiveDate: sequence > 1 && isValidDate(effective) ? effective : null,
    activatedAt: null,
  }
}

function chainElement(v: unknown): ChainElement | null {
  if (!object(v) || !isVersionId(v.id) || !isRevision(v.sequence) || v.id !== versionIdFor(v.sequence) ||
      v.registrationStatus !== 'finalized') return null
  const activation = v.activationStatus === null ? null : parseStoredActivation(v.activationStatus)
  if (activation === null && v.activationStatus !== null) return null
  if (v.effectiveDate !== null && !isValidDate(v.effectiveDate)) return null
  return { id: v.id, sequence: v.sequence, registrationStatus: 'finalized', activationStatus: activation, effectiveDate: v.effectiveDate as string | null }
}
const optionalText = (v: unknown) => v === null || (typeof v === 'string' && v !== '' && v === v.normalize('NFC').trim() && isAcceptableRevenueText(v, MAX_CONFERENCE_TEXT))

/** Leitura estrita de conferência gravada; qualquer inconsistência → `null` (falha fechada). */
export function conferenceFacts(snap: DocumentSnapshot, oscId: string, partnershipId: string): ConferenceFacts | null {
  const d = snap.exists ? snap.data() : undefined
  if (!d || d.schemaVersion !== CONFERENCE_SCHEMA_VERSION || d.id !== snap.id || !CONFERENCE_ID_PATTERN.test(snap.id) ||
      d.oscId !== oscId || d.partnershipId !== partnershipId || (d.status !== 'draft' && d.status !== 'finalized')) return null
  if ((d.workPlanId !== null && !isVersionId(d.workPlanId)) ||
      (d.periodStart !== null && !isValidDate(d.periodStart)) || (d.periodEnd !== null && !isValidDate(d.periodEnd)) ||
      !optionalText(d.documentaryStatus) || !optionalText(d.justification) || !optionalText(d.documentReference) ||
      !Array.isArray(d.supersedes) || d.supersedes.length > MAX_SUPERSEDED_CONFERENCES ||
      d.supersedes.some((x: unknown) => typeof x !== 'string' || !CONFERENCE_ID_PATTERN.test(x))) return null
  let chainSnapshot: ChainElement[] | null = null
  if (d.status === 'finalized') {
    if (!Array.isArray(d.chainSnapshot) || d.workPlanId === null || d.periodStart === null || d.periodEnd === null ||
        d.periodEnd < d.periodStart || d.documentaryStatus === null || d.justification === null || d.documentReference === null) return null
    const elements = d.chainSnapshot.map(chainElement)
    if (elements.some((x: ChainElement | null) => x === null)) return null
    chainSnapshot = elements as ChainElement[]
    if (d.chainDigest !== chainDigest(chainSnapshot)) return null
  } else if (d.chainSnapshot !== null) return null
  return {
    id: snap.id, status: d.status, workPlanId: d.workPlanId, periodStart: d.periodStart, periodEnd: d.periodEnd,
    documentaryStatus: d.documentaryStatus, justification: d.justification, documentReference: d.documentReference,
    supersedes: [...d.supersedes], chainSnapshot,
  }
}
export const chainDigest = (chain: readonly ChainElement[]) =>
  sha256Hex('SIGOSC:R02-M01-C01:conference-chain:v1\n' + canonicalJson(chain.map((c) => ({ ...c }))))

/** Lê a cadeia de versões e as conferências na transação. `null` = estado inválido (falha fechada). */
export async function readPlanChain(tx: Transaction, db: Firestore, oscId: string, partnershipId: string) {
  const base = db.doc('oscs/' + oscId + '/partnerships/' + partnershipId)
  const [versions, conferences] = await Promise.all([tx.get(base.collection('workPlans')), tx.get(base.collection('revenuePlanConferences'))])
  const entries = versions.docs.map(planEntry)
  const facts = conferences.docs.map((d) => conferenceFacts(d, oscId, partnershipId))
  return {
    versionDocs: versions.docs,
    conferenceDocs: conferences.docs,
    entries: entries.some((x) => x === null) ? null : (entries as VersionTimelineEntry[]),
    conferences: facts.some((x) => x === null) ? null : (facts as ConferenceFacts[]),
  }
}

// ---------------------------------------------------------------------------
// Contrato HTTP
// ---------------------------------------------------------------------------

type Parsed =
  | { action: 'create'; oscId: string; partnershipId: string; requestId: string; data: unknown }
  | { action: 'update'; oscId: string; partnershipId: string; requestId: string; conferenceId: string; expectedRevision: number; data: unknown }
  | { action: 'finalize'; oscId: string; partnershipId: string; requestId: string; conferenceId: string; expectedRevision: number }

const exactKeys = (o: Record<string, unknown>, k: readonly string[]) => Object.keys(o).length === k.length && k.every((x) => Object.prototype.hasOwnProperty.call(o, x))

export function parseConferenceBody(raw: string): Parsed | null {
  if (!raw || Buffer.byteLength(raw) > MAX_BODY_BYTES) return null
  let v: unknown
  try { v = JSON.parse(raw) } catch { return null }
  if (!object(v) || typeof v.oscId !== 'string' || !ID.test(v.oscId) || typeof v.partnershipId !== 'string' || !ID.test(v.partnershipId) ||
      typeof v.requestId !== 'string' || !REQUEST.test(v.requestId)) return null
  const common = { oscId: v.oscId, partnershipId: v.partnershipId, requestId: v.requestId }
  if (v.action === 'create' && exactKeys(v, ['action', 'oscId', 'partnershipId', 'requestId', 'data']) && object(v.data)) return { action: 'create', ...common, data: v.data }
  if (typeof v.conferenceId !== 'string' || !CONFERENCE_ID_PATTERN.test(v.conferenceId) || !isRevision(v.expectedRevision)) return null
  if (v.action === 'update' && exactKeys(v, ['action', 'oscId', 'partnershipId', 'requestId', 'conferenceId', 'expectedRevision', 'data']) && object(v.data)) {
    return { action: 'update', ...common, conferenceId: v.conferenceId, expectedRevision: v.expectedRevision, data: v.data }
  }
  if (v.action === 'finalize' && exactKeys(v, ['action', 'oscId', 'partnershipId', 'requestId', 'conferenceId', 'expectedRevision'])) {
    return { action: 'finalize', ...common, conferenceId: v.conferenceId, expectedRevision: v.expectedRevision }
  }
  return null
}

const contentRecord = (c: ConferenceContent): Record<string, unknown> =>
  Object.fromEntries(CONFERENCE_CONTENT_FIELDS.map((k) => [k, k === 'supersedes' ? [...c.supersedes] : c[k]]))
const isoOf = (value: unknown) => (value && typeof (value as { toDate?: unknown }).toDate === 'function' ? (value as { toDate(): Date }).toDate().toISOString() : null)

function view(snap: DocumentSnapshot, facts: ConferenceFacts, all: readonly ConferenceFacts[] | null, entries: readonly VersionTimelineEntry[] | null, visibility: 'all' | 'finalized') {
  const common = {
    id: facts.id, status: facts.status, ...contentRecord(facts),
    // Somente substituições por conferências CONCLUÍDAS (rascunhos nunca aparecem como relação).
    supersededBy: all ? all.filter((c) => c.status === 'finalized' && c.supersedes.includes(facts.id)).map((c) => c.id).sort() : [],
    revalidation: isFinalized(facts) && entries ? revalidateConference(facts, entries) : null,
    createdBy: snap.get('createdBy'),
    finalizedBy: snap.get('finalizedBy') ?? null, finalizedAt: isoOf(snap.get('finalizedAt')),
  }
  // DEC-AUD-M01-012/B: a modalidade financeira não recebe metadados do histórico de rascunho
  // (revisão de edição, início e últimas atualizações do rascunho).
  if (visibility === 'finalized') return common
  return {
    ...common, revision: snap.get('revision'), createdAt: isoOf(snap.get('createdAt')),
    updatedBy: snap.get('updatedBy'), updatedAt: isoOf(snap.get('updatedAt')),
  }
}

async function context(tx: Transaction, db: Firestore, uid: string, oscId: string, partnershipId: string) {
  const [o, m, p] = await tx.getAll(db.doc('oscs/' + oscId), db.doc('oscs/' + oscId + '/members/' + uid), db.doc('oscs/' + oscId + '/partnerships/' + partnershipId))
  const ctx: AuthorizationContext = { uid, oscId, organization: organizationFacts(o, oscId), membership: membershipFacts(m, oscId, uid) }
  const partnership = partnershipFacts(p, oscId)
  return { ctx, partnership: partnership ? { instrument: partnership.instrument, administrativeStatus: partnership.administrativeStatus } : null }
}
const denied = (d: Extract<ConferenceDecision, { allowed: false }>) => json(403, { error: 'forbidden', reason: d.reason })

async function mutate(deps: ServerDeps, uid: string, req: Parsed): Promise<Outcome> {
  const { oscId, partnershipId, requestId } = req
  const db = deps.db
  const collection = db.collection('oscs/' + oscId + '/partnerships/' + partnershipId + '/revenuePlanConferences')
  const events = db.collection('oscs/' + oscId + '/revenueEvents')
  const conferenceId = req.action === 'create' ? conferenceIdFor(uid, requestId) : req.conferenceId
  const ref = collection.doc(conferenceId)
  return db.runTransaction(async (tx) => {
    const { ctx, partnership } = await context(tx, db, uid, oscId, partnershipId)
    const decision = decideConferenceAccess(ctx, partnership, 'manage')
    if (!decision.allowed) return denied(decision)
    const snap = await tx.get(ref)
    const chain = req.action === 'finalize' ? await readPlanChain(tx, db, oscId, partnershipId) : null
    const now = FieldValue.serverTimestamp()
    const event = (action: string, extra: Record<string, unknown> = {}) => tx.create(events.doc(), {
      action, oscId, partnershipId, conferenceId, actorUid: uid, actorAuthority: decision.authority, requestId, at: now, ...extra,
    })

    if (req.action === 'create') {
      const validation = validateConferenceContent(req.data)
      if (!validation.ok) return json(422, { error: 'invalid-conference', fields: validation.fields })
      const digest = conferenceContentDigest({ operation: 'create', content: contentRecord(validation.content) })
      if (snap.exists) {
        if (snap.get('createdBy') === uid && snap.get('creationRequestId') === requestId && snap.get('creationDigest') === digest) {
          return json(200, { ok: true, created: false, conference: { id: conferenceId } })
        }
        return json(409, { error: 'idempotency-conflict' })
      }
      tx.create(ref, {
        schemaVersion: CONFERENCE_SCHEMA_VERSION, id: conferenceId, oscId, partnershipId, status: 'draft',
        ...contentRecord(validation.content), chainSnapshot: null, chainDigest: null, revision: 1,
        createdAt: now, createdBy: uid, creationRequestId: requestId, creationDigest: digest,
        updatedAt: now, updatedBy: uid, lastUpdateRequestId: null, lastUpdateDigest: null,
        finalizedAt: null, finalizedBy: null, finalizeRequestId: null,
      })
      event('revenue-plan-conference-created', { workPlanId: validation.content.workPlanId })
      return json(201, { ok: true, created: true, conference: { id: conferenceId, revision: 1 } })
    }

    if (!snap.exists) return json(404, { error: 'not-found' })
    const facts = conferenceFacts(snap, oscId, partnershipId)
    if (!facts || !isRevision(snap.get('revision'))) return json(409, { error: 'invalid-state' })
    const revision = snap.get('revision') as number

    if (req.action === 'update') {
      const validation = validateConferenceContent(req.data)
      if (!validation.ok) return json(422, { error: 'invalid-conference', fields: validation.fields })
      const digest = conferenceContentDigest({ operation: 'update', expectedRevision: req.expectedRevision, content: contentRecord(validation.content) })
      if (snap.get('lastUpdateRequestId') === requestId && snap.get('updatedBy') === uid) {
        return snap.get('lastUpdateDigest') === digest
          ? json(200, { ok: true, updated: false, conference: { id: conferenceId, revision } })
          : json(409, { error: 'idempotency-conflict' })
      }
      if (facts.status !== 'draft') return json(409, { error: 'conference-finalized' })
      if (revision !== req.expectedRevision) return json(409, { error: 'stale', revision })
      tx.update(ref, { ...contentRecord(validation.content), revision: revision + 1, updatedAt: now, updatedBy: uid, lastUpdateRequestId: requestId, lastUpdateDigest: digest })
      event('revenue-plan-conference-updated', { workPlanId: validation.content.workPlanId, revision: revision + 1 })
      return json(200, { ok: true, updated: true, conference: { id: conferenceId, revision: revision + 1 } })
    }

    // finalize
    if (facts.status === 'finalized') {
      return snap.get('finalizeRequestId') === requestId && snap.get('finalizedBy') === uid
        ? json(200, { ok: true, finalized: false, conference: { id: conferenceId, revision } })
        : json(409, { error: 'conference-finalized' })
    }
    if (revision !== req.expectedRevision) return json(409, { error: 'stale', revision })
    if (!chain?.entries) return json(409, { error: 'invalid-plan-state' })
    if (!chain.conferences) return json(409, { error: 'invalid-conference-state' })
    const check = checkConferenceFinalization(facts, chain.conferences, chain.entries)
    if (!check.ok) {
      if (check.reason === 'incomplete') return json(422, { error: 'invalid-conference', fields: check.fields ?? {} })
      return json(409, { error: check.reason, ...(check.conflictingIds ? { conflictingIds: check.conflictingIds } : {}) })
    }
    const snapshot = check.conference.chainSnapshot.map((c) => ({ ...c }))
    tx.update(ref, {
      status: 'finalized', chainSnapshot: snapshot, chainDigest: chainDigest(snapshot), revision: revision + 1,
      finalizedAt: now, finalizedBy: uid, finalizeRequestId: requestId, updatedAt: now, updatedBy: uid,
    })
    event('revenue-plan-conference-finalized', {
      workPlanId: check.conference.workPlanId, periodStart: check.conference.periodStart, periodEnd: check.conference.periodEnd,
      supersedes: [...check.conference.supersedes], chainDigest: chainDigest(snapshot),
    })
    for (const old of check.conference.supersedes) {
      event('revenue-plan-conference-superseded', { supersededConferenceId: old, supersededByConferenceId: conferenceId })
    }
    return json(200, { ok: true, finalized: true, conference: { id: conferenceId, revision: revision + 1 } })
  })
}

async function consult(deps: ServerDeps, uid: string, query: URLSearchParams): Promise<Outcome> {
  const names = Array.from(query.keys())
  if (names.some((k) => query.getAll(k).length !== 1 || !['oscId', 'partnershipId', 'conferenceId'].includes(k))) return json(400, { error: 'invalid-request' })
  const oscId = query.get('oscId'), partnershipId = query.get('partnershipId'), conferenceId = query.get('conferenceId')
  if (!oscId || !partnershipId || !ID.test(oscId) || !ID.test(partnershipId) || (conferenceId !== null && !CONFERENCE_ID_PATTERN.test(conferenceId))) {
    return json(400, { error: 'invalid-request' })
  }
  const db = deps.db
  return db.runTransaction(async (tx) => {
    const { ctx, partnership } = await context(tx, db, uid, oscId, partnershipId)
    const decision = decideConferenceAccess(ctx, partnership, 'consult')
    if (!decision.allowed) return denied(decision)
    const chain = await readPlanChain(tx, db, oscId, partnershipId)
    // DEC-AUD-M01-012/B: filtragem NO SERVIDOR antes de qualquer leitura de conteúdo; para `financial.view`,
    // um rascunho é indistinguível de um identificador inexistente (mesmo 404, sem conteúdo nem metadados).
    const docs = decision.visibility === 'all' ? chain.conferenceDocs : chain.conferenceDocs.filter((d) => d.get('status') === 'finalized')
    const selected = conferenceId === null ? docs : docs.filter((d) => d.id === conferenceId)
    if (conferenceId !== null && selected.length === 0) return json(404, { error: 'not-found' })
    const items = []
    for (const snap of selected.sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const facts = conferenceFacts(snap, oscId, partnershipId)
      if (!facts) return json(409, { error: 'invalid-state' })
      items.push(view(snap, facts, chain.conferences, chain.entries, decision.visibility))
    }
    return conferenceId === null ? json(200, { ok: true, items }) : json(200, { ok: true, conference: items[0] })
  }, { readOnly: true })
}

const ABORTED = new Set<unknown>([10, 'aborted', 'ABORTED'])
/** AUD-M01-003: somente ABORTED (gRPC 10 e formas textuais) vira 409; falhas internas seguem como 500. */
export const isAbortedError = (e: unknown): boolean => object(e) && ABORTED.has(e.code)

export async function handleRevenuePlanConferencesRequest(request: ApiRequest, deps: ServerDeps | null): Promise<ApiResponse> {
  if (!deps) return json(503, { error: 'not-configured' })
  if (request.method !== 'GET' && request.method !== 'POST') return json(405, { error: 'method-not-allowed' })
  const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(request.authorization ?? '')?.[1]
  if (!token) return json(401, { error: 'invalid-token' })
  let uid: string
  try { uid = (await deps.verifyIdToken(token)).uid } catch (e) { return json(401, { error: authErrorCode(e) }) }
  try {
    if (request.method === 'GET') return await consult(deps, uid, request.query)
    const parsed = parseConferenceBody(request.rawBody)
    return parsed ? await mutate(deps, uid, parsed) : json(400, { error: 'invalid-request' })
  } catch (e) {
    if (isAbortedError(e)) return json(409, { error: 'conflict' })
    const code = object(e) && (typeof e.code === 'string' || typeof e.code === 'number') ? String(e.code) : 'unknown'
    console.error('[osc-revenue-plan-conferences] erro de servidor (' + code + ')')
    return json(500, { error: 'internal' })
  }
}
