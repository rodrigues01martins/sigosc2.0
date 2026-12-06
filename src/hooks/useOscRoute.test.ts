/** DEV-REC-E2 — contrato e precedência das rotas financeiras (§5.1); rotas existentes preservadas. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLocation } from './useOscRoute.ts'

const RPC = 'rpc_' + 'a'.repeat(64)

test('E2-14 — precedência: conferências antes das rotas financeiras; sem colisão', () => {
  assert.deepEqual(parseLocation('receitas/conferencias'), { route: 'conferencias-selecao', partnershipId: null })
  assert.deepEqual(parseLocation('receitas'), { route: 'receitas-selecao', partnershipId: null })
  assert.deepEqual(parseLocation('parcerias/p1/receitas/conferencias'), { route: 'conferencias', partnershipId: 'p1', conference: { kind: 'list' } })
  assert.deepEqual(parseLocation('parcerias/p1/receitas/conferencias/nova'), { route: 'conferencias', partnershipId: 'p1', conference: { kind: 'new', supersedes: null } })
  assert.deepEqual(parseLocation(`parcerias/p1/receitas/conferencias/${RPC}/editar`), { route: 'conferencias', partnershipId: 'p1', conference: { kind: 'edit', id: RPC } })
  assert.deepEqual(parseLocation('parcerias/p1/receitas/conferencias/xyz'), { route: 'conferencias', partnershipId: 'p1', conference: { kind: 'invalid' } })
  assert.deepEqual(parseLocation('parcerias/p1/receitas'), { route: 'receitas-contexto', partnershipId: 'p1' })
})

test('REG-E3-04 — `nova` permanece reservada (E4) e nunca é identificador de receita; `{receitaId}` é o detalhe (E3)', () => {
  assert.deepEqual(parseLocation('parcerias/p1/receitas/nova'), { route: 'receitas-reservada', partnershipId: 'p1', reserved: 'nova' })
  assert.deepEqual(parseLocation('parcerias/p1/receitas/rec_123'), { route: 'receitas-detalhe', partnershipId: 'p1', revenueId: 'rec_123' })
  assert.deepEqual(parseLocation('parcerias/p1/receitas/conferencias'), { route: 'conferencias', partnershipId: 'p1', conference: { kind: 'list' } })
})

test('Endereços inválidos: identificador malformado, sufixos e rotas desconhecidas → `invalida` (sem conversão silenciosa)', () => {
  for (const hash of ['parcerias/a%2Fb/receitas', 'parcerias/%E0%A4%A/receitas', 'parcerias/' + 'x'.repeat(129) + '/receitas', 'parcerias/p1/receitas/nova/extra',
    'parcerias/p1/receitas/a%20b', 'parcerias/p1/receitas/', 'receitas/', 'receitas/nova', 'receitas/p1', 'rota-desconhecida', 'parcerias/p1/xyz', 'usuarios/1']) {
    assert.deepEqual(parseLocation(hash), { route: 'invalida', partnershipId: null }, hash)
  }
})

test('Rotas gerais preservadas', () => {
  assert.deepEqual(parseLocation(''), { route: 'identificacao', partnershipId: null })
  for (const r of ['identificacao', 'parcerias', 'usuarios']) assert.deepEqual(parseLocation(r), { route: r, partnershipId: null })
  assert.deepEqual(parseLocation('parcerias/p1'), { route: 'parceria', partnershipId: 'p1' })
  assert.deepEqual(parseLocation('parcerias/p1/plano'), { route: 'plano', partnershipId: 'p1' })
  assert.deepEqual(parseLocation('parcerias/p1/indicadores'), { route: 'indicadores', partnershipId: 'p1' })
})
