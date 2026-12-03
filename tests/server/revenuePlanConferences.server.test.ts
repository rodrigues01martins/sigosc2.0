/**
 * DEV-R02-M01-P01-C01 — conferências administrativas + receitas com versão indeterminada.
 * Integração real Admin SDK + emuladores (npm run test:server); projeto fictício demo-*.
 */
import { before, beforeEach, after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteApp, getApps } from 'firebase-admin/app'
import { getServerDeps, resetServerDepsForTests } from '../../api/_lib/serverDeps.ts'
import { handleRevenuesRequest } from '../../api/_lib/revenuesService.ts'
import { handleRevenuePlanConferencesRequest, isAbortedError } from '../../api/_lib/revenuePlanConferencesService.ts'
import { revenuePayloadDigest, revenueRequestKey } from '../../api/_lib/revenueIdempotency.ts'
import type { ServerDeps } from '../../api/_lib/permissionsService.ts'

const project = process.env.GCLOUD_PROJECT ?? 'demo-sigosc-server'
process.env.GCLOUD_PROJECT = project
const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Emuladores ausentes: npm run test:server')
let deps: ServerDeps
const today = '2026-12-03'
const P = 'oscs/oscA/partnerships/p1'
type Body = Record<string, unknown>
const as = (uid: string) => ({ ...deps, verifyIdToken: async () => ({ uid }) })
const conf = (uid: string, body: Body) =>
  handleRevenuePlanConferencesRequest({ method: 'POST', authorization: 'Bearer t', query: new URLSearchParams(), rawBody: JSON.stringify(body) }, as(uid))
const confGet = (uid: string, q: string) =>
  handleRevenuePlanConferencesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams(q), rawBody: '' }, as(uid))
const revenue = (uid: string, requestId: string, data: Body, partnershipId = 'p1', oscId = 'oscA') =>
  handleRevenuesRequest({ method: 'POST', authorization: 'Bearer t', query: new URLSearchParams(), rawBody: JSON.stringify({ oscId, partnershipId, requestId, data }) }, as(uid), { today })
const revenueGet = (uid: string, q: string) =>
  handleRevenuesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams(q), rawBody: '' }, as(uid), { today, cursorSecret: 'x'.repeat(40), nowSeconds: 1780000000 })

const content = (extra: Body = {}): Body => ({
  workPlanId: 'v2', periodStart: '2026-03-01', periodEnd: '2026-06-30',
  documentaryStatus: 'Termo aditivo nº 1 assinado sem data de efeitos declarada',
  justification: 'Conferência do processo administrativo: efeitos desde a assinatura',
  documentReference: 'Processo SEI 0001/2026, documento 42', ...extra,
})
const create = (requestId: string, data: Body = content(), uid = 'admin', partnershipId = 'p1', oscId = 'oscA') =>
  conf(uid, { action: 'create', oscId, partnershipId, requestId, data })
const finalize = (conferenceId: string, requestId: string, expectedRevision = 1, uid = 'admin', partnershipId = 'p1') =>
  conf(uid, { action: 'finalize', oscId: 'oscA', partnershipId, conferenceId, requestId, expectedRevision })
async function finalized(requestId: string, data: Body = content(), partnershipId = 'p1') {
  const c = await create(requestId, data, 'admin', partnershipId)
  assert.equal(c.status, 201, JSON.stringify(c))
  const id = (c.body.conference as { id: string }).id
  const f = await finalize(id, requestId + '-f', 1, 'admin', partnershipId)
  assert.equal(f.status, 200, JSON.stringify(f))
  return id
}
const rev = (extra: Body = {}): Body => ({ categoryId: 'public-transfer', amountCents: 150000, receivedOn: '2026-04-10', ...extra })
const events = async (action: string) => (await deps.db.collection('oscs/oscA/revenueEvents').where('action', '==', action).get()).docs.map((d) => d.data())

const member = (uid: string, oscId: string, extra: Body = {}) => ({ uid, oscId, status: 'active', canManagePermissions: false, permissions: [], ...extra })
const partnership = (oscId: string) => ({ oscId, instrument: 'termo-colaboracao', administrativeStatus: 'em-execucao', formalizationDate: '2026-01-01', termStart: '2026-01-01', termEnd: '2027-12-31' })
const period = { executionStart: { state: 'informed', value: '2026-02-01' }, executionEnd: { state: 'informed', value: '2026-12-01' } }
const plan = (oscId: string, partnershipId: string, id: string, extra: Body = {}) => ({ id, oscId, partnershipId, registrationStatus: 'finalized', values: period, ...extra })

async function seed() {
  await fetch('http://' + host + '/emulator/v1/projects/' + project + '/databases/(default)/documents', { method: 'DELETE' })
  const b = deps.db.batch()
  for (const osc of ['oscA', 'oscB']) {
    b.set(deps.db.doc('oscs/' + osc), { id: osc, registrationStatus: 'active', commercialStatus: 'active', administratorUid: osc === 'oscA' ? 'admin' : 'adminB' })
    for (const p of ['p1', 'p2']) {
      b.set(deps.db.doc(`oscs/${osc}/partnerships/${p}`), partnership(osc))
      // Original substituída por v2 ATIVA sem data de efeitos → versão indeterminada (effective-date-not-informed).
      b.set(deps.db.doc(`oscs/${osc}/partnerships/${p}/workPlans/original`), plan(osc, p, 'original', { origin: { sequence: 1 }, activation: { status: 'superseded' } }))
      b.set(deps.db.doc(`oscs/${osc}/partnerships/${p}/workPlans/v2`), plan(osc, p, 'v2', { origin: { sequence: 2, previousWorkPlanId: 'original' }, activation: { status: 'active' }, formalAct: { type: 'termo-aditivo', actDate: '2026-02-15', effectiveDate: null } }))
    }
  }
  b.set(deps.db.doc('oscs/oscA/members/admin'), member('admin', 'oscA'))
  b.set(deps.db.doc('oscs/oscA/members/writer'), member('writer', 'oscA', { permissions: ['financial.edit', 'financial.view'] }))
  b.set(deps.db.doc('oscs/oscA/members/delegate'), member('delegate', 'oscA', { canManagePermissions: true, permissions: ['financial.edit'] }))
  b.set(deps.db.doc('oscs/oscA/members/former'), member('former', 'oscA', { status: 'inactive' }))
  b.set(deps.db.doc('oscs/oscB/members/adminB'), member('adminB', 'oscB'))
  b.set(deps.db.doc('oscs/oscB/members/writer'), member('writer', 'oscB', { permissions: ['financial.edit', 'financial.view'] }))
  await b.commit()
}
before(() => { const r = getServerDeps(); assert.ok(r); deps = r })
beforeEach(seed)
after(async () => { resetServerDepsForTests(); for (const app of getApps().filter((x) => x.name === 'sigosc-server')) await deleteApp(app) })

describe('Conferências — ciclo de vida e autorização (DEC-AUD-M01-002, 003, 009, 010)', () => {
  test('C01-S01 administrador cria e edita rascunho incompleto; reenvio idempotente; divergência conflita', async () => {
    const c = await create('conf-req-01', { justification: 'Rascunho inicial' })
    assert.equal(c.status, 201, JSON.stringify(c))
    const id = (c.body.conference as { id: string }).id
    assert.match(id, /^rpc_[0-9a-f]{64}$/)
    assert.equal((await create('conf-req-01', { justification: 'Rascunho inicial' })).status, 200)
    assert.equal((await create('conf-req-01', { justification: 'Outro texto' })).body.error, 'idempotency-conflict')
    const upd = { action: 'update', oscId: 'oscA', partnershipId: 'p1', conferenceId: id, requestId: 'conf-upd-01', expectedRevision: 1, data: content() }
    assert.equal((await conf('admin', upd)).status, 200)
    assert.equal((await conf('admin', upd)).body.updated, false)
    assert.equal((await conf('admin', { ...upd, requestId: 'conf-upd-02' })).body.error, 'stale')
    const stored = await deps.db.doc(P + '/revenuePlanConferences/' + id).get()
    assert.equal(stored.get('status'), 'draft')
    assert.equal(stored.get('revision'), 2)
    assert.equal(stored.get('createdBy'), 'admin')
    assert.equal((await events('revenue-plan-conference-created')).length, 1)
    assert.equal((await events('revenue-plan-conference-updated')).length, 1)
    const g = await confGet('admin', 'oscId=oscA&partnershipId=p1&conferenceId=' + id)
    assert.equal(g.status, 200)
    assert.equal((g.body.conference as Body).documentReference, 'Processo SEI 0001/2026, documento 42')
  })

  test('C01-S02 tentativas não autorizadas: financial.edit, delegado, inativo, estranho, outra OSC, suspensão, perda de competência', async () => {
    for (const uid of ['writer', 'delegate', 'former', 'stranger', 'adminB']) {
      const r = await create('conf-deny-01', content(), uid)
      assert.equal(r.status, 403, uid + JSON.stringify(r))
      // C02 (DEC-AUD-M01-012/B): `writer` possui financial.view → consulta permitida (somente concluídas);
      // a recusa de gerenciamento acima permanece para todos.
      assert.equal((await confGet(uid, 'oscId=oscA&partnershipId=p1')).status, uid === 'writer' ? 200 : 403, uid)
    }
    const id = ((await create('conf-req-02')).body.conference as { id: string }).id
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'suspended' })
    assert.equal((await finalize(id, 'conf-fin-02')).body.reason, 'commercial-suspension')
    assert.equal((await confGet('admin', 'oscId=oscA&partnershipId=p1')).status, 200)
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'active', administratorUid: 'writer' })
    assert.equal((await finalize(id, 'conf-fin-02')).body.reason, 'not-administrator')
    assert.equal((await deps.db.collection(P + '/revenuePlanConferences').where('status', '==', 'finalized').get()).size, 0)
  })

  test('C01-S03 conclusão explícita, validação completa e imutabilidade', async () => {
    const id = ((await create('conf-req-03', { workPlanId: 'v2' })).body.conference as { id: string }).id
    const incomplete = await finalize(id, 'conf-fin-03')
    assert.equal(incomplete.status, 422)
    assert.deepEqual(Object.keys(incomplete.body.fields as Body).sort(), ['documentReference', 'documentaryStatus', 'justification', 'periodEnd', 'periodStart'])
    await conf('admin', { action: 'update', oscId: 'oscA', partnershipId: 'p1', conferenceId: id, requestId: 'conf-upd-03', expectedRevision: 1, data: content() })
    assert.equal((await finalize(id, 'conf-fin-03b', 1)).body.error, 'stale')
    const ok = await finalize(id, 'conf-fin-03c', 2)
    assert.equal(ok.status, 200, JSON.stringify(ok))
    assert.equal((await finalize(id, 'conf-fin-03c', 2)).body.finalized, false)
    assert.equal((await finalize(id, 'conf-fin-03d', 3)).body.error, 'conference-finalized')
    const edit = await conf('admin', { action: 'update', oscId: 'oscA', partnershipId: 'p1', conferenceId: id, requestId: 'conf-upd-03x', expectedRevision: 3, data: content({ workPlanId: 'original' }) })
    assert.equal(edit.body.error, 'conference-finalized')
    const stored = await deps.db.doc(P + '/revenuePlanConferences/' + id).get()
    assert.equal(stored.get('workPlanId'), 'v2')
    assert.deepEqual((stored.get('chainSnapshot') as Body[]).map((c) => c.id), ['original', 'v2'])
    assert.equal(stored.get('finalizedBy'), 'admin')
    const ev = await events('revenue-plan-conference-finalized')
    assert.equal(ev.length, 1)
    assert.equal(ev[0]?.workPlanId, 'v2')
    assert.equal(ev[0]?.actorAuthority, 'administrator')
  })

  test('C01-S04 conclusão recusa versão inexistente ou em cadastramento', async () => {
    await deps.db.doc(P + '/workPlans/v3').set(plan('oscA', 'p1', 'v3', { registrationStatus: 'in-registration', origin: { sequence: 3 } }))
    for (const [n, w] of [['a', 'v3'], ['b', 'v9']] as const) {
      const id = ((await create('conf-req-04' + n, content({ workPlanId: w }))).body.conference as { id: string }).id
      assert.equal((await finalize(id, 'conf-fin-04' + n)).body.error, 'version-not-finalized')
    }
  })
})

describe('Receitas com versão indeterminada (DEC-AUD-M01-001, 004, 005, 006)', () => {
  test('C01-S05 indeterminada sem conferência e com rascunho → bloqueada; sem escrita', async () => {
    const r = await revenue('writer', 'rev-req-0501', rev())
    assert.equal(r.status, 409)
    assert.deepEqual(r.body, { error: 'plan-version-indeterminate', reason: 'effective-date-not-informed', conference: 'conference-required' })
    await create('conf-req-05')
    assert.equal((await revenue('writer', 'rev-req-0502', rev())).body.conference, 'conference-required')
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 0)
    assert.equal((await deps.db.collection(P + '/revenueRequests').get()).size, 0)
  })

  test('C01-S06 conferência válida: receita registra referência; eventos completos; reenvio preservado', async () => {
    const id = await finalized('conf-req-06')
    const r = await revenue('writer', 'rev-req-0601', rev())
    assert.equal(r.status, 201, JSON.stringify(r))
    const revenueId = (r.body.revenue as { id: string }).id
    const stored = await deps.db.doc(P + '/revenues/' + revenueId).get()
    assert.equal(stored.get('schemaVersion'), 2)
    assert.deepEqual(stored.get('planReference'), { workPlanId: 'v2', basis: 'conference', conferenceIds: [id] })
    const [ev] = await events('revenue-created')
    assert.equal(ev?.referenceWorkPlanId, 'v2')
    assert.equal(ev?.planBasis, 'conference')
    assert.deepEqual(ev?.conferenceIds, [id])
    for (const k of ['oscId', 'partnershipId', 'revenueId', 'actorUid', 'actorAuthority', 'requestId', 'at']) assert.ok(ev?.[k] !== undefined, k)
    const view = await revenueGet('writer', 'oscId=oscA&partnershipId=p1&revenueId=' + revenueId)
    assert.deepEqual((view.body.revenue as Body).planReference, { workPlanId: 'v2', basis: 'conference', conferenceIds: [id] })
    // Fora do intervalo: continua bloqueada.
    assert.equal((await revenue('writer', 'rev-req-0602', rev({ receivedOn: '2026-07-01' }))).status, 409)
    // Mudança posterior do Plano não invalida o reenvio confirmado; referência usada é preservada.
    await deps.db.doc(P + '/workPlans/v2').update({ 'formalAct.effectiveDate': '2026-03-05' })
    const replay = await revenue('writer', 'rev-req-0601', rev())
    assert.equal(replay.status, 200, JSON.stringify(replay))
    assert.deepEqual((await deps.db.doc(P + '/revenues/' + revenueId).get()).get('planReference'), { workPlanId: 'v2', basis: 'conference', conferenceIds: [id] })
    // Revogação bloqueia o reenvio.
    await deps.db.doc('oscs/oscA/members/writer').update({ permissions: ['financial.view'] })
    assert.equal((await revenue('writer', 'rev-req-0601', rev())).status, 403)
  })

  test('C01-S07 versão determinável não consulta conferências (uso somente na indeterminação real)', async () => {
    await finalized('conf-req-07', content({ workPlanId: 'original' }))
    await deps.db.doc(P + '/workPlans/v2').update({ 'formalAct.effectiveDate': '2026-03-01' })
    const r = await revenue('writer', 'rev-req-0701', rev())
    assert.equal(r.status, 201, JSON.stringify(r))
    const [doc] = (await deps.db.collection(P + '/revenues').get()).docs
    assert.deepEqual(doc?.get('planReference'), { workPlanId: 'v2', basis: 'effective-date', conferenceIds: [] })
  })

  test('C01-S08 alteração documental posterior: revalidação indeterminada ou não aplicável bloqueia', async () => {
    await finalized('conf-req-08')
    // v3 finalizada e ativa com efeitos DENTRO do intervalo conferido; v2 substituída.
    await deps.db.doc(P + '/workPlans/v2').update({ 'activation.status': 'superseded' })
    await deps.db.doc(P + '/workPlans/v3').set(plan('oscA', 'p1', 'v3', { origin: { sequence: 3, previousWorkPlanId: 'v2' }, activation: { status: 'active' }, formalAct: { type: 'termo-aditivo', actDate: '2026-05-01', effectiveDate: '2026-05-01' } }))
    const r = await revenue('writer', 'rev-req-0801', rev())
    assert.deepEqual(r.body, { error: 'plan-version-indeterminate', reason: 'effective-date-not-informed', conference: 'conference-indeterminate' })
    // v3 com efeitos posteriores ao intervalo: conferência volta a ser aplicável (sucessão normal).
    await deps.db.doc(P + '/workPlans/v3').update({ 'formalAct.effectiveDate': '2026-09-01' })
    assert.equal((await revenue('writer', 'rev-req-0802', rev())).status, 201)
    // Versão conferida deixa de estar finalizada (estado anômalo) → não aplicável.
    await deps.db.doc(P + '/workPlans/v2').update({ registrationStatus: 'in-registration' })
    assert.equal((await revenue('writer', 'rev-req-0803', rev({ receivedOn: '2026-04-11' }))).status, 409)
  })
})

describe('Substituição e conflitos (DEC-AUD-M01-007 e 008)', () => {
  test('C01-S09 substituição total e parcial preserva conferências e receitas anteriores', async () => {
    const old = await finalized('conf-req-09a', content({ workPlanId: 'original' }))
    const r1 = await revenue('writer', 'rev-req-0901', rev())
    assert.equal(r1.status, 201)
    const partial = await finalized('conf-req-09b', content({ supersedes: [old], periodStart: '2026-05-01', justification: 'Revisão: a partir de maio, v2' }))
    const supEv = await events('revenue-plan-conference-superseded')
    assert.equal(supEv.length, 1)
    assert.equal(supEv[0]?.supersededConferenceId, old)
    assert.equal(supEv[0]?.supersededByConferenceId, partial)
    const oldDoc = await deps.db.doc(P + '/revenuePlanConferences/' + old).get()
    assert.equal(oldDoc.get('status'), 'finalized')
    assert.equal(oldDoc.get('revision'), 2)
    // Abril: continua a antiga; maio: a nova.
    const april = await revenue('writer', 'rev-req-0902', rev({ receivedOn: '2026-04-20' }))
    const may = await revenue('writer', 'rev-req-0903', rev({ receivedOn: '2026-05-20' }))
    const ref = async (r: Awaited<ReturnType<typeof revenue>>) => (await deps.db.doc(P + '/revenues/' + (r.body.revenue as { id: string }).id).get()).get('planReference')
    assert.deepEqual(await ref(april), { workPlanId: 'original', basis: 'conference', conferenceIds: [old] })
    assert.deepEqual(await ref(may), { workPlanId: 'v2', basis: 'conference', conferenceIds: [partial] })
    // Receita anterior mantém o vínculo original.
    assert.deepEqual(await ref(r1), { workPlanId: 'original', basis: 'conference', conferenceIds: [old] })
    const list = await confGet('admin', 'oscId=oscA&partnershipId=p1')
    const oldView = (list.body.items as Body[]).find((x) => x.id === old)
    assert.deepEqual(oldView?.supersededBy, [partial])
  })

  test('C01-S10 conflito na conclusão e substituição inválida (outra parceria, rascunho)', async () => {
    const a = await finalized('conf-req-10a', content({ workPlanId: 'original' }))
    const b = ((await create('conf-req-10b', content({ periodStart: '2026-06-01', periodEnd: '2026-08-31' }))).body.conference as { id: string }).id
    const r = await finalize(b, 'conf-fin-10b')
    assert.deepEqual(r.body, { error: 'conference-conflict', conflictingIds: [a] })
    const otherP = await finalized('conf-req-10c', content(), 'p2')
    const c = ((await create('conf-req-10d', content({ supersedes: [otherP] }))).body.conference as { id: string }).id
    assert.equal((await finalize(c, 'conf-fin-10d')).body.error, 'supersede-invalid')
    const d = ((await create('conf-req-10e', content({ supersedes: [b] }))).body.conference as { id: string }).id
    assert.equal((await finalize(d, 'conf-fin-10e')).body.error, 'supersede-invalid')
  })

  test('C01-S11 concorrência: conclusões conflitantes simultâneas → no máximo uma finalizada', async () => {
    const ids: string[] = []
    for (const [n, w] of [['a', 'v2'], ['b', 'original'], ['c', 'v2'], ['d', 'original']] as const) {
      ids.push(((await create('conf-req-11' + n, content({ workPlanId: w }))).body.conference as { id: string }).id)
    }
    const results = await Promise.all(ids.map((id, i) => finalize(id, 'conf-fin-11' + i)))
    const done = (await deps.db.collection(P + '/revenuePlanConferences').where('status', '==', 'finalized').get()).docs
    assert.ok(done.length >= 1, JSON.stringify(results))
    assert.equal(new Set(done.map((d) => d.get('workPlanId'))).size, 1, JSON.stringify(results))
    for (const r of results) assert.ok([200, 409].includes(r.status), JSON.stringify(r))
    assert.equal((await revenue('writer', 'rev-req-1101', rev())).status, 201)
  })

  test('C01-S12 concorrência receita × conclusão: ambas serializadas, sem estado intermediário', async () => {
    const id = ((await create('conf-req-12')).body.conference as { id: string }).id
    const [r, f] = await Promise.all([revenue('writer', 'rev-req-1201', rev()), finalize(id, 'conf-fin-12')])
    assert.equal(f.status, 200)
    assert.ok([201, 409].includes(r.status), JSON.stringify(r))
    if (r.status === 201) assert.deepEqual((await deps.db.collection(P + '/revenues').get()).docs[0]?.get('planReference').conferenceIds, [id])
  })
})

describe('Isolamento, segurança e compatibilidade', () => {
  test('C01-S13 isolamento entre OSCs e parcerias; conferência adulterada falha fechada', async () => {
    await finalized('conf-req-13', content(), 'p2')
    assert.equal((await revenue('writer', 'rev-req-1301', rev())).body.conference, 'conference-required')
    // Conferência da OSC B não alcança a OSC A, nem o administrador de B lê A.
    assert.equal((await confGet('adminB', 'oscId=oscA&partnershipId=p1')).status, 403)
    // Documento com vínculo divergente gravado no caminho da OSC A → estado inválido, nunca usado.
    const p2 = (await deps.db.collection('oscs/oscA/partnerships/p2/revenuePlanConferences').get()).docs[0]
    assert.ok(p2)
    await deps.db.doc(P + '/revenuePlanConferences/' + p2.id).set({ ...p2.data(), partnershipId: 'p2' })
    assert.equal((await revenue('writer', 'rev-req-1302', rev())).body.error, 'invalid-conference-state')
    // Cadeia capturada adulterada (digest divergente) → estado inválido.
    await deps.db.doc(P + '/revenuePlanConferences/' + p2.id).set({ ...p2.data(), partnershipId: 'p1', chainSnapshot: [] })
    assert.equal((await revenue('writer', 'rev-req-1303', rev())).body.error, 'invalid-conference-state')
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 0)
  })

  test('C01-S14 compatibilidade histórica: marcador v1 e receita schema 1 sem migração', async () => {
    // Plano determinável (original sem alterações), como no incremento anterior.
    await deps.db.doc(P + '/workPlans/v2').delete()
    await deps.db.doc(P + '/workPlans/original').update({ activation: null })
    const legacy = { categoryId: 'public-transfer', amountCents: 100000, receivedOn: '2026-11-30', description: '', exceptionJustification: null, planningLink: null, bankAccountId: null, receiptDocumentRef: null } as const
    const key = revenueRequestKey('writer', 'legacy-req-01')
    await deps.db.doc(P + '/revenues/legacyRev').set({ schemaVersion: 1, id: 'legacyRev', oscId: 'oscA', partnershipId: 'p1', ...legacy, netAmountCents: 100000, allocatedReturnsCents: 0, createdAt: new Date(), createdBy: 'writer' })
    await deps.db.doc(P + '/revenueRequests/' + key).set({ schemaVersion: 1, operation: 'revenue.create', actorUid: 'writer', requestId: 'legacy-req-01', payloadDigest: revenuePayloadDigest(legacy), revenueId: 'legacyRev', result: 'created', createdAt: new Date() })
    const replay = await revenue('writer', 'legacy-req-01', { categoryId: 'public-transfer', amountCents: 100000, receivedOn: '2026-11-30', description: '   ' })
    assert.equal(replay.status, 200, JSON.stringify(replay))
    assert.equal((await revenue('writer', 'legacy-req-01', { categoryId: 'public-transfer', amountCents: 100001, receivedOn: '2026-11-30', description: '   ' })).body.error, 'idempotency-conflict')
    const v = await revenueGet('writer', 'oscId=oscA&partnershipId=p1&revenueId=legacyRev')
    assert.equal(v.status, 200)
    assert.equal((v.body.revenue as Body).planReference, null)
    const list = await revenueGet('writer', 'oscId=oscA&partnershipId=p1')
    assert.equal(list.status, 200)
    // Protocolo v2: reenvio NFD ≡ NFC; espaços → null.
    const created = await revenue('writer', 'new-req-0001', { ...rev({ receivedOn: '2026-11-29' }), description: 'Repasse Café ' })
    assert.equal(created.status, 201, JSON.stringify(created))
    assert.equal((await revenue('writer', 'new-req-0001', { ...rev({ receivedOn: '2026-11-29' }), description: 'Repasse Café' })).status, 200)
    const marker = (await deps.db.collection(P + '/revenueRequests').where('requestId', '==', 'new-req-0001').get()).docs[0]
    assert.equal(marker?.get('payloadProtocol'), 2)
    // Protocolo desconhecido → estado inválido, sem duplicar.
    await marker?.ref.update({ payloadProtocol: 99 })
    assert.equal((await revenue('writer', 'new-req-0001', { ...rev({ receivedOn: '2026-11-29' }), description: 'Repasse Café' })).body.error, 'invalid-state')
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 2)
  })

  test('C01-S15 AUD-M01-003: somente ABORTED vira 409; falha interna segue 500', async () => {
    for (const code of [10, 'aborted', 'ABORTED']) assert.equal(isAbortedError({ code }), true)
    for (const code of [13, 'internal', 'INTERNAL', 4, undefined]) assert.equal(isAbortedError({ code }), false)
    const failing = (code: unknown) => ({ ...as('writer'), db: new Proxy(deps.db, {
      get: (target, key) => {
        if (key === 'runTransaction') return async () => { throw Object.assign(new Error('x'), { code }) }
        const value: unknown = Reflect.get(target, key)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) })
    const body = JSON.stringify({ oscId: 'oscA', partnershipId: 'p1', requestId: 'rev-req-1501', data: rev() })
    const call = (code: unknown) => handleRevenuesRequest({ method: 'POST', authorization: 'Bearer t', query: new URLSearchParams(), rawBody: body }, failing(code), { today })
    assert.deepEqual((await call(10)).body, { error: 'conflict' })
    assert.deepEqual((await call('ABORTED')).body, { error: 'conflict' })
    assert.equal((await call(13)).status, 500)
    assert.equal((await call('internal')).status, 500)
    const confCall = (code: unknown) => handleRevenuePlanConferencesRequest({ method: 'POST', authorization: 'Bearer t', query: new URLSearchParams(), rawBody: JSON.stringify({ action: 'create', oscId: 'oscA', partnershipId: 'p1', requestId: 'conf-req-15', data: {} }) }, failing(code))
    assert.equal((await confCall(10)).status, 409)
    assert.equal((await confCall(13)).status, 500)
  })

  test('C01-S16 AUD-M01-004: original sem origin.sequence alinhada ao módulo de Planos; demais estados falham fechados', async () => {
    await deps.db.doc(P + '/workPlans/v2').delete()
    await deps.db.doc(P + '/workPlans/original').set(plan('oscA', 'p1', 'original'))
    const ok = await revenue('writer', 'rev-req-1601', rev())
    assert.equal(ok.status, 201, JSON.stringify(ok))
    await deps.db.doc(P + '/workPlans/v2').set(plan('oscA', 'p1', 'v2', { registrationStatus: 'in-registration' }))
    assert.equal((await revenue('writer', 'rev-req-1602', rev())).body.error, 'invalid-plan-state')
    await deps.db.doc(P + '/workPlans/v2').set(plan('oscA', 'p1', 'v2', { origin: { sequence: 2 }, registrationStatus: 'desconhecido' }))
    assert.equal((await revenue('writer', 'rev-req-1603', rev())).body.error, 'invalid-plan-state')
    await deps.db.doc(P + '/workPlans/v2').set(plan('oscA', 'p1', 'v2', { origin: { sequence: 2 }, registrationStatus: 'finalized', activation: { status: 'active' }, formalAct: { effectiveDate: '2026-02-31' } }))
    assert.equal((await revenue('writer', 'rev-req-1604', rev())).body.error, 'invalid-plan-state')
  })

  test('C01-S17 AUD-M01-008 e M1: data validada antes da versão; textos adversariais', async () => {
    for (const receivedOn of ['2026-02-30', 20260410, '2026-4-10', null]) {
      const r = await revenue('writer', 'rev-req-1701', rev({ receivedOn }))
      assert.equal(r.status, 422, JSON.stringify(r))
      assert.equal((r.body.fields as Body).receivedOn, 'invalid-date')
    }
    assert.equal(((await revenue('writer', 'rev-req-1702', rev({ receivedOn: '2026-12-04' }))).body.fields as Body).receivedOn, 'in-future')
    assert.equal((await revenue('writer', 'rev-req-1703', rev({ description: 'a\nb' }))).status, 422)
    const id = await finalized('conf-req-17')
    const ws = await revenue('writer', 'rev-req-1704', rev({ description: '   ' }))
    assert.equal(ws.status, 201)
    const doc = await deps.db.doc(P + '/revenues/' + (ws.body.revenue as { id: string }).id).get()
    assert.equal(doc.get('description'), null)
    assert.deepEqual(doc.get('planReference').conferenceIds, [id])
  })

  test('C01-S18 adversarial I2: payloads divergentes concorrentes com o mesmo requestId', async () => {
    await finalized('conf-req-18')
    const results = await Promise.all([1, 2, 3, 4].map((n) => revenue('writer', 'rev-req-1801', rev({ amountCents: 1000 * n }))))
    assert.equal(results.filter((r) => r.status === 201).length, 1, JSON.stringify(results))
    assert.equal(results.filter((r) => r.status === 409).length, 3, JSON.stringify(results))
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 1)
  })

  test('C01-S19 legado pendente (V3) continua bloqueado sem conferência aplicável', async () => {
    await deps.db.doc(P + '/workPlans/v2').update({ 'activation.status': 'pending-decision' })
    await deps.db.doc(P + '/workPlans/original').update({ activation: null })
    const r = await revenue('writer', 'rev-req-1901', rev())
    assert.equal(r.body.reason, 'legacy-pending')
    assert.equal(r.body.conference, 'conference-required')
  })
})

// ===========================================================================
// DEV-R02-M01-P01-C02 — DEC-AUD-M01-011/B e DEC-AUD-M01-012/B; verificações I-07 e I-09
// ===========================================================================
const breakV2 = () => deps.db.doc(P + '/workPlans/v2').update({ registrationStatus: 'in-registration' })
const refOf = async (r: Awaited<ReturnType<typeof revenue>>) => (await deps.db.doc(P + '/revenues/' + (r.body.revenue as { id: string }).id).get()).get('planReference')

describe('C02 — DEC-AUD-M01-011/B: conferências não aplicáveis', () => {
  test('C02-R01/R05 não aplicável isolada → bloqueio por ausência de fundamento, sem escrita', async () => {
    await finalized('c2-req-r01a')
    await finalized('c2-req-r01b', content({ periodStart: '2026-04-01', periodEnd: '2026-04-30' }))
    await breakV2()
    const r = await revenue('writer', 'c2-rev-r0101', rev())
    assert.deepEqual(r.body, { error: 'plan-version-indeterminate', reason: 'inconsistent', conference: 'conference-required' })
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 0)
  })

  test('C02-R02 não aplicável + aplicável → resolve pela aplicável e referencia somente ela', async () => {
    const na = await finalized('c2-req-r02a')
    await breakV2()
    const ok = await finalized('c2-req-r02b', content({ workPlanId: 'original', justification: 'Nova conferência após reabertura da v2' }))
    const r = await revenue('writer', 'c2-rev-r0201', rev())
    assert.equal(r.status, 201, JSON.stringify(r))
    assert.deepEqual(await refOf(r), { workPlanId: 'original', basis: 'conference', conferenceIds: [ok] })
    const [ev] = await events('revenue-created')
    assert.deepEqual(ev?.conferenceIds, [ok])
    assert.ok(!(ev?.conferenceIds as string[]).includes(na))
  })

  test('C02-R03 duas aplicáveis incompatíveis (estado gravado) → conflito; nunca a mais recente', async () => {
    const a = await finalized('c2-req-r03a', content({ workPlanId: 'original' }))
    const snap = await deps.db.doc(P + '/revenuePlanConferences/' + a).get()
    const twin = 'rpc_' + 'f'.repeat(64)
    await deps.db.doc(P + '/revenuePlanConferences/' + twin).set({ ...snap.data(), id: twin, workPlanId: 'v2' })
    const r = await revenue('writer', 'c2-rev-r0301', rev())
    assert.equal(r.body.conference, 'conference-conflict')
  })

  test('C02-R04 aplicável + indeterminada relevante → bloqueio preventivo', async () => {
    await finalized('c2-req-r04a') // v2, retrato sem v3
    await deps.db.doc(P + '/workPlans/v2').update({ 'activation.status': 'superseded' })
    await deps.db.doc(P + '/workPlans/v3').set(plan('oscA', 'p1', 'v3', { origin: { sequence: 3, previousWorkPlanId: 'v2' }, activation: { status: 'active' }, formalAct: { type: 'termo-aditivo', actDate: '2026-05-01', effectiveDate: '2026-05-01' } }))
    const c = await finalized('c2-req-r04c', content({ workPlanId: 'v2', justification: 'Reconferência com v3 na cadeia' }))
    const list = await confGet('admin', 'oscId=oscA&partnershipId=p1')
    assert.deepEqual((list.body.items as Body[]).map((x) => x.revalidation).sort(), ['applicable', 'indeterminate'])
    const r = await revenue('writer', 'c2-rev-r0401', rev())
    assert.equal(r.body.conference, 'conference-indeterminate')
    // Substituindo a indeterminada, a aplicável passa a fundamentar sozinha.
    const sub = await finalized('c2-req-r04d', content({ workPlanId: 'v2', supersedes: [((list.body.items as Body[]).find((x) => x.revalidation === 'indeterminate') as Body).id as string] }))
    const ok = await revenue('writer', 'c2-rev-r0402', rev())
    assert.equal(ok.status, 201, JSON.stringify(ok))
    assert.deepEqual((await refOf(ok)).conferenceIds, [c, sub].sort())
  })

  test('C02-R07 versão determinada automaticamente: conferência histórica não aplicável não interfere', async () => {
    await finalized('c2-req-r07')
    await deps.db.doc(P + '/workPlans/v2').delete()
    await deps.db.doc(P + '/workPlans/original').update({ activation: null })
    const r = await revenue('writer', 'c2-rev-r0701', rev())
    assert.equal(r.status, 201, JSON.stringify(r))
    assert.deepEqual(await refOf(r), { workPlanId: 'original', basis: 'before-first-alteration', conferenceIds: [] })
  })

  test('C02-R08 histórico e idempotência: vínculo original preservado; reenvio não duplica', async () => {
    const a = await finalized('c2-req-r08')
    const first = await revenue('writer', 'c2-rev-r0801', rev())
    assert.equal(first.status, 201)
    await breakV2()
    const replay = await revenue('writer', 'c2-rev-r0801', rev())
    assert.equal(replay.status, 200, JSON.stringify(replay))
    assert.deepEqual(replay.body.revenue, first.body.revenue)
    assert.deepEqual(await refOf(first), { workPlanId: 'v2', basis: 'conference', conferenceIds: [a] })
    assert.equal((await revenue('writer', 'c2-rev-r0802', rev())).body.conference, 'conference-required')
    assert.equal((await deps.db.collection(P + '/revenues').get()).size, 1)
  })
})

describe('C02 — DEC-AUD-M01-012/B: consulta de conferências', () => {
  const addMember = (uid: string, permissions: string[], extra: Body = {}, osc = 'oscA') => deps.db.doc(`oscs/${osc}/members/${uid}`).set(member(uid, osc, { permissions, ...extra }))
  async function scenario() {
    await addMember('viewer', ['financial.view'])
    await addMember('editonly', ['financial.edit'])
    await addMember('plain', [])
    await addMember('formerViewer', ['financial.view'], { status: 'inactive' })
    await addMember('viewerB', ['financial.view'], {}, 'oscB')
    const fin = await finalized('c2-req-a-fin')
    const draft = ((await create('c2-req-a-draft', content({ supersedes: [fin], justification: 'RASCUNHO-SIGILOSO' }))).body.conference as { id: string }).id
    return { fin, draft }
  }
  const list = (uid: string, p = 'p1') => confGet(uid, 'oscId=oscA&partnershipId=' + p)
  const one = (uid: string, id: string, p = 'p1') => confGet(uid, 'oscId=oscA&partnershipId=' + p + '&conferenceId=' + id)

  test('C02-A01 administrador consulta rascunhos e concluídas', async () => {
    const { fin, draft } = await scenario()
    assert.deepEqual(((await list('admin')).body.items as Body[]).map((x) => x.id).sort(), [fin, draft].sort())
    assert.equal(((await one('admin', draft)).body.conference as Body).justification, 'RASCUNHO-SIGILOSO')
    assert.equal(typeof ((await one('admin', fin)).body.conference as Body).revision, 'number')
  })

  test('C02-A02/A03/A04/A13 financial.view: só concluídas; rascunho indistinguível de inexistente; sem metadados de rascunho', async () => {
    const { fin, draft } = await scenario()
    const l = await list('viewer')
    assert.equal(l.status, 200)
    const items = l.body.items as Body[]
    assert.deepEqual(items.map((x) => x.id), [fin])
    const c = items[0] as Body
    for (const k of ['workPlanId', 'periodStart', 'periodEnd', 'documentaryStatus', 'justification', 'documentReference', 'supersedes', 'supersededBy', 'revalidation', 'finalizedBy', 'finalizedAt']) assert.ok(k in c, k)
    for (const k of ['revision', 'createdAt', 'updatedAt', 'updatedBy']) assert.ok(!(k in c), k)
    // O rascunho que referencia a concluída não aparece como relação de substituição.
    assert.deepEqual(c.supersededBy, [])
    const direct = await one('viewer', draft)
    const missing = await one('viewer', 'rpc_' + '0'.repeat(64))
    assert.deepEqual(direct, missing)
    assert.deepEqual(direct, { status: 404, body: { error: 'not-found' } })
    assert.ok(!JSON.stringify(l.body).includes('RASCUNHO-SIGILOSO'))
    assert.equal(((await one('viewer', fin)).body.conference as Body).id, fin)
  })

  test('C02-A05/A06/A07/A08 financial.edit isolado, sem permissão e inativo: negados; view+edit consulta mas não gerencia', async () => {
    const { fin } = await scenario()
    assert.deepEqual((await list('editonly')).body, { error: 'forbidden', reason: 'permission-not-granted' })
    assert.deepEqual((await list('plain')).body, { error: 'forbidden', reason: 'permission-not-granted' })
    assert.deepEqual((await list('formerViewer')).body, { error: 'forbidden', reason: 'membership-inactive' })
    assert.deepEqual(((await list('writer')).body.items as Body[]).map((x) => x.id), [fin]) // view+edit
    assert.equal((await create('c2-req-a06', content(), 'writer')).body.reason, 'not-administrator')
  })

  test('C02-A09 suspensão comercial: administrador consulta sem escrita; demais não consultam', async () => {
    const { draft } = await scenario()
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'suspended' })
    assert.equal((await list('admin')).status, 200)
    assert.equal((await finalize(draft, 'c2-fin-a09')).body.reason, 'commercial-suspension')
    assert.equal((await create('c2-req-a09', content())).body.reason, 'commercial-suspension')
    assert.deepEqual((await list('viewer')).body, { error: 'forbidden', reason: 'commercial-suspension' })
  })

  test('C02-A10/A11 sem acesso cruzado entre OSCs e parcerias', async () => {
    const { fin } = await scenario()
    assert.equal((await list('viewerB')).status, 403)
    assert.equal((await confGet('viewerB', 'oscId=oscB&partnershipId=p1')).status, 200)
    assert.deepEqual(((await confGet('viewerB', 'oscId=oscB&partnershipId=p1')).body.items as Body[]), [])
    const p2 = await finalized('c2-req-a11', content(), 'p2')
    assert.deepEqual(((await list('viewer', 'p2')).body.items as Body[]).map((x) => x.id), [p2])
    assert.deepEqual(await one('viewer', p2), { status: 404, body: { error: 'not-found' } })
    assert.deepEqual(await one('viewer', fin, 'p2'), { status: 404, body: { error: 'not-found' } })
  })

  test('C02-A12 administrador substituído: perde a modalidade administrativa; leitura depende das permissões mantidas', async () => {
    const { fin, draft } = await scenario()
    await deps.db.doc('oscs/oscA').update({ administratorUid: 'plain' })
    assert.deepEqual((await list('admin')).body, { error: 'forbidden', reason: 'permission-not-granted' })
    assert.equal((await finalize(draft, 'c2-fin-a12')).body.reason, 'not-administrator')
    await addMember('admin', ['financial.view'])
    assert.deepEqual(((await list('admin')).body.items as Body[]).map((x) => x.id), [fin])
    // O novo administrador (sem permissões financeiras) consulta tudo, inclusive rascunhos.
    assert.equal(((await list('plain')).body.items as Body[]).length, 2)
  })

  test('C02-A14 POST de não administradores continua recusado (criar, editar, concluir)', async () => {
    const { fin, draft } = await scenario()
    for (const uid of ['viewer', 'writer', 'editonly', 'delegate', 'plain']) {
      assert.equal((await create('c2-req-a14-' + uid, content(), uid)).body.reason, 'not-administrator', uid)
      assert.equal((await conf(uid, { action: 'update', oscId: 'oscA', partnershipId: 'p1', conferenceId: draft, requestId: 'c2-upd-a14-' + uid, expectedRevision: 1, data: content() })).body.reason, 'not-administrator', uid)
      assert.equal((await finalize(draft, 'c2-fin-a14-' + uid, 1, uid)).body.reason, 'not-administrator', uid)
    }
    assert.equal((await deps.db.doc(P + '/revenuePlanConferences/' + draft).get()).get('status'), 'draft')
    assert.equal((await deps.db.doc(P + '/revenuePlanConferences/' + fin).get()).get('revision'), 2)
  })
})

describe('C02 — verificações técnicas I-07 e I-09', () => {
  test('C02-I07 intervalo futuro de conferência não autoriza receita com data futura', async () => {
    await finalized('c2-req-i07', content({ periodStart: '2026-11-01', periodEnd: '2027-03-31' }))
    const r = await revenue('writer', 'c2-rev-i0701', rev({ receivedOn: '2027-01-10' }))
    assert.equal(r.status, 422)
    assert.equal((r.body.fields as Body).receivedOn, 'in-future')
    // Data passada dentro do mesmo intervalo segue o fluxo financeiro normal (fora do período exige justificativa).
    assert.equal(((await revenue('writer', 'c2-rev-i0702', rev({ receivedOn: '2026-12-02' }))).body.fields as Body).exceptionJustification, 'required')
  })

  test('C02-I09 integridade: digest cobre só a cadeia; demais campos dependem do acesso exclusivo do servidor (risco residual caracterizado)', async () => {
    const id = await finalized('c2-req-i09')
    const ref = deps.db.doc(P + '/revenuePlanConferences/' + id)
    const original = (await ref.get()).data() as Body
    // (1) Protegido por digest: retrato da cadeia adulterado → falha fechada.
    await ref.set({ ...original, chainSnapshot: [(original.chainSnapshot as Body[])[0]] })
    assert.equal((await revenue('writer', 'c2-rev-i0901', rev())).body.error, 'invalid-conference-state')
    // (2) Protegido por validação autoritativa: vínculo OSC/parceria divergente → falha fechada.
    await ref.set({ ...original, oscId: 'oscB' })
    assert.equal((await revenue('writer', 'c2-rev-i0902', rev())).body.error, 'invalid-conference-state')
    await ref.set({ ...original, status: 'draft' })
    assert.equal((await revenue('writer', 'c2-rev-i0903', rev())).body.error, 'invalid-conference-state')
    // (4) Risco residual: campo fora do digest alterado por quem tem acesso de ADMINISTRAÇÃO ao banco (Admin SDK/console)
    // NÃO é detectado; a proteção é o bloqueio de acesso direto (regras negam tudo) e a ausência de rota de escrita.
    await ref.set({ ...original, justification: 'texto alterado fora do servidor' })
    assert.equal((await revenue('writer', 'c2-rev-i0904', rev())).status, 201)
  })
})
