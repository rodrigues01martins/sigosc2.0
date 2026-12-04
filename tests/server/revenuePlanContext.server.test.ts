/**
 * DEV-R02-M01-P03-C01 — consultas contextuais (parcerias e versões) das Conferências Administrativas.
 * Integração real Admin SDK + emuladores (npm run test:server); projeto fictício demo-*; dados fictícios.
 */
import { before, beforeEach, after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteApp, getApps } from 'firebase-admin/app'
import { getServerDeps, resetServerDepsForTests } from '../../api/_lib/serverDeps.ts'
import { handleRevenuePlanContextRequest, parseContextQuery } from '../../api/_lib/revenuePlanContextService.ts'
import { handleRevenuePlanConferencesRequest } from '../../api/_lib/revenuePlanConferencesService.ts'
import type { ServerDeps } from '../../api/_lib/permissionsService.ts'

const project = process.env.GCLOUD_PROJECT ?? 'demo-sigosc-server'
process.env.GCLOUD_PROJECT = project
const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Emuladores ausentes: npm run test:server')
let deps: ServerDeps
type Body = Record<string, unknown>
const as = (uid: string) => ({ ...deps, verifyIdToken: async () => ({ uid }) })
const get = (uid: string, q: string, method = 'GET') =>
  handleRevenuePlanContextRequest({ method, authorization: 'Bearer t', query: new URLSearchParams(q), rawBody: '' }, as(uid))
const parts = (uid: string, osc = 'oscA') => get(uid, `scope=partnerships&oscId=${osc}`)
const vers = (uid: string, p = 'p1', osc = 'oscA') => get(uid, `scope=versions&oscId=${osc}&partnershipId=${p}`)
const items = (r: { body: Body }) => r.body.items as Body[]

const member = (uid: string, oscId: string, extra: Body = {}) => ({ uid, oscId, status: 'active', canManagePermissions: false, permissions: [], ...extra })
const partnership = (oscId: string, extra: Body = {}) => ({
  oscId, instrument: 'termo-colaboracao', instrumentNumber: '06/2026', administrativeStatus: 'em-execucao',
  formalizationDate: '2026-01-01', termStart: '2026-01-01', termEnd: '2027-12-31',
  object: 'Objeto fictício sigiloso', publicPartner: 'Parceiro fictício', globalValueCents: 999999, ...extra,
})
const SECRET = { executionStart: { state: 'informed', value: '2026-02-01' }, globalValue: { state: 'informed', value: 123456 } }
const plan = (id: string, extra: Body = {}) => ({ id, oscId: 'oscA', partnershipId: 'p1', registrationStatus: 'finalized', values: SECRET, ...extra })

async function seed() {
  await fetch('http://' + host + '/emulator/v1/projects/' + project + '/databases/(default)/documents', { method: 'DELETE' })
  const b = deps.db.batch()
  b.set(deps.db.doc('oscs/oscA'), { id: 'oscA', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin' })
  b.set(deps.db.doc('oscs/oscB'), { id: 'oscB', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'adminB' })
  b.set(deps.db.doc('oscs/oscA/members/admin'), member('admin', 'oscA')) // sem partnerships.view nem work-plan.view
  b.set(deps.db.doc('oscs/oscA/members/viewer'), member('viewer', 'oscA', { permissions: ['financial.view', 'partnerships.view', 'work-plan.view'] }))
  b.set(deps.db.doc('oscs/oscA/members/writer'), member('writer', 'oscA', { permissions: ['financial.edit'] }))
  b.set(deps.db.doc('oscs/oscA/members/delegate'), member('delegate', 'oscA', { canManagePermissions: true }))
  b.set(deps.db.doc('oscs/oscB/members/adminB'), member('adminB', 'oscB'))
  b.set(deps.db.doc('oscs/oscA/partnerships/p1'), partnership('oscA'))
  b.set(deps.db.doc('oscs/oscA/partnerships/pF'), partnership('oscA', { instrument: 'termo-fomento', instrumentNumber: '02/2026', administrativeStatus: 'arquivada' }))
  b.set(deps.db.doc('oscs/oscA/partnerships/pC'), partnership('oscA', { instrument: 'acordo-cooperacao', instrumentNumber: '01/2026' }))
  b.set(deps.db.doc('oscs/oscA/partnerships/pX'), partnership('oscA', { instrumentNumber: '09/2026', termStart: 'inválida' }))
  b.set(deps.db.doc('oscs/oscA/partnerships/p2'), partnership('oscA', { instrumentNumber: '07/2026' }))
  b.set(deps.db.doc('oscs/oscB/partnerships/pB'), partnership('oscB', { instrumentNumber: '99/2026' }))
  const wp = 'oscs/oscA/partnerships/p1/workPlans/'
  b.set(deps.db.doc(wp + 'original'), plan('original', { origin: { sequence: 1 }, activation: { status: 'superseded' } }))
  b.set(deps.db.doc(wp + 'v2'), plan('v2', { origin: { sequence: 2, previousWorkPlanId: 'original' }, activation: { status: 'active' }, formalAct: { type: 'termo-aditivo', actDate: '2026-02-15', effectiveDate: '2026-03-01' } }))
  b.set(deps.db.doc(wp + 'v3'), plan('v3', { registrationStatus: 'in-registration', origin: { sequence: 3, previousWorkPlanId: 'v2' }, activation: { status: 'awaiting-finalization' } }))
  b.set(deps.db.doc(wp + 'v2/goals/g1'), { code: 'M1', description: 'Meta fictícia sigilosa' })
  // p2: versão posterior sem sequência coerente → cadeia inconsistente.
  b.set(deps.db.doc('oscs/oscA/partnerships/p2/workPlans/original'), plan('original', { partnershipId: 'p2' }))
  b.set(deps.db.doc('oscs/oscA/partnerships/p2/workPlans/v2'), plan('v2', { partnershipId: 'p2', origin: { sequence: 'dois' } }))
  b.set(deps.db.doc('oscs/oscB/partnerships/pB/workPlans/original'), plan('original', { oscId: 'oscB', partnershipId: 'pB' }))
  await b.commit()
}
before(() => { const r = getServerDeps(); assert.ok(r); deps = r })
beforeEach(seed)
after(async () => { resetServerDepsForTests(); for (const app of getApps().filter((x) => x.name === 'sigosc-server')) await deleteApp(app) })

describe('Autorização contextual (DEC-UI-CONF-007/B e 008/B)', () => {
  test('C01-A01 — administrador sem partnerships.view consulta parcerias financeiras, ordenadas e mínimas', async () => {
    const r = await parts('admin')
    assert.equal(r.status, 200, JSON.stringify(r))
    assert.deepEqual(items(r), [
      { id: 'pF', label: 'Termo de Fomento 02/2026', administrativeStatus: 'arquivada' },
      { id: 'p1', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' },
      { id: 'p2', label: 'Termo de Colaboração 07/2026', administrativeStatus: 'em-execucao' },
    ].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')))
    assert.equal(r.body.omitted, 1) // pX: cadastro inconsistente não oferecido nem corrigido
    assert.deepEqual(Object.keys(r.body).sort(), ['items', 'ok', 'omitted'])
  })

  test('C01-A02 — administrador sem work-plan.view consulta versões', async () => {
    const r = await vers('admin')
    assert.equal(r.status, 200, JSON.stringify(r))
    assert.deepEqual(items(r).map((v) => v.id), ['original', 'v2'])
  })

  test('C01-A03/A04/A05 — financial.view, financial.edit e delegado não recebem a competência contextual', async () => {
    for (const uid of ['viewer', 'writer', 'delegate']) {
      for (const r of [await parts(uid), await vers(uid)]) assert.deepEqual([r.status, r.body], [403, { error: 'forbidden', reason: 'not-administrator' }], uid)
    }
  })

  test('C01-A06 — vínculo inativo bloqueia ambas as consultas', async () => {
    await deps.db.doc('oscs/oscA/members/admin').update({ status: 'inactive' })
    for (const r of [await parts('admin'), await vers('admin')]) assert.deepEqual([r.status, r.body.reason], [403, 'membership-inactive'])
  })

  test('C01-A07 — OSC cadastralmente inativa bloqueia ambas as consultas', async () => {
    await deps.db.doc('oscs/oscA').update({ registrationStatus: 'inactive' })
    for (const r of [await parts('admin'), await vers('admin')]) assert.deepEqual([r.status, r.body.reason], [403, 'organization-not-active'])
  })

  test('C01-A08 — suspensão comercial permite as consultas do administrador; gestão continua bloqueada', async () => {
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'suspended' })
    assert.equal((await parts('admin')).status, 200)
    assert.equal((await vers('admin')).status, 200)
    const create = await handleRevenuePlanConferencesRequest({
      method: 'POST', authorization: 'Bearer t', query: new URLSearchParams(), rawBody: JSON.stringify({ action: 'create', oscId: 'oscA', partnershipId: 'p1', requestId: 'req-suspensa-1', data: {} }),
    }, as('admin'))
    assert.deepEqual([create.status, create.body.reason], [403, 'commercial-suspension'])
  })

  test('C01-A09 — administrador de outra OSC não consulta dados de oscA', async () => {
    for (const r of [await parts('adminB'), await vers('adminB')]) assert.deepEqual([r.status, r.body.reason], [403, 'no-membership'])
  })

  test('C01-A10 — parceria de outra OSC não é retornada nem exposta (resposta idêntica à inexistente)', async () => {
    assert.ok(!items(await parts('admin')).some((p) => p.id === 'pB'))
    const other = await vers('admin', 'pB')
    const missing = await vers('admin', 'naoExiste')
    assert.deepEqual([other.status, other.body], [404, { error: 'not-found' }])
    assert.deepEqual([other.status, other.body], [missing.status, missing.body])
  })

  test('C01-A11 — Acordo de Cooperação fora da relação; versões recusadas por instrumento não aplicável', async () => {
    assert.ok(!items(await parts('admin')).some((p) => p.id === 'pC'))
    assert.deepEqual((await vers('admin', 'pC')).body, { error: 'forbidden', reason: 'financial-not-applicable' })
  })

  test('C01-A12 — parceria arquivada permanece identificável e com versões consultáveis', async () => {
    assert.equal(items(await parts('admin')).find((p) => p.id === 'pF')?.administrativeStatus, 'arquivada')
    assert.equal((await vers('admin', 'pF')).status, 200)
  })
})

describe('Contrato de versões', () => {
  test('C01-V01/V02/V03/V05 — original, posterior e substituída; data ausente nunca presumida', async () => {
    assert.deepEqual(items(await vers('admin')), [
      { id: 'original', sequence: 1, effectiveDate: null, activationStatus: 'superseded' },
      { id: 'v2', sequence: 2, effectiveDate: '2026-03-01', activationStatus: 'active' },
    ])
    await deps.db.doc('oscs/oscA/partnerships/p1/workPlans/v2').update({ 'formalAct.effectiveDate': null })
    assert.equal(items(await vers('admin'))[1]?.effectiveDate, null)
  })

  test('C01-V04 — versão em cadastramento não é retornada', async () => {
    assert.ok(!items(await vers('admin')).some((v) => v.id === 'v3'))
  })

  test('C01-V06 — sequência inválida: nenhuma informação inventada (cadeia inconsistente, sem lista)', async () => {
    const r = await vers('admin', 'p2')
    assert.deepEqual([r.status, r.body], [409, { error: 'invalid-plan-state' }])
  })

  test('C01-V07/V09 — somente os campos permitidos; nenhum conteúdo do Plano ou da parceria', async () => {
    const v = await vers('admin')
    for (const item of items(v)) assert.deepEqual(Object.keys(item).sort(), ['activationStatus', 'effectiveDate', 'id', 'sequence'])
    const p = await parts('admin')
    for (const item of items(p)) assert.deepEqual(Object.keys(item).sort(), ['administrativeStatus', 'id', 'label'])
    const text = JSON.stringify([v.body, p.body])
    for (const leak of ['sigilos', '123456', '999999', 'Parceiro fictício', 'M1', 'termStart', 'values', 'formalAct']) assert.ok(!text.includes(leak), leak)
  })

  test('C01-V08 — listar não declara aplicabilidade nem altera dados', async () => {
    const before = (await deps.db.collection('oscs/oscA/partnerships/p1/workPlans').get()).docs.map((d) => JSON.stringify(d.data()))
    const r = await vers('admin')
    assert.ok(!/applicab|revalidation|current|vigente/i.test(JSON.stringify(r.body)))
    const after = (await deps.db.collection('oscs/oscA/partnerships/p1/workPlans').get()).docs.map((d) => JSON.stringify(d.data()))
    assert.deepEqual(after, before)
    assert.equal((await deps.db.collection('oscs/oscA/partnerships/p1/revenuePlanConferences').get()).size, 0)
  })
})

describe('Respostas negativas e contrato HTTP', () => {
  test('C01-N01 — token ausente, inválido e expirado', async () => {
    const q = new URLSearchParams('scope=partnerships&oscId=oscA')
    assert.deepEqual((await handleRevenuePlanContextRequest({ method: 'GET', authorization: undefined, query: q, rawBody: '' }, deps)).body, { error: 'invalid-token' })
    const expired = { ...deps, verifyIdToken: async () => { throw Object.assign(new Error('x'), { code: 'auth/id-token-expired' }) } }
    assert.deepEqual((await handleRevenuePlanContextRequest({ method: 'GET', authorization: 'Bearer t', query: q, rawBody: '' }, expired)).body, { error: 'session-expired' })
    assert.equal((await handleRevenuePlanContextRequest({ method: 'GET', authorization: 'Bearer t', query: q, rawBody: '' }, null)).status, 503)
  })

  test('C01-N02 — parâmetros inválidos, escopo inexistente e métodos de escrita', async () => {
    for (const q of ['', 'scope=x&oscId=oscA', 'scope=partnerships', 'scope=partnerships&oscId=oscA&partnershipId=p1', 'scope=versions&oscId=oscA',
      'scope=versions&oscId=oscA&partnershipId=p1&extra=1', 'scope=partnerships&oscId=oscA&oscId=oscB', 'scope=versions&oscId=oscA&partnershipId=a%2Fb']) {
      assert.deepEqual((await get('admin', q)).body, { error: 'invalid-request' }, q)
    }
    for (const m of ['POST', 'PATCH', 'DELETE']) assert.equal((await get('admin', 'scope=partnerships&oscId=oscA', m)).status, 405)
    assert.equal(parseContextQuery(new URLSearchParams('scope=partnerships&oscId=oscA'))?.scope, 'partnerships')
  })

  test('C01-N03 — falha de infraestrutura: 500 estruturado, sem detalhes internos', async () => {
    const broken = { ...as('admin'), db: { runTransaction: async () => { throw Object.assign(new Error('stack interno /srv'), { code: 'unavailable' }) } } } as unknown as ServerDeps
    const r = await handleRevenuePlanContextRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams('scope=partnerships&oscId=oscA'), rawBody: '' }, broken)
    assert.deepEqual([r.status, r.body], [500, { error: 'internal' }])
  })
})
