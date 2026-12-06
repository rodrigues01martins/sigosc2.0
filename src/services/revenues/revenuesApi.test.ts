/** DEV-REC-E3 — cliente HTTP de receitas: validação estrita dos GET e preservação do POST (sem rede). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRevenuesApi, parseRevenueView } from './revenuesApi.ts'

type Call = { url: string; init: RequestInit }
function harness(reply: (c: Call) => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: Call[] = []
  const api = createRevenuesApi({
    getIdToken: async () => token,
    fetch: (async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); return reply(c) }) as unknown as typeof fetch,
  })
  return { api, calls }
}
const json = (status: number, body: unknown, type = 'application/json; charset=utf-8') => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': type } })
const R2 = { id: 'rev2', categoryId: 'public-transfer', description: null, amountCents: 100000, netAmountCents: 100000, allocatedReturnsCents: 0,
  receivedOn: '2026-11-30', exceptionJustification: null, planningLink: null, bankAccountId: null, receiptDocumentRef: null,
  planReference: { workPlanId: 'v2', basis: 'effective-date', conferenceIds: [] } }
const R1 = { ...R2, id: 'rev1', receivedOn: '2026-10-01', categoryId: 'other', description: 'Doação', planReference: null } // schema 1 (legado)
const RC = { ...R2, id: 'revC', receivedOn: '2026-09-01', planReference: { workPlanId: 'original', basis: 'conference', conferenceIds: ['rpc_' + 'a'.repeat(64)] } }

test('E3-05/E3-10 — listagem: GET autenticado, same-origin, no-store, 25 por página, filtros e cursor opaco repassado sem alteração', async () => {
  const { api, calls } = harness(() => json(200, { ok: true, items: [R2, R1], nextCursor: 'abc.DEF_-' }))
  const r = await api.list('oscA', 'p1', { pageSize: 25, categoryId: 'public-transfer', receivedFrom: '2026-01-01', receivedTo: '2026-12-31', cursor: 'opaque.TOKEN-_' })
  assert.deepEqual(r, { ok: true, items: [R2, R1], nextCursor: 'abc.DEF_-' })
  const url = new URL(calls[0]?.url as string, 'http://x')
  assert.equal(url.pathname, '/api/osc-revenues')
  assert.deepEqual([...url.searchParams], [['oscId', 'oscA'], ['partnershipId', 'p1'], ['categoryId', 'public-transfer'], ['receivedFrom', '2026-01-01'], ['receivedTo', '2026-12-31'], ['pageSize', '25'], ['cursor', 'opaque.TOKEN-_']])
  const init = calls[0]?.init as RequestInit
  assert.equal(init.method, 'GET'); assert.equal(init.credentials, 'same-origin'); assert.equal(init.cache, 'no-store'); assert.equal(init.body, undefined)
  assert.deepEqual(init.headers, { Authorization: 'Bearer tok', Accept: 'application/json' })
})

test('E3-16/E3-17 — legado (planReference null) e referência ao Plano (incl. conferência) aceitos sem inferência', async () => {
  assert.deepEqual(parseRevenueView(R1), R1)
  assert.deepEqual(parseRevenueView(RC), RC)
  const { api } = harness(() => json(200, { ok: true, revenue: R1 }))
  assert.deepEqual(await api.get('oscA', 'p1', 'rev1'), { ok: true, revenue: R1 })
})

test('E3-14 — lista vazia é sucesso; nextCursor nulo', async () => {
  assert.deepEqual(await harness(() => json(200, { ok: true, items: [], nextCursor: null })).api.list('o', 'p'), { ok: true, items: [], nextCursor: null })
})

test('E3-18 — respostas 200 malformadas são falha de contrato (nunca corrigidas nem omitidas)', async () => {
  const bad = [
    {}, { ok: false, items: [], nextCursor: null }, { ok: true, items: [] }, { ok: true, items: {}, nextCursor: null }, { ok: true, items: [], nextCursor: 7 },
    { ok: true, items: [], nextCursor: '' }, { ok: true, items: [], nextCursor: null, extra: 1 }, { ok: true, items: [R2, R2], nextCursor: null },
    { ok: true, items: [R1, R2], nextCursor: null }, // fora da ordem do servidor
    ...[
      { id: 'a/b' }, { categoryId: 'doacao' }, { description: 5 }, { amountCents: 0 }, { amountCents: 1.5 }, { amountCents: '100' },
      { amountCents: Number.MAX_SAFE_INTEGER + 2 }, { netAmountCents: -1 }, { allocatedReturnsCents: -1 }, { allocatedReturnsCents: 200000 },
      { receivedOn: '2026-02-30' }, { receivedOn: '30/11/2026' }, { exceptionJustification: {} }, { planningLink: 'x' }, { bankAccountId: 'b' },
      { receiptDocumentRef: 'r' }, { planReference: undefined }, { planReference: {} }, { planReference: { workPlanId: 'v2', basis: 'outra', conferenceIds: [] } },
      { planReference: { workPlanId: 'v2', basis: 'conference', conferenceIds: [] } },
      { planReference: { workPlanId: 'v2', basis: 'effective-date', conferenceIds: ['rpc_x'] } },
      { planReference: { workPlanId: 'v2', basis: 'conference', conferenceIds: ['c1', 'c1'] } },
      { planReference: { workPlanId: 'v 2', basis: 'effective-date', conferenceIds: [] } },
      { planReference: { workPlanId: 'v2', basis: 'effective-date', conferenceIds: [], extra: 1 } }, { extra: true },
    ].map((patch) => ({ ok: true, items: [{ ...R2, ...patch }], nextCursor: null })),
  ]
  for (const body of bad) {
    const r = await harness(() => json(200, body)).api.list('o', 'p')
    assert.equal(r.ok ? 'ok' : r.error, 'invalid-response', JSON.stringify(body))
  }
  const missing = { ...R2 } as Record<string, unknown>
  delete missing.description
  assert.equal(parseRevenueView(missing), null) // campo ausente não é inferido
  const tooMany = await harness(() => json(200, { ok: true, items: [R2, R1], nextCursor: null })).api.list('o', 'p', { pageSize: 1 })
  assert.equal(!tooMany.ok && tooMany.error, 'invalid-response')
  for (const body of [{ ok: true }, { ok: true, revenue: { ...R2, id: 'outra' } }, { ok: true, revenue: R2, extra: 1 }, { ok: true, revenue: { ...R2, amountCents: -5 } }]) {
    const r = await harness(() => json(200, body)).api.get('o', 'p', 'rev2')
    assert.equal(r.ok ? 'ok' : r.error, 'invalid-response', JSON.stringify(body))
  }
  assert.equal((await harness(() => json(201, { ok: true, items: [], nextCursor: null })).api.list('o', 'p')).ok, false)
})

test('E3-18 — HTML, texto, JSON inválido, rede e sessão: falhas explícitas', async () => {
  const html = new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
  assert.deepEqual(await harness(() => html).api.list('o', 'p'), { ok: false, error: 'unavailable', status: 200 })
  const broken = new Response('{"ok":tr', { status: 200, headers: { 'Content-Type': 'application/json' } })
  assert.deepEqual(await harness(() => broken).api.get('o', 'p', 'r'), { ok: false, error: 'unavailable', status: 200 })
  assert.deepEqual(await harness(() => { throw new TypeError('x') }).api.list('o', 'p'), { ok: false, error: 'network', status: null })
  const noToken = harness(() => json(200, {}), null)
  assert.deepEqual(await noToken.api.list('o', 'p'), { ok: false, error: 'session-expired', status: null })
  assert.equal(noToken.calls.length, 0)
  const badId = harness(() => json(200, {}))
  assert.equal((await badId.api.get('o', 'p', 'a/b')).ok, false)
  assert.equal((await badId.api.list('o&x=1', 'p')).ok, false)
  assert.equal(badId.calls.length, 0)
})

test('E3-13/REG-E3-12 — tabela de erros: invalid-cursor, 403, 404, 409, 503 e desconhecidos', async () => {
  const fail = (status: number, body: unknown) => harness(() => json(status, body)).api.list('o', 'p')
  assert.deepEqual(await fail(400, { error: 'invalid-cursor' }), { ok: false, error: 'invalid-cursor', status: 400 })
  assert.deepEqual(await fail(400, { error: 'invalid-request' }), { ok: false, error: 'invalid-request', status: 400 })
  assert.deepEqual(await fail(401, { error: 'invalid-token' }), { ok: false, error: 'session-expired', status: 401 })
  assert.deepEqual(await fail(403, { error: 'forbidden', reason: 'permission-not-granted' }), { ok: false, error: 'forbidden', status: 403, reason: 'permission-not-granted' })
  assert.deepEqual(await fail(409, { error: 'invalid-state' }), { ok: false, error: 'invalid-state', status: 409 })
  assert.deepEqual(await fail(503, { error: 'cursor-not-configured' }), { ok: false, error: 'cursor-not-configured', status: 503 })
  assert.deepEqual(await fail(503, { error: 'not-configured' }), { ok: false, error: 'not-configured', status: 503 })
  assert.deepEqual(await fail(500, { error: 'internal' }), { ok: false, error: 'internal', status: 500 })
  assert.deepEqual(await fail(502, { error: 'x' }), { ok: false, error: 'unavailable', status: 502 })
  assert.deepEqual(await fail(418, { error: 'x' }), { ok: false, error: 'unknown', status: 418 })
  assert.deepEqual(await harness(() => json(404, { error: 'not-found' })).api.get('o', 'p', 'r'), { ok: false, error: 'not-found', status: 404 })
})

test('REG-E3-08 — create mantém o comportamento anterior (POST sem validação nova de sucesso)', async () => {
  const { api, calls } = harness(() => json(201, { ok: true, created: true, revenue: { id: 'novo' } }))
  const data = { categoryId: 'public-transfer', description: null, amountCents: 1, receivedOn: '2026-01-01', exceptionJustification: null, planningLink: null, bankAccountId: null, receiptDocumentRef: null } as const
  assert.deepEqual(await api.create('oscA', 'p1', 'request-0001', data), { ok: true, created: true, revenue: { id: 'novo' } })
  assert.equal(calls[0]?.url, '/api/osc-revenues')
  assert.equal(calls[0]?.init.method, 'POST')
  assert.deepEqual(calls[0]?.init.headers, { Authorization: 'Bearer tok', Accept: 'application/json', 'Content-Type': 'application/json' })
  assert.equal(calls[0]?.init.body, JSON.stringify({ oscId: 'oscA', partnershipId: 'p1', requestId: 'request-0001', data }))
  // Sucesso sem Content-Type JSON e com corpo arbitrário continua aceito como antes (validação é da Entrega 4).
  const legacy = await harness(() => new Response(JSON.stringify({ ok: true, qualquer: 1 }), { status: 200 })).api.create('o', 'p', 'request-0001', data)
  assert.deepEqual(legacy, { ok: true, qualquer: 1 })
  assert.deepEqual(await harness(() => json(422, { error: 'invalid-revenue', fields: { amountCents: 'out-of-range' } })).api.create('o', 'p', 'r', data),
    { ok: false, error: 'invalid-revenue', reason: undefined, conference: undefined, fields: { amountCents: 'out-of-range' } })
  assert.deepEqual(await harness(() => json(409, { error: 'plan-version-indeterminate', reason: 'x', conference: 'none' })).api.create('o', 'p', 'r', data),
    { ok: false, error: 'plan-version-indeterminate', reason: 'x', conference: 'none', fields: undefined })
  assert.deepEqual(await harness(() => new Response('<html>', { status: 200 })).api.create('o', 'p', 'r', data), { ok: false, error: 'unavailable' })
  assert.deepEqual(await harness(() => { throw new Error('x') }).api.create('o', 'p', 'r', data), { ok: false, error: 'network' })
  assert.deepEqual(await harness(() => json(200, {}), null).api.create('o', 'p', 'r', data), { ok: false, error: 'session-expired' })
})
