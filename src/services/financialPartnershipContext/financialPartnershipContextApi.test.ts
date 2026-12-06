/** DEV-REC-E1 — cliente HTTP do Serviço Contextual Financeiro: contrato, validação e erros (sem rede). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFinancialPartnershipContextApi, parseFinancialContextPartnership } from './financialPartnershipContextApi.ts'

type Call = { url: string; init: RequestInit }
function harness(reply: (call: Call) => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: Call[] = []
  const api = createFinancialPartnershipContextApi({
    getIdToken: async () => token,
    fetch: (async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); return reply(c) }) as unknown as typeof fetch,
  })
  return { api, calls }
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
const P = { id: 'p1', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' }
const F = { id: 'pF', label: 'Termo de Fomento 02/2026', administrativeStatus: 'arquivada' }
const error = async (body: unknown, status = 200) => {
  const r = await harness(() => json(status, body)).api.partnerships('osc-alfa')
  return r.ok ? 'ok' : r.error
}

test('E1-H01 — GET autenticado, same-origin, no-store, Accept JSON e somente oscId', async () => {
  const { api, calls } = harness(() => json(200, { ok: true, items: [P, F], omitted: 2 }))
  assert.deepEqual(await api.partnerships('osc-alfa'), { ok: true, items: [P, F], omitted: 2 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, '/api/osc-financial-partnership-context?oscId=osc-alfa')
  const init = calls[0]?.init as RequestInit
  assert.equal(init.method, 'GET')
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.cache, 'no-store')
  assert.deepEqual(init.headers, { Authorization: 'Bearer tok', Accept: 'application/json' })
  assert.equal(init.body, undefined)
})

test('E1-H02 — lista vazia é sucesso válido; omitted é preservado', async () => {
  assert.deepEqual(await harness(() => json(200, { ok: true, items: [], omitted: 0 })).api.partnerships('o'), { ok: true, items: [], omitted: 0 })
  assert.deepEqual(await harness(() => json(200, { ok: true, items: [], omitted: 3 })).api.partnerships('o'), { ok: true, items: [], omitted: 3 })
})

test('E1-H03 — sem token ou oscId inválido: nenhuma requisição', async () => {
  const noToken = harness(() => json(200, {}), null)
  assert.deepEqual(await noToken.api.partnerships('osc'), { ok: false, error: 'session-expired', status: null })
  const badId = harness(() => json(200, {}))
  for (const id of ['', 'a/b', 'x'.repeat(129), 'osc&uid=1']) assert.equal((await badId.api.partnerships(id)).ok, false, id)
  assert.equal(noToken.calls.length + badId.calls.length, 0)
})

test('E1-18 — estrutura inválida em resposta 200 é falha de contrato (nunca lista vazia)', async () => {
  const bodies: unknown[] = [
    {}, { ok: false, items: [], omitted: 0 }, { ok: 'true', items: [], omitted: 0 }, { items: [], omitted: 0 }, { ok: true, omitted: 0 },
    { ok: true, items: {}, omitted: 0 }, { ok: true, items: [] }, { ok: true, items: [], omitted: -1 }, { ok: true, items: [], omitted: 1.5 },
    { ok: true, items: [], omitted: '0' }, { ok: true, items: [], omitted: Number.MAX_SAFE_INTEGER + 1 }, { ok: true, items: [], omitted: 0, extra: 1 },
    { ok: true, items: [P, P], omitted: 0 }, { ok: true, items: [{ ...P, object: 'x' }], omitted: 0 }, { ok: true, items: [{ id: 'p1', label: 'x' }], omitted: 0 },
    { ok: true, items: [{ ...P, id: 'a/b' }], omitted: 0 }, { ok: true, items: [{ ...P, id: 7 }], omitted: 0 }, { ok: true, items: [{ ...P, label: '' }], omitted: 0 },
    { ok: true, items: [{ ...P, label: '   ' }], omitted: 0 }, { ok: true, items: [{ ...P, label: 'x'.repeat(201) }], omitted: 0 },
    { ok: true, items: [{ ...P, administrativeStatus: 'vigente' }], omitted: 0 }, { ok: true, items: [null], omitted: 0 }, [P],
  ]
  for (const body of bodies) assert.equal(await error(body), 'invalid-response', JSON.stringify(body))
  assert.equal(await error({ ok: true, items: [], omitted: 0 }, 201), 'invalid-response') // somente 200 é sucesso
  assert.deepEqual(parseFinancialContextPartnership(P), P)
  assert.equal(parseFinancialContextPartnership({ ...P, label: 'x'.repeat(200) })?.label.length, 200)
})

test('E1-19 — HTML, texto, JSON inválido ou rede nunca viram sucesso', async () => {
  const html = new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
  assert.deepEqual(await harness(() => html).api.partnerships('o'), { ok: false, error: 'unavailable', status: 200 })
  const text = new Response('{"ok":true,"items":[],"omitted":0}', { status: 200, headers: { 'Content-Type': 'text/plain' } })
  assert.equal((await harness(() => text).api.partnerships('o')).ok, false)
  const noType = new Response('{"ok":true,"items":[],"omitted":0}', { status: 200 })
  noType.headers.delete('content-type')
  assert.equal((await harness(() => noType).api.partnerships('o')).ok, false)
  const broken = new Response('{"ok":tru', { status: 200, headers: { 'Content-Type': 'application/json' } })
  assert.deepEqual(await harness(() => broken).api.partnerships('o'), { ok: false, error: 'unavailable', status: 200 })
  const offline = harness(() => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(await offline.api.partnerships('o'), { ok: false, error: 'network', status: null })
  const tokenError = createFinancialPartnershipContextApi({ getIdToken: async () => { throw new Error('x') }, fetch: (async () => json(200, {})) as unknown as typeof fetch })
  assert.deepEqual(await tokenError.partnerships('o'), { ok: false, error: 'session-expired', status: null })
})

test('E1-H04 — tabela de erros do contrato (400/401/403/405/409/500/503 e desconhecidos)', async () => {
  const fail = async (status: number, body: unknown) => harness(() => json(status, body)).api.partnerships('o')
  assert.deepEqual(await fail(400, { error: 'invalid-request' }), { ok: false, error: 'invalid-request', status: 400 })
  assert.deepEqual(await fail(401, { error: 'invalid-token' }), { ok: false, error: 'session-expired', status: 401 })
  assert.deepEqual(await fail(401, { error: 'session-expired' }), { ok: false, error: 'session-expired', status: 401 })
  assert.deepEqual(await fail(403, { error: 'forbidden', reason: 'commercial-suspension' }), { ok: false, error: 'forbidden', status: 403, reason: 'commercial-suspension' })
  assert.deepEqual(await fail(405, { error: 'method-not-allowed' }), { ok: false, error: 'method-not-allowed', status: 405 })
  assert.deepEqual(await fail(409, { error: 'conflict' }), { ok: false, error: 'conflict', status: 409 })
  assert.deepEqual(await fail(500, { error: 'internal' }), { ok: false, error: 'internal', status: 500 })
  assert.deepEqual(await fail(503, { error: 'not-configured' }), { ok: false, error: 'not-configured', status: 503 })
  assert.deepEqual(await fail(502, { error: 'bad-gateway' }), { ok: false, error: 'unavailable', status: 502 })
  assert.deepEqual(await fail(418, { error: 'teapot' }), { ok: false, error: 'unknown', status: 418 })
  // Erro com corpo "ok" nunca vira sucesso.
  assert.equal((await fail(403, { ok: true, items: [], omitted: 0 })).ok, false)
})
