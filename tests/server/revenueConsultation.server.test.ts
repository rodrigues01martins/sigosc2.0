/**
 * DEV-REC-E3 — E3-20-L: verificação LOCAL das consultas de receitas (GET /api/osc-revenues) sobre emuladores.
 * Projeto fictício demo-*; dados fictícios. Matriz Q01–Q12, ordenação, paginação, cursores, isolamento e volume.
 * LIMITAÇÃO: o emulador do Firestore NÃO exige índices compostos — a existência/implantação dos índices remotos
 * NÃO é comprovada aqui (E3-20-R, fora desta autorização).
 */
import { before, beforeEach, after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { deleteApp, getApps } from 'firebase-admin/app'
import { getServerDeps, resetServerDepsForTests } from '../../api/_lib/serverDeps.ts'
import { handleRevenuesRequest } from '../../api/_lib/revenuesService.ts'
import type { ServerDeps } from '../../api/_lib/permissionsService.ts'
import { parseRevenueView } from '../../src/services/revenues/revenuesApi.ts'

const project = process.env.GCLOUD_PROJECT ?? 'demo-sigosc-server'
process.env.GCLOUD_PROJECT = project
const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Emuladores ausentes: npm run test:server')
let deps: ServerDeps
const secret = 'dev-rec-e3-cursor-secret-for-emulator-tests-only-2026'
const NOW = 1780000000
type Body = Record<string, unknown>
type Item = { id: string; categoryId: string; receivedOn: string }
const CATS = ['public-transfer', 'counterpart', 'investment-income', 'other'] as const

const get = (uid: string, q: string, now = NOW) =>
  handleRevenuesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams(q), rawBody: '' }, { ...deps, verifyIdToken: async () => ({ uid }) }, { cursorSecret: secret, nowSeconds: now })
const base = (osc = 'oscA', p = 'p1') => `oscId=${osc}&partnershipId=${p}`
const items = (r: { body: Body }) => r.body.items as Item[]

/** Dataset determinístico: 48 receitas em oscA/p1 (empates de data para testar o desempate por id). */
const DATA: Item[] = Array.from({ length: 48 }, (_, i) => ({
  id: `r${String((i * 37) % 97).padStart(3, '0')}x${i}`,
  categoryId: CATS[i % 4] as string,
  receivedOn: `2026-${String((i % 6) + 1).padStart(2, '0')}-${String((i % 4) * 7 + 1).padStart(2, '0')}`,
}))
const order = (a: Item, b: Item) => (a.receivedOn !== b.receivedOn ? (a.receivedOn < b.receivedOn ? 1 : -1) : a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
const expected = (f: { cat?: string; from?: string; to?: string } = {}) =>
  DATA.filter((r) => (!f.cat || r.categoryId === f.cat) && (!f.from || r.receivedOn >= f.from) && (!f.to || r.receivedOn <= f.to)).sort(order).map((r) => r.id)

function revenueDoc(osc: string, p: string, r: Item, schema: 1 | 2 = 2, extra: Body = {}) {
  return {
    schemaVersion: schema, id: r.id, oscId: osc, partnershipId: p, categoryId: r.categoryId, description: r.categoryId === 'other' ? 'Outra receita fictícia' : null,
    amountCents: 150000, netAmountCents: 150000, allocatedReturnsCents: 0, receivedOn: r.receivedOn, exceptionJustification: null,
    planningLink: null, bankAccountId: null, receiptDocumentRef: null, createdBy: 'uid-ficticio', createdAt: new Date('2026-07-01T00:00:00Z'),
    ...(schema === 2 ? { planReference: { workPlanId: 'v2', basis: 'effective-date', conferenceIds: [] } } : {}), ...extra,
  }
}

async function seed() {
  await fetch('http://' + host + '/emulator/v1/projects/' + project + '/databases/(default)/documents', { method: 'DELETE' })
  const b = deps.db.batch()
  b.set(deps.db.doc('oscs/oscA'), { id: 'oscA', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin' })
  b.set(deps.db.doc('oscs/oscB'), { id: 'oscB', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'adminB' })
  const m = (osc: string, uid: string, permissions: string[], status = 'active') =>
    b.set(deps.db.doc(`oscs/${osc}/members/${uid}`), { uid, oscId: osc, status, canManagePermissions: false, permissions })
  m('oscA', 'viewer', ['financial.view']); m('oscA', 'both', ['financial.view', 'financial.edit']); m('oscA', 'editor', ['financial.edit'])
  m('oscA', 'admin', []); m('oscA', 'pview', ['partnerships.view']); m('oscA', 'former', ['financial.view'], 'inactive')
  m('oscB', 'viewerB', ['financial.view'])
  for (const r of DATA) b.set(deps.db.doc(`oscs/oscA/partnerships/p1/revenues/${r.id}`), revenueDoc('oscA', 'p1', r))
  // Legado (schema 1) e referência por conferência em p3.
  b.set(deps.db.doc('oscs/oscA/partnerships/p3/revenues/legacy1'), revenueDoc('oscA', 'p3', { id: 'legacy1', categoryId: 'other', receivedOn: '2025-11-30' }, 1))
  b.set(deps.db.doc('oscs/oscA/partnerships/p3/revenues/conf1'), revenueDoc('oscA', 'p3', { id: 'conf1', categoryId: 'public-transfer', receivedOn: '2026-03-02' }, 2,
    { planReference: { workPlanId: 'original', basis: 'conference', conferenceIds: ['rpc_' + 'b'.repeat(64)] }, netAmountCents: 140000, allocatedReturnsCents: 2500 }))
  // Outra OSC com o MESMO identificador de parceria e de receita.
  b.set(deps.db.doc('oscs/oscB/partnerships/p1/revenues/rB1'), revenueDoc('oscB', 'p1', { id: 'rB1', categoryId: 'public-transfer', receivedOn: '2026-08-01' }))
  b.set(deps.db.doc(`oscs/oscB/partnerships/p1/revenues/${DATA[0]?.id}`), revenueDoc('oscB', 'p1', DATA[0] as Item))
  // Integridade: registro sob oscA/p4 declarando outra OSC; schema 2 sem referência ao Plano em p5.
  b.set(deps.db.doc('oscs/oscA/partnerships/p4/revenues/x1'), revenueDoc('oscB', 'p4', { id: 'x1', categoryId: 'other', receivedOn: '2026-01-01' }))
  b.set(deps.db.doc('oscs/oscA/partnerships/p5/revenues/x2'), { ...revenueDoc('oscA', 'p5', { id: 'x2', categoryId: 'other', receivedOn: '2026-01-01' }), planReference: null })
  await b.commit()
}
const snapshot = async () => {
  const all = await deps.db.collectionGroup('revenues').get()
  const req = await deps.db.collectionGroup('revenueRequests').get()
  const ev = await deps.db.collectionGroup('revenueEvents').get()
  return JSON.stringify([all.docs.map((d) => d.ref.path).sort(), req.size, ev.size])
}
/** Percorre todas as páginas seguindo `nextCursor` (sem decodificá-lo). */
async function walk(uid: string, q: string, pageSize: number): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const r = await get(uid, `${q}&pageSize=${pageSize}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    for (const it of items(r)) assert.ok(parseRevenueView(it), 'resposta do servidor aceita pelo cliente estrito: ' + JSON.stringify(it))
    ids.push(...items(r).map((x) => x.id))
    cursor = r.body.nextCursor as string | null
    pages += 1
    assert.ok(pages < 200)
  } while (cursor)
  return { ids, pages }
}

before(() => { const r = getServerDeps(); assert.ok(r); deps = r })
beforeEach(seed)
after(async () => { resetServerDepsForTests(); for (const app of getApps().filter((x) => x.name === 'sigosc-server')) await deleteApp(app) })

describe('E3-20-L — matriz de consultas Q01–Q08 (página inicial)', () => {
  const cases: [string, { cat?: string; from?: string; to?: string }][] = [
    ['Q01', {}], ['Q02', { cat: 'counterpart' }], ['Q03', { from: '2026-03-15' }], ['Q04', { to: '2026-02-08' }],
    ['Q05', { from: '2026-02-08', to: '2026-04-22' }], ['Q06', { cat: 'public-transfer', from: '2026-03-01' }],
    ['Q07', { cat: 'other', to: '2026-04-15' }], ['Q08', { cat: 'investment-income', from: '2026-02-01', to: '2026-05-29' }],
  ]
  for (const [id, f] of cases) {
    test(`${id} — resultado, filtros inclusivos e ordem (receivedOn desc, id desc) idênticos à referência`, async () => {
      const q = base() + (f.cat ? `&categoryId=${f.cat}` : '') + (f.from ? `&receivedFrom=${f.from}` : '') + (f.to ? `&receivedTo=${f.to}` : '')
      const r = await get('viewer', q)
      assert.equal(r.status, 200, JSON.stringify(r.body))
      const want = expected(f)
      assert.ok(want.length > 0, 'caso com dados')
      assert.deepEqual(items(r).map((x) => x.id), want.slice(0, 25))
      assert.equal(r.body.nextCursor === null, want.length <= 25)
      // Extremidades inclusivas: há registros exatamente nas datas-limite quando informadas.
      if (f.from) assert.ok(items(r).every((x) => x.receivedOn >= (f.from as string)))
      if (f.to) assert.ok(items(r).every((x) => x.receivedOn <= (f.to as string)))
    })
  }
  test('E3-07 — extremidades inclusivas comprovadas com datas exatas existentes', async () => {
    const r = await get('viewer', base() + '&receivedFrom=2026-02-08&receivedTo=2026-02-08')
    assert.deepEqual(items(r).map((x) => x.id), expected({ from: '2026-02-08', to: '2026-02-08' }))
    assert.ok(items(r).length > 0)
  })
})

describe('E3-20-L — paginação e cursores (Q09–Q11)', () => {
  test('Q09/E3-09/E3-10 — todas as combinações com cursor: percurso completo sem duplicidade nem lacuna, ordem estável', async () => {
    const combos = [{}, { cat: 'public-transfer' }, { from: '2026-02-01' }, { to: '2026-05-01' }, { from: '2026-01-01', to: '2026-06-30' },
      { cat: 'counterpart', from: '2026-02-01' }, { cat: 'other', to: '2026-06-01' }, { cat: 'investment-income', from: '2026-01-01', to: '2026-06-30' }]
    for (const f of combos) {
      const q = base() + (f.cat ? `&categoryId=${f.cat}` : '') + (f.from ? `&receivedFrom=${f.from}` : '') + (f.to ? `&receivedTo=${f.to}` : '')
      for (const size of [1, 5, 25]) {
        const { ids } = await walk('viewer', q, size)
        assert.equal(new Set(ids).size, ids.length, 'sem duplicidade')
        assert.deepEqual(ids, expected(f), JSON.stringify([f, size]))
      }
    }
  })

  test('Q10/E3-13 — cursor adulterado, expirado, de outro filtro, de outra parceria ou de outra OSC: invalid-cursor', async () => {
    const first = await get('viewer', base() + '&pageSize=5')
    const cursor = first.body.nextCursor as string
    assert.ok(cursor)
    const c = '&cursor=' + encodeURIComponent(cursor)
    const invalid = { status: 400, body: { error: 'invalid-cursor' } }
    assert.deepEqual(await get('viewer', base() + '&pageSize=5' + c + 'x'), invalid)
    assert.deepEqual(await get('viewer', base() + '&pageSize=5' + c, NOW + 900), invalid) // validade de 900 s
    assert.equal((await get('viewer', base() + '&pageSize=5' + c, NOW + 899)).status, 200)
    assert.deepEqual(await get('viewer', base() + '&categoryId=other&pageSize=5' + c), invalid)
    assert.deepEqual(await get('viewer', base('oscA', 'p3') + '&pageSize=5' + c), invalid)
    assert.deepEqual(await get('viewerB', base('oscB', 'p1') + '&pageSize=5' + c), invalid)
  })

  test('Q11/E3-14 — resultado vazio é sucesso com nextCursor nulo (parceria sem receitas e filtro sem correspondência)', async () => {
    assert.deepEqual((await get('viewer', base('oscA', 'pVazia'))).body, { ok: true, items: [], nextCursor: null })
    assert.deepEqual((await get('viewer', base() + '&receivedFrom=2030-01-01')).body, { ok: true, items: [], nextCursor: null })
  })

  test('E3-R12 — volume local: 260 receitas percorridas em páginas de 25, sem duplicidade e na ordem do servidor', async () => {
    const extra: Item[] = Array.from({ length: 260 }, (_, i) => ({ id: `v${String(i).padStart(4, '0')}`, categoryId: CATS[i % 4] as string, receivedOn: `2026-0${(i % 9) + 1}-1${i % 10}` }))
    for (let i = 0; i < extra.length; i += 200) {
      const b = deps.db.batch()
      for (const r of extra.slice(i, i + 200)) b.set(deps.db.doc(`oscs/oscA/partnerships/pVol/revenues/${r.id}`), revenueDoc('oscA', 'pVol', r))
      await b.commit()
    }
    const { ids, pages } = await walk('viewer', base('oscA', 'pVol'), 25)
    assert.equal(pages, 11)
    assert.deepEqual(ids, [...extra].sort(order).map((r) => r.id))
  })
})

describe('E3-20-L — autorização e isolamento (Q12)', () => {
  test('Q12/E3-01/E3-02/E3-03 — somente financial.view consulta; edit, admin sem view, partnerships.view e vínculo inativo: 403', async () => {
    for (const uid of ['viewer', 'both']) {
      assert.equal((await get(uid, base())).status, 200, uid)
      assert.equal((await get(uid, base() + '&revenueId=' + DATA[0]?.id)).status, 200, uid)
    }
    for (const [uid, reason] of [['editor', 'permission-not-granted'], ['admin', 'permission-not-granted'], ['pview', 'permission-not-granted'], ['former', 'membership-inactive'], ['ninguem', 'no-membership']]) {
      assert.deepEqual((await get(uid as string, base())).body, { error: 'forbidden', reason }, uid)
      assert.deepEqual((await get(uid as string, base() + '&revenueId=' + DATA[0]?.id)).body, { error: 'forbidden', reason }, uid)
    }
  })

  test('E3-04 — suspensão comercial: comum negado; administrador com financial.view consulta', async () => {
    await deps.db.doc('oscs/oscA').update({ commercialStatus: 'suspended' })
    assert.deepEqual((await get('viewer', base())).body, { error: 'forbidden', reason: 'commercial-suspension' })
    await deps.db.doc('oscs/oscA/members/admin').update({ permissions: ['financial.view'] })
    assert.equal((await get('admin', base())).status, 200)
    await deps.db.doc('oscs/oscA/members/admin').update({ permissions: ['financial.edit'] })
    assert.equal((await get('admin', base())).status, 403)
  })

  test('E3-15/REG-E3-11 — isolamento: mesma parceria/receita em outra OSC nunca aparece; OSC alheia negada', async () => {
    assert.ok(!items(await get('viewer', base())).some((x) => x.id === 'rB1'))
    assert.deepEqual((await get('viewer', base() + '&revenueId=rB1')).body, { error: 'not-found' })
    assert.deepEqual((await get('viewer', base('oscB', 'p1'))).body, { error: 'forbidden', reason: 'no-membership' })
    const b = await get('viewerB', base('oscB', 'p1'))
    assert.deepEqual(items(b).map((x) => x.id).sort(), ['rB1', DATA[0]?.id].sort())
    assert.deepEqual((await get('viewer', base('oscA', 'p3') + '&revenueId=' + DATA[0]?.id)).body, { error: 'not-found' }) // outra parceria
  })

  test('E3-16/E3-17 — legado (schema 1) consultável com planReference null; referência por conferência preservada', async () => {
    const legacy = await get('viewer', base('oscA', 'p3') + '&revenueId=legacy1')
    assert.equal(legacy.status, 200)
    assert.equal((legacy.body.revenue as Body).planReference, null)
    assert.ok(parseRevenueView(legacy.body.revenue))
    const conf = await get('viewer', base('oscA', 'p3') + '&revenueId=conf1')
    assert.deepEqual((conf.body.revenue as Body).planReference, { workPlanId: 'original', basis: 'conference', conferenceIds: ['rpc_' + 'b'.repeat(64)] })
    assert.ok(parseRevenueView(conf.body.revenue))
    const list = await get('viewer', base('oscA', 'p3'))
    assert.deepEqual(items(list).map((x) => x.id), ['conf1', 'legacy1'])
  })

  test('Integridade de leitura — registro inconsistente não é omitido nem corrigido: 409 invalid-state', async () => {
    assert.deepEqual((await get('viewer', base('oscA', 'p4'))).body, { error: 'invalid-state' })
    assert.deepEqual((await get('viewer', base('oscA', 'p5') + '&revenueId=x2')).body, { error: 'invalid-state' })
  })

  test('REG-E3-07 — consultas não gravam nada; parâmetros fora do contrato: 400', async () => {
    const before = await snapshot()
    await walk('viewer', base(), 7)
    await get('viewer', base() + '&revenueId=' + DATA[1]?.id)
    await get('editor', base())
    for (const q of [base() + '&pageSize=0', base() + '&pageSize=101', base() + '&categoryId=doacao', base() + '&receivedFrom=2026-02-30',
      base() + '&receivedFrom=2026-03-01&receivedTo=2026-02-01', base() + '&oscId=oscA', base() + '&extra=1', base() + '&revenueId=a%2Fb']) {
      assert.deepEqual((await get('viewer', q)).body, { error: 'invalid-request' }, q)
    }
    assert.equal(await snapshot(), before)
  })

  test('REG-E3-12 — segredo de cursor ausente: 503 cursor-not-configured explícito', async () => {
    const r = await handleRevenuesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams(base()), rawBody: '' }, { ...deps, verifyIdToken: async () => ({ uid: 'viewer' }) }, { cursorSecret: '', nowSeconds: NOW })
    assert.deepEqual(r, { status: 503, body: { error: 'cursor-not-configured' } })
    assert.deepEqual(await handleRevenuesRequest({ method: 'GET', authorization: 'Bearer t', query: new URLSearchParams(base()), rawBody: '' }, null), { status: 503, body: { error: 'not-configured' } })
  })
})
