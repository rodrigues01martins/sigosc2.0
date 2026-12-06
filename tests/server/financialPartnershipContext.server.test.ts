/**
 * DEV-REC-E1 — Serviço Contextual Financeiro: GET /api/osc-financial-partnership-context.
 * Integração real Admin SDK + emuladores (npm run test:server); projeto fictício demo-*; dados fictícios.
 */
import { before, beforeEach, after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteApp, getApps } from 'firebase-admin/app'
import { getServerDeps, resetServerDepsForTests } from '../../api/_lib/serverDeps.ts'
import { handleFinancialPartnershipContextRequest, parseFinancialContextQuery } from '../../api/_lib/financialPartnershipContextService.ts'
import { handleRevenuePlanContextRequest } from '../../api/_lib/revenuePlanContextService.ts'
import { handleRevenuePlanConferencesRequest } from '../../api/_lib/revenuePlanConferencesService.ts'
import type { ServerDeps } from '../../api/_lib/permissionsService.ts'

const project = process.env.GCLOUD_PROJECT ?? 'demo-sigosc-server'
process.env.GCLOUD_PROJECT = project
const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Emuladores ausentes: npm run test:server')
let deps: ServerDeps
type Body = Record<string, unknown>
const as = (uid: string) => ({ ...deps, verifyIdToken: async () => ({ uid }) })
const call = (uid: string, q = 'oscId=oscA', method = 'GET') =>
  handleFinancialPartnershipContextRequest({ method, authorization: 'Bearer t', query: new URLSearchParams(q), rawBody: '' }, as(uid))
const items = (r: { body: Body }) => r.body.items as Body[]
const ids = (r: { body: Body }) => items(r).map((p) => p.id)

const member = (uid: string, oscId: string, extra: Body = {}) => ({ uid, oscId, status: 'active', canManagePermissions: false, permissions: [], ...extra })
const partnership = (oscId: string, extra: Body = {}) => ({
  oscId, instrument: 'termo-colaboracao', instrumentNumber: '06/2026', administrativeStatus: 'em-execucao',
  formalizationDate: '2026-01-01', termStart: '2026-01-01', termEnd: '2027-12-31',
  object: 'Objeto fictício sigiloso', publicPartner: 'Parceiro fictício', globalValueCents: 999999,
  bankAccount: { agency: '0001', number: '12345-6' }, createdBy: 'uid-pessoal', ...extra,
})
const EXPECTED = [
  { id: 'p1', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' },
  { id: 'pZ', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'suspensa' },
  { id: 'p2', label: 'Termo de Colaboração 10/2026', administrativeStatus: 'encerrada' },
  { id: 'pF', label: 'Termo de Fomento 02/2026', administrativeStatus: 'arquivada' },
]

async function seed() {
  await fetch('http://' + host + '/emulator/v1/projects/' + project + '/databases/(default)/documents', { method: 'DELETE' })
  const b = deps.db.batch()
  const osc = (id: string, admin: string) => b.set(deps.db.doc('oscs/' + id), { id, registrationStatus: 'active', commercialStatus: 'active', administratorUid: admin })
  osc('oscA', 'admin'); osc('oscB', 'adminB'); osc('oscE', 'adminE')
  const m = (osc: string, uid: string, extra: Body = {}) => b.set(deps.db.doc(`oscs/${osc}/members/${uid}`), member(uid, osc, extra))
  m('oscA', 'admin') // administrador SEM competência financeira
  m('oscA', 'viewer', { permissions: ['financial.view'] })
  m('oscA', 'editor', { permissions: ['financial.edit'] })
  m('oscA', 'both', { permissions: ['financial.view', 'financial.edit'] })
  m('oscA', 'pview', { permissions: ['partnerships.view'] })
  m('oscA', 'delegate', { canManagePermissions: true })
  m('oscA', 'former', { status: 'inactive', permissions: ['financial.view', 'financial.edit'] })
  m('oscB', 'adminB', { permissions: ['financial.view'] })
  m('oscB', 'viewer', { permissions: ['financial.view'] }) // mesmo uid, outra OSC
  m('oscE', 'viewerE', { permissions: ['financial.view'] })
  const p = (osc: string, id: string, extra: Body = {}) => b.set(deps.db.doc(`oscs/${osc}/partnerships/${id}`), partnership(osc, extra))
  p('oscA', 'p2', { instrumentNumber: '10/2026', administrativeStatus: 'encerrada' })
  p('oscA', 'pZ', { administrativeStatus: 'suspensa' }) // mesmo rótulo de p1: desempate por id
  p('oscA', 'p1')
  p('oscA', 'pF', { instrument: 'termo-fomento', instrumentNumber: '02/2026', administrativeStatus: 'arquivada' })
  p('oscA', 'pC', { instrument: 'acordo-cooperacao', instrumentNumber: '01/2026' })
  p('oscA', 'pX1', { termStart: 'data inválida' })
  p('oscA', 'pX2', { instrumentNumber: '' })
  p('oscA', 'pX3', { oscId: 'oscB' }) // documento sob oscA declarando outra OSC
  p('oscB', 'pB', { instrumentNumber: '99/2026' })
  b.set(deps.db.doc('oscs/oscA/partnerships/p1/workPlans/original'), { id: 'original', registrationStatus: 'in-registration' })
  await b.commit()
}
const snapshot = async () => (await deps.db.collection('oscs/oscA/partnerships').get()).docs.map((d) => JSON.stringify([d.id, d.data()])).sort()
before(() => { const r = getServerDeps(); assert.ok(r); deps = r })
beforeEach(seed)
after(async () => { resetServerDepsForTests(); for (const app of getApps().filter((x) => x.name === 'sigosc-server')) await deleteApp(app) })

describe('Autorização financeira contextual (§6)', () => {
  test('E1-01/E1-02/E1-03 — financial.view, financial.edit ou ambas autorizam', async () => {
    for (const uid of ['viewer', 'editor', 'both']) {
      const r = await call(uid)
      assert.equal(r.status, 200, uid + JSON.stringify(r.body))
      assert.deepEqual(r.body, { ok: true, items: EXPECTED, omitted: 3 })
    }
  })

  test('E1-04/E1-05 — partnerships.view isolada, administrador e delegado sem competência financeira: negados', async () => {
    for (const uid of ['pview', 'admin', 'delegate']) assert.deepEqual([(await call(uid)).status, (await call(uid)).body], [403, { error: 'forbidden', reason: 'permission-not-granted' }], uid)
  })

  test('E1-06 — vínculo inativo ou inexistente bloqueia', async () => {
    assert.deepEqual((await call('former')).body, { error: 'forbidden', reason: 'membership-inactive' })
    assert.deepEqual((await call('ninguem')).body, { error: 'forbidden', reason: 'no-membership' })
  })

  test('E1-07 — OSC cadastralmente inativa ou inexistente bloqueia', async () => {
    await deps.db.doc('oscs/oscA').update({ registrationStatus: 'inactive' })
    assert.deepEqual((await call('both')).body, { error: 'forbidden', reason: 'organization-not-active' })
    assert.deepEqual((await call('viewer', 'oscId=oscInexistente')).body, { error: 'forbidden', reason: 'no-membership' })
  })

  test('E1-08 — suspensão comercial: comum negado; administrador só pela consulta (financial.edit não contorna)', async () => {
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'suspended' })
    for (const uid of ['viewer', 'editor', 'both']) assert.deepEqual((await call(uid)).body, { error: 'forbidden', reason: 'commercial-suspension' }, uid)
    const admin = (permissions: string[]) => deps.db.doc('oscs/oscA/members/admin').update({ permissions })
    await admin(['financial.view'])
    assert.equal((await call('admin')).status, 200)
    await admin(['financial.edit'])
    assert.deepEqual((await call('admin')).body, { error: 'forbidden', reason: 'commercial-suspension' })
    await admin(['financial.view', 'financial.edit'])
    assert.deepEqual((await call('admin')).body, { ok: true, items: EXPECTED, omitted: 3 })
    await admin([])
    assert.deepEqual((await call('admin')).body, { error: 'forbidden', reason: 'permission-not-granted' })
  })
})

describe('Isolamento, projeção e consulta (§7)', () => {
  test('E1-09 — nenhuma parceria de outra OSC; OSC alheia negada sem conteúdo', async () => {
    assert.ok(!ids(await call('viewer')).includes('pB'))
    assert.ok(!ids(await call('viewer')).includes('pX3'))
    const b = await call('viewer', 'oscId=oscB') // vínculo próprio em oscB: somente parcerias de oscB
    assert.deepEqual(ids(b), ['pB'])
    const denied = await call('editor', 'oscId=oscB')
    assert.deepEqual([denied.status, denied.body], [403, { error: 'forbidden', reason: 'no-membership' }])
  })

  test('E1-10/E1-11 — Acordo de Cooperação excluído; arquivada mantida para histórico', async () => {
    const r = await call('viewer')
    assert.ok(!ids(r).includes('pC'))
    assert.equal(items(r).find((p) => p.id === 'pF')?.administrativeStatus, 'arquivada')
  })

  test('E1-12 — cadastros inconsistentes omitidos e contados, sem correção', async () => {
    const before = await snapshot()
    const r = await call('viewer')
    assert.equal(r.body.omitted, 3)
    for (const id of ['pX1', 'pX2', 'pX3']) assert.ok(!ids(r).includes(id))
    assert.deepEqual(await snapshot(), before) // nenhuma escrita
  })

  test('E1-13 — somente id, label e administrativeStatus; nenhum dado completo, financeiro, bancário, Plano ou pessoal', async () => {
    const r = await call('viewer')
    assert.deepEqual(Object.keys(r.body).sort(), ['items', 'ok', 'omitted'])
    for (const p of items(r)) assert.deepEqual(Object.keys(p).sort(), ['administrativeStatus', 'id', 'label'])
    const text = JSON.stringify(r.body)
    for (const leak of ['sigiloso', '999999', '12345', 'Parceiro fictício', 'uid-pessoal', 'termStart', 'workPlan', 'in-registration']) assert.ok(!text.includes(leak), leak)
  })

  test('E1-14 — ordem determinística (rótulo pt-BR e, no empate, id), independente da ordem de gravação', async () => {
    assert.deepEqual(ids(await call('viewer')), ['p1', 'pZ', 'p2', 'pF'])
    assert.deepEqual(ids(await call('both')), ['p1', 'pZ', 'p2', 'pF'])
  })

  test('Lista vazia é válida; Plano não finalizado não filtra parcerias', async () => {
    assert.deepEqual((await call('viewerE', 'oscId=oscE')).body, { ok: true, items: [], omitted: 0 })
    assert.ok(ids(await call('viewer')).includes('p1')) // p1 tem Plano apenas em cadastramento
  })
})

describe('Contrato HTTP e falhas (§5)', () => {
  test('E1-15 — parâmetros ausentes, inválidos, adicionais ou duplicados: 400', async () => {
    for (const q of ['', 'oscId=', 'oscId=a%2Fb', 'oscId=' + 'x'.repeat(129), 'oscId=oscA&oscId=oscA', 'oscId=oscA&uid=admin',
      'oscId=oscA&permissions=financial.view', 'scope=partnerships&oscId=oscA', 'OSCID=oscA']) {
      assert.deepEqual([(await call('viewer', q)).status, (await call('viewer', q)).body], [400, { error: 'invalid-request' }], q)
    }
    assert.deepEqual(parseFinancialContextQuery(new URLSearchParams('oscId=oscA')), { oscId: 'oscA' })
  })

  test('E1-16 — métodos diferentes de GET: 405', async () => {
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) assert.deepEqual((await call('viewer', 'oscId=oscA', m)).body, { error: 'method-not-allowed' }, m)
  })

  test('E1-17 — token ausente, malformado, inválido e expirado: 401', async () => {
    const q = new URLSearchParams('oscId=oscA')
    for (const authorization of [undefined, '', 'Basic abc', 'Bearer ', 'Bearer a b']) {
      assert.deepEqual((await handleFinancialPartnershipContextRequest({ method: 'GET', authorization, query: q, rawBody: '' }, deps)).body, { error: 'invalid-token' })
    }
    const failing = (code: string) => ({ ...deps, verifyIdToken: async () => { throw Object.assign(new Error('x'), { code }) } })
    const req = { method: 'GET', authorization: 'Bearer t', query: q, rawBody: '' }
    assert.deepEqual((await handleFinancialPartnershipContextRequest(req, failing('auth/id-token-expired'))).body, { error: 'session-expired' })
    assert.deepEqual((await handleFinancialPartnershipContextRequest(req, failing('auth/argument-error'))).body, { error: 'invalid-token' })
  })

  test('Dependências indisponíveis (503) e falha interna (500 sem detalhes)', async () => {
    const req = { method: 'GET', authorization: 'Bearer t', query: new URLSearchParams('oscId=oscA'), rawBody: '' }
    assert.deepEqual(await handleFinancialPartnershipContextRequest(req, null), { status: 503, body: { error: 'not-configured' } })
    const broken = { ...as('viewer'), db: { runTransaction: async () => { throw Object.assign(new Error('stack /srv/interno'), { code: 'unavailable' }) } } } as unknown as ServerDeps
    assert.deepEqual(await handleFinancialPartnershipContextRequest(req, broken), { status: 500, body: { error: 'internal' } })
    const aborted = { ...as('viewer'), db: { runTransaction: async () => { throw Object.assign(new Error('x'), { code: 10 }) } } } as unknown as ServerDeps
    assert.deepEqual(await handleFinancialPartnershipContextRequest(req, aborted), { status: 409, body: { error: 'conflict' } })
  })
})

describe('Regressão administrativa (E1-20)', () => {
  test('E1-20 — Conferências mantêm a competência administrativa original, independente da financeira', async () => {
    const ctx = (uid: string) => handleRevenuePlanContextRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams('scope=partnerships&oscId=oscA'), rawBody: '' }, as(uid))
    assert.equal((await ctx('admin')).status, 200) // administrador SEM financial.*: permitido nas conferências
    for (const uid of ['viewer', 'editor', 'both']) assert.deepEqual((await ctx(uid)).body, { error: 'forbidden', reason: 'not-administrator' }, uid)
    // Mesma relação nos dois serviços (leitor compartilhado), cada um com a sua autorização.
    assert.deepEqual((await ctx('admin')).body, (await call('viewer')).body)
    const list = await handleRevenuePlanConferencesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams('oscId=oscA&partnershipId=p1'), rawBody: '' }, as('admin'))
    assert.deepEqual(list.body, { ok: true, items: [] })
  })
})
