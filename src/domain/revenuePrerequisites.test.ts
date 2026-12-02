/** DEV-R01-P01 (CT-06) — pré-condições puras de consulta e cadastro de receitas. `npm run test:unit`. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AuthorizationContext, MembershipFacts, OrganizationFacts } from './authorization.ts'
import {
  REVENUE_EDIT_PERMISSION,
  REVENUE_ORIGINAL_WORK_PLAN_ID,
  REVENUE_VIEW_PERMISSION,
  decideRevenueConsultation,
  decideRevenueCreation,
  type RevenueOriginalPlanFacts,
  type RevenuePartnershipFacts,
} from './revenuePrerequisites.ts'

const osc: OrganizationFacts = { id: 'osc-a', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin' }
const member = (uid: string, extra: Partial<MembershipFacts> = {}): MembershipFacts => ({
  uid, status: 'active', permissions: [], canManagePermissions: false, ...extra,
})
const ctx = (m: MembershipFacts | null, o: OrganizationFacts = osc): AuthorizationContext => ({ uid: m?.uid ?? 'u0', oscId: 'osc-a', organization: o, membership: m })
const editor = member('e1', { permissions: ['financial.edit'] })
const tc: RevenuePartnershipFacts = { instrument: 'termo-colaboracao', administrativeStatus: 'em-execucao' }
const finalized: RevenueOriginalPlanFacts = { oscId: 'osc-a', partnershipId: 'p1', registrationStatus: 'finalized' }
const create = (c: AuthorizationContext, p: RevenuePartnershipFacts | null = tc, o: RevenueOriginalPlanFacts | null = finalized) => decideRevenueCreation(c, p, o, 'p1')

test('Constantes: permissões e Plano original', () => {
  assert.equal(REVENUE_VIEW_PERMISSION, 'financial.view')
  assert.equal(REVENUE_EDIT_PERMISSION, 'financial.edit')
  assert.equal(REVENUE_ORIGINAL_WORK_PLAN_ID, 'original')
})

test('Consulta exige financial.view e não exige Plano finalizado nem financial.edit', () => {
  assert.deepEqual(decideRevenueConsultation(ctx(member('v1', { permissions: ['financial.view'] }))), { allowed: true, authority: 'member' })
  assert.deepEqual(decideRevenueConsultation(ctx(editor)), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(decideRevenueConsultation(ctx(member('admin'))), { allowed: false, reason: 'permission-not-granted' })
})

test('Cadastro: autorização antes de qualquer fato da parceria', () => {
  // Sem permissão, a resposta é a mesma com ou sem parceria (não revela existência).
  const viewer = member('v1', { permissions: ['financial.view'] })
  assert.deepEqual(create(ctx(viewer)), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(create(ctx(viewer), null, null), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(create(ctx(member('admin'))), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(create(ctx(member('d1', { canManagePermissions: true }))), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(create(ctx(null)), { allowed: false, reason: 'no-membership' })
  assert.deepEqual(create(ctx(member('e2', { status: 'inactive', permissions: ['financial.edit'] }))), { allowed: false, reason: 'membership-inactive' })
  assert.deepEqual(create(ctx(editor, { ...osc, commercialStatus: 'suspended' })), { allowed: false, reason: 'commercial-suspension' })
})

test('Cadastro: instrumento e situação da parceria', () => {
  assert.deepEqual(create(ctx(editor)), { allowed: true, authority: 'member' })
  assert.deepEqual(create(ctx(editor), { ...tc, instrument: 'termo-fomento' }), { allowed: true, authority: 'member' })
  assert.deepEqual(create(ctx(editor), { ...tc, instrument: 'acordo-cooperacao' }), { allowed: false, reason: 'financial-not-applicable' })
  assert.deepEqual(create(ctx(editor), null), { allowed: false, reason: 'partnership-not-found' })
  assert.deepEqual(create(ctx(editor), { ...tc, administrativeStatus: 'arquivada' }), { allowed: false, reason: 'partnership-archived' })
  // Suspensa e encerrada: sem bloqueio geral automático (ciclo de vida aprovado).
  assert.equal(create(ctx(editor), { ...tc, administrativeStatus: 'suspensa' }).allowed, true)
  assert.equal(create(ctx(editor), { ...tc, administrativeStatus: 'encerrada' }).allowed, true)
})

test('Cadastro: Plano original finalizado, independente das versões posteriores', () => {
  assert.deepEqual(create(ctx(editor), tc, null), { allowed: false, reason: 'original-work-plan-not-finalized' })
  assert.deepEqual(create(ctx(editor), tc, { ...finalized, registrationStatus: 'in-registration' }), { allowed: false, reason: 'original-work-plan-not-finalized' })
  assert.deepEqual(create(ctx(editor), tc, { ...finalized, oscId: 'osc-b' }), { allowed: false, reason: 'invalid-state' })
  assert.deepEqual(create(ctx(editor), tc, { ...finalized, partnershipId: 'p2' }), { allowed: false, reason: 'invalid-state' })
  // A decisão não recebe nem consulta versões posteriores: só o original importa.
  assert.equal(decideRevenueCreation.length, 4)
  assert.equal(create(ctx(editor), tc, finalized).allowed, true)
})
