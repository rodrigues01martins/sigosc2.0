/** DEV-R02-M01-P03 — cliente HTTP de conferências: contrato, validação e erros (sem rede). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRevenuePlanConferencesApi, parseConferenceView } from './revenuePlanConferencesApi.ts'
import type { ConferenceInput } from './types.ts'

const ID = 'rpc_' + 'a'.repeat(64)
const ID2 = 'rpc_' + 'b'.repeat(64)
const finalized = {
  id: ID, status: 'finalized', workPlanId: 'v2', periodStart: '2026-03-01', periodEnd: '2026-06-30',
  documentaryStatus: 'Aditivo sem data de efeitos', justification: 'Conferido', documentReference: 'Processo 1/2026',
  supersedes: [], supersededBy: [ID2], revalidation: 'applicable', createdBy: 'admin', finalizedBy: 'admin', finalizedAt: '2026-11-01T10:00:00.000Z',
}
const draft = { ...finalized, id: ID2, status: 'draft', revalidation: null, supersededBy: [], finalizedBy: null, finalizedAt: null, revision: 2, createdAt: '2026-11-01T09:00:00.000Z', updatedBy: 'admin', updatedAt: '2026-11-01T09:30:00.000Z', justification: null }
const data: ConferenceInput = { workPlanId: 'v2', periodStart: '2026-03-01', periodEnd: null, documentaryStatus: null, justification: 'Texto', documentReference: null, supersedes: [ID] }

type Call = { url: string; init: RequestInit }
function harness(reply: (call: Call) => Response | Promise<Response>, token: string | null | Error = 'tok') {
  const calls: Call[] = []
  const api = createRevenuePlanConferencesApi({
    getIdToken: async () => { if (token instanceof Error) throw token; return token },
    fetch: (async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); return reply(c) }) as unknown as typeof fetch,
  })
  return { api, calls }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
const body = (c: Call | undefined) => JSON.parse(String(c?.init.body)) as Record<string, unknown>

test('P03-H01 token ausente, expirado ou com falha: nenhuma requisição', async () => {
  for (const t of [null, new Error('x')]) {
    const { api, calls } = harness(() => json(200, {}), t)
    assert.deepEqual(await api.list('osc', 'p1'), { ok: false, error: 'session-expired', status: null })
    assert.equal(calls.length, 0)
  }
  const { api } = harness(() => json(401, { error: 'session-expired' }))
  const r = await api.list('osc', 'p1')
  assert.equal(!r.ok && r.error, 'session-expired')
  assert.equal(!r.ok && r.status, 401)
})

test('P03-H02 listagem e consulta individual válidas; cabeçalhos e consulta corretos', async () => {
  const { api, calls } = harness((c) => (c.url.includes('conferenceId') ? json(200, { ok: true, conference: draft }) : json(200, { ok: true, items: [finalized, draft] })))
  const list = await api.list('osc-a', 'p1')
  assert.ok(list.ok)
  if (list.ok) {
    assert.equal(list.items.length, 2)
    assert.equal(list.items[0]?.revision, null) // modalidade financeira: sem metadados de rascunho
    assert.equal(list.items[1]?.revision, 2)
  }
  assert.equal(calls[0]?.url, '/api/osc-revenue-plan-conferences?oscId=osc-a&partnershipId=p1')
  assert.equal((calls[0]?.init.headers as Record<string, string>).Authorization, 'Bearer tok')
  assert.equal(calls[0]?.init.method, 'GET')
  const one = await api.get('osc-a', 'p1', ID2)
  assert.ok(one.ok && one.conference.status === 'draft')
  // Resposta individual de OUTRO identificador é recusada.
  assert.equal((await api.get('osc-a', 'p1', ID)).ok, false)
})

test('P03-H03 criação, edição e conclusão: corpo exato do contrato, revisão e reenvio', async () => {
  const replies = [
    json(201, { ok: true, created: true, conference: { id: ID2, revision: 1 } }),
    json(200, { ok: true, created: false, conference: { id: ID2 } }),
    json(200, { ok: true, updated: true, conference: { id: ID2, revision: 2 } }),
    json(200, { ok: true, finalized: true, conference: { id: ID2, revision: 3 } }),
  ]
  const { api, calls } = harness(() => replies.shift() as Response)
  assert.deepEqual(await api.create('osc', 'p1', 'req-00000001', data), { ok: true, conference: { id: ID2, revision: 1, changed: true } })
  // Reenvio com o MESMO requestId: servidor confirma sem duplicar; revisão pode não vir.
  assert.deepEqual(await api.create('osc', 'p1', 'req-00000001', data), { ok: true, conference: { id: ID2, revision: null, changed: false } })
  assert.deepEqual(body(calls[0]), body(calls[1]))
  assert.deepEqual(body(calls[0]), { action: 'create', oscId: 'osc', partnershipId: 'p1', requestId: 'req-00000001', data: { workPlanId: 'v2', periodStart: '2026-03-01', periodEnd: null, documentaryStatus: null, justification: 'Texto', documentReference: null, supersedes: [ID] } })
  assert.deepEqual(await api.update('osc', 'p1', ID2, 1, 'req-00000002', data), { ok: true, conference: { id: ID2, revision: 2, changed: true } })
  assert.deepEqual(Object.keys(body(calls[2])).sort(), ['action', 'conferenceId', 'data', 'expectedRevision', 'oscId', 'partnershipId', 'requestId'])
  assert.equal(body(calls[2]).expectedRevision, 1)
  assert.deepEqual(await api.finalize('osc', 'p1', ID2, 2, 'req-00000003'), { ok: true, conference: { id: ID2, revision: 3, changed: true } })
  assert.deepEqual(body(calls[3]), { action: 'finalize', oscId: 'osc', partnershipId: 'p1', requestId: 'req-00000003', conferenceId: ID2, expectedRevision: 2 })
})

test('P03-H04 dados malformados nunca são tratados como conferências válidas', async () => {
  const cases: unknown[] = [
    { ...finalized, id: 'outro' }, { ...finalized, status: 'archived' }, { ...finalized, workPlanId: 'v1' },
    { ...finalized, periodStart: '2026-02-30' }, { ...finalized, revalidation: 'valid' }, { ...finalized, revalidation: null },
    { ...finalized, justification: null }, { ...draft, revalidation: 'applicable' }, { ...finalized, supersedes: ['x'] },
    { ...finalized, supersededBy: undefined }, { ...finalized, revision: 0 }, { ...finalized, createdBy: 5 }, null, [],
  ]
  for (const c of cases) assert.equal(parseConferenceView(c), null, JSON.stringify(c))
  const { api } = harness(() => json(200, { ok: true, items: [finalized, { ...finalized, status: 'x' }] }))
  assert.deepEqual(await api.list('o', 'p'), { ok: false, error: 'invalid-response', status: 200 })
  const w = harness(() => json(200, { ok: true, updated: true, conference: { id: ID2 } }))
  assert.equal((await w.api.update('o', 'p', ID2, 1, 'req-00000004', data)).ok, false) // edição sem revisão
  const nok = harness(() => json(200, { items: [] }))
  assert.equal((await nok.api.list('o', 'p')).ok, false)
})

test('P03-H05 HTML inesperado, corpo ilegível e falha de rede', async () => {
  const html = harness(() => new Response('<html>erro</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
  assert.deepEqual(await html.api.list('o', 'p'), { ok: false, error: 'unavailable', status: 200 })
  const broken = harness(() => new Response('{', { status: 200, headers: { 'Content-Type': 'application/json' } }))
  assert.deepEqual(await broken.api.list('o', 'p'), { ok: false, error: 'unavailable', status: 200 })
  const net = harness(() => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(await net.api.finalize('o', 'p', ID, 1, 'req-00000005'), { ok: false, error: 'network', status: null })
})

test('P03-H06 HTTP 400/401/403/404/409/422/500/503 conforme o contrato do servidor', async () => {
  const table: [number, Record<string, unknown>, Record<string, unknown>][] = [
    [400, { error: 'invalid-request' }, { error: 'invalid-request' }],
    [401, { error: 'invalid-token' }, { error: 'session-expired' }],
    [403, { error: 'forbidden', reason: 'not-administrator' }, { error: 'forbidden', reason: 'not-administrator' }],
    [404, { error: 'not-found' }, { error: 'not-found' }],
    [409, { error: 'stale', revision: 4 }, { error: 'stale', revision: 4 }],
    [409, { error: 'conference-conflict', conflictingIds: [ID] }, { error: 'conference-conflict', conflictingIds: [ID] }],
    [409, { error: 'idempotency-conflict' }, { error: 'idempotency-conflict' }],
    [422, { error: 'invalid-conference', fields: { justification: 'required' } }, { error: 'invalid-conference', fields: { justification: 'required' } }],
    [500, { error: 'internal' }, { error: 'internal' }],
    [503, { error: 'not-configured' }, { error: 'not-configured' }],
    [502, { message: 'gateway' }, { error: 'unavailable' }],
    [418, { error: 'novo-codigo' }, { error: 'unknown' }],
  ]
  for (const [status, reply, expected] of table) {
    const { api } = harness(() => json(status, reply))
    assert.deepEqual(await api.finalize('o', 'p', ID, 1, 'req-00000006'), { ok: false, status, ...expected }, String(status))
  }
})
