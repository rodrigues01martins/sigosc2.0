/** DEV-R02-M01-P03-C01 — cliente HTTP das consultas contextuais: contrato, validação e erros (sem rede). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRevenuePlanContextApi, parseContextPartnership, parseContextVersion } from './revenuePlanContextApi.ts'

type Call = { url: string; init: RequestInit }
function harness(reply: (call: Call) => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: Call[] = []
  const api = createRevenuePlanContextApi({
    getIdToken: async () => token,
    fetch: (async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); return reply(c) }) as unknown as typeof fetch,
  })
  return { api, calls }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const P = { id: 'p1', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' }
const ORIGINAL = { id: 'original', sequence: 1, effectiveDate: null, activationStatus: 'superseded' }
const V2 = { id: 'v2', sequence: 2, effectiveDate: '2026-03-01', activationStatus: 'active' }

test('C01-H01 — GET autenticado, same-origin, no-store e parâmetros exatos do escopo', async () => {
  const { api, calls } = harness((c) => json(200, c.url.includes('versions') ? { ok: true, items: [ORIGINAL, V2] } : { ok: true, items: [P], omitted: 0 }))
  assert.deepEqual(await api.partnerships('osc-alfa'), { ok: true, items: [P], omitted: 0 })
  assert.deepEqual(await api.versions('osc-alfa', 'p1'), { ok: true, items: [ORIGINAL, V2] })
  assert.equal(calls[0]?.url, '/api/osc-revenue-plan-context?scope=partnerships&oscId=osc-alfa')
  assert.equal(calls[1]?.url, '/api/osc-revenue-plan-context?scope=versions&oscId=osc-alfa&partnershipId=p1')
  for (const c of calls) {
    assert.equal(c.init.method, 'GET')
    assert.equal(c.init.credentials, 'same-origin')
    assert.equal(c.init.cache, 'no-store')
    assert.equal((c.init.headers as Record<string, string>).Authorization, 'Bearer tok')
  }
})

test('C01-H02 — sem token: nenhuma requisição', async () => {
  const { api, calls } = harness(() => json(200, {}), null)
  assert.deepEqual(await api.partnerships('osc'), { ok: false, error: 'session-expired', status: null })
  assert.equal(calls.length, 0)
})

test('C01-H03 — projeções estritas: campos extras, ordem, sequência ou data incoerentes são recusados', () => {
  assert.deepEqual(parseContextPartnership(P), P)
  assert.equal(parseContextPartnership({ ...P, object: 'x' }), null)
  assert.equal(parseContextPartnership({ ...P, administrativeStatus: 'x' }), null)
  assert.deepEqual(parseContextVersion(V2), V2)
  assert.equal(parseContextVersion({ ...ORIGINAL, effectiveDate: '2026-01-01' }), null) // original sem data presumida
  assert.equal(parseContextVersion({ ...V2, id: 'v3' }), null)
  assert.equal(parseContextVersion({ ...V2, activationStatus: 'vigente' }), null)
  assert.equal(parseContextVersion({ ...V2, values: {} }), null)
})

test('C01-H04 — lista malformada, duplicada ou fora de ordem → invalid-response (nunca lista vazia)', async () => {
  for (const body of [{ ok: true, items: [V2, ORIGINAL] }, { ok: true, items: [V2, V2] }, { ok: true }, { items: [] }]) {
    const { api } = harness(() => json(200, body))
    const r = await api.versions('osc', 'p1')
    assert.equal(!r.ok && r.error, 'invalid-response', JSON.stringify(body))
  }
  const { api } = harness(() => json(200, { ok: true, items: [P, P], omitted: 0 }))
  assert.equal((await api.partnerships('osc')).ok, false)
})

test('C01-H05 — HTML, rede e status HTTP mapeados sem presumir sucesso', async () => {
  const html = harness(() => new Response('<html>erro</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
  assert.equal((await html.api.versions('osc', 'p1')).ok, false)
  const net = harness(() => { throw new TypeError('rede') })
  assert.deepEqual(await net.api.versions('osc', 'p1'), { ok: false, error: 'network', status: null })
  const table: [number, unknown, string, string?][] = [
    [401, { error: 'invalid-token' }, 'session-expired'],
    [403, { error: 'forbidden', reason: 'not-administrator' }, 'forbidden', 'not-administrator'],
    [404, { error: 'not-found' }, 'not-found'],
    [409, { error: 'invalid-plan-state' }, 'invalid-plan-state'],
    [500, { error: 'internal' }, 'internal'],
    [502, { error: 'x' }, 'unavailable'],
    [418, { error: 'x' }, 'unknown'],
  ]
  for (const [status, body, error, reason] of table) {
    const { api } = harness(() => json(status, body))
    assert.deepEqual(await api.versions('osc', 'p1'), { ok: false, error, status, ...(reason ? { reason } : {}) })
  }
})
