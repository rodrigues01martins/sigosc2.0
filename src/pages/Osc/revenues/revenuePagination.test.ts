/** DEV-REC-E3 — controlador puro da paginação por cursores opacos, filtros e formatação. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentCursor, initialPagination, pageIndex, paginationReducer as reduce, requestKey, validateFilters, NO_FILTERS, REVENUE_PAGE_SIZE } from './revenuePagination.ts'
import { formatCents, formatCivilDate, planVersionText } from './revenueLabels.ts'

test('E3-05 — 25 registros por página; primeira página sem cursor', () => {
  assert.equal(REVENUE_PAGE_SIZE, 25)
  assert.equal(currentCursor(initialPagination()), null)
})

test('E3-10/E3-11 — próxima usa o cursor do servidor sem alteração; anterior usa o histórico em memória', () => {
  let s = initialPagination()
  s = reduce(s, { type: 'next', cursor: 'c1' })
  s = reduce(s, { type: 'next', cursor: 'c2' })
  assert.deepEqual([pageIndex(s), currentCursor(s)], [2, 'c2'])
  s = reduce(s, { type: 'previous' })
  assert.deepEqual([pageIndex(s), currentCursor(s)], [1, 'c1'])
  s = reduce(s, { type: 'previous' })
  assert.deepEqual([pageIndex(s), currentCursor(s)], [0, null])
  assert.equal(reduce(s, { type: 'previous' }), s) // não há página anterior à primeira
})

test('E3-12/E3-13 — aplicar/limpar filtros e reiniciar descartam o histórico e mudam a chave da requisição', () => {
  let s = reduce(reduce(initialPagination(), { type: 'next', cursor: 'c1' }), { type: 'next', cursor: 'c2' })
  const before = requestKey('u#o#p', s)
  const applied = reduce(s, { type: 'apply', filters: { categoryId: 'counterpart', receivedFrom: null, receivedTo: null } })
  assert.deepEqual([applied.history, applied.applied.categoryId], [[null], 'counterpart'])
  const cleared = reduce(applied, { type: 'clear' })
  assert.deepEqual([cleared.history, cleared.applied], [[null], NO_FILTERS])
  s = reduce(s, { type: 'restart' }) // recuperação de cursor inválido/expirado
  assert.deepEqual(s.history, [null])
  const keys = new Set([before, requestKey('u#o#p', applied), requestKey('u#o#p', cleared), requestKey('u#o#p', s), requestKey('u2#o#p', s), requestKey('u#o2#p', s), requestKey('u#o#p2', s)])
  assert.equal(keys.size, 7) // usuário, OSC, parceria, filtros e geração distinguem respostas
})

test('E3-07 — filtros: datas civis inclusivas, intervalo inválido recusado, nada presumido', () => {
  assert.deepEqual(validateFilters({ categoryId: '', receivedFrom: '', receivedTo: '' }), { ok: true, filters: NO_FILTERS })
  assert.deepEqual(validateFilters({ categoryId: 'other', receivedFrom: '2026-01-01', receivedTo: '2026-01-01' }), { ok: true, filters: { categoryId: 'other', receivedFrom: '2026-01-01', receivedTo: '2026-01-01' } })
  assert.equal(validateFilters({ categoryId: '', receivedFrom: '2026-02-01', receivedTo: '2026-01-31' }).ok, false)
  assert.equal(validateFilters({ categoryId: '', receivedFrom: '2026-02-30', receivedTo: '' }).ok, false)
  assert.equal(validateFilters({ categoryId: 'doacao', receivedFrom: '', receivedTo: '' }).ok, false)
})

test('Apresentação: moeda exata a partir de centavos; data civil sem fuso; versão do Plano', () => {
  assert.equal(formatCents(100000), 'R$ 1.000,00')
  assert.equal(formatCents(5), 'R$ 0,05')
  assert.equal(formatCents(Number.MAX_SAFE_INTEGER), 'R$ 90.071.992.547.409,91')
  assert.equal(formatCivilDate('2026-01-01'), '01/01/2026')
  assert.equal(planVersionText('original'), 'Versão original')
  assert.equal(planVersionText('v2'), 'Versão 2')
})
