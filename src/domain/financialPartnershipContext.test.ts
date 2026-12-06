/** DEV-REC-E1 — decisão pura da consulta contextual financeira (matriz §6.1). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AuthorizationContext } from './authorization.ts'
import { decideFinancialPartnershipContextAccess as decide } from './financialPartnershipContext.ts'
import { decideConferenceContextAccess } from './revenuePlanContext.ts'

type Perm = 'financial.view' | 'financial.edit' | 'partnerships.view'
const ctx = (uid: string, permissions: readonly Perm[], org: Partial<NonNullable<AuthorizationContext['organization']>> = {}, member: Partial<NonNullable<AuthorizationContext['membership']>> = {}): AuthorizationContext => ({
  uid, oscId: 'oscA',
  organization: { id: 'oscA', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin', ...org },
  membership: { uid, status: 'active', permissions, canManagePermissions: false, ...member },
})
const suspended = { commercialStatus: 'suspended' }

test('E1-01/E1-02/E1-03 — financial.view, financial.edit ou ambas autorizam em situação regular', () => {
  assert.deepEqual(decide(ctx('u', ['financial.view'])), { allowed: true, viaConsult: true, viaOperate: false })
  assert.deepEqual(decide(ctx('u', ['financial.edit'])), { allowed: true, viaConsult: false, viaOperate: true })
  assert.deepEqual(decide(ctx('u', ['financial.view', 'financial.edit'])), { allowed: true, viaConsult: true, viaOperate: true })
})

test('E1-04/E1-05 — partnerships.view isolada e administrador sem competência financeira não autorizam', () => {
  assert.deepEqual(decide(ctx('u', ['partnerships.view'])), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(decide(ctx('admin', [])), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(decide(ctx('d', [], {}, { canManagePermissions: true })), { allowed: false, reason: 'permission-not-granted' })
  // A competência administrativa das conferências continua existindo, mas não é usada aqui (E1-R01).
  assert.deepEqual(decideConferenceContextAccess(ctx('admin', [])), { allowed: true })
})

test('E1-06/E1-07 — vínculo ausente/inativo, OSC inativa, OSC divergente e não autenticado bloqueiam', () => {
  assert.deepEqual(decide(ctx('u', ['financial.view'], {}, { status: 'inactive' })), { allowed: false, reason: 'membership-inactive' })
  assert.deepEqual(decide({ ...ctx('u', ['financial.view']), membership: null }), { allowed: false, reason: 'no-membership' })
  assert.deepEqual(decide(ctx('u', ['financial.view'], { registrationStatus: 'inactive' })), { allowed: false, reason: 'organization-not-active' })
  assert.deepEqual(decide(ctx('u', ['financial.view'], { id: 'oscB' })), { allowed: false, reason: 'organization-mismatch' })
  assert.deepEqual(decide({ ...ctx('u', ['financial.view']), uid: null }), { allowed: false, reason: 'not-authenticated' })
})

test('E1-08 — suspensão comercial em todas as combinações relevantes', () => {
  for (const perms of [['financial.view'], ['financial.edit'], ['financial.view', 'financial.edit']] as const) {
    assert.deepEqual(decide(ctx('u', perms, suspended)), { allowed: false, reason: 'commercial-suspension' }, `comum ${perms.join('+')}`)
  }
  assert.deepEqual(decide(ctx('admin', ['financial.view'], suspended)), { allowed: true, viaConsult: true, viaOperate: false })
  assert.deepEqual(decide(ctx('admin', ['financial.edit'], suspended)), { allowed: false, reason: 'commercial-suspension' })
  // Ambas: autorizado SOMENTE pela consulta; financial.edit não contorna o bloqueio.
  assert.deepEqual(decide(ctx('admin', ['financial.view', 'financial.edit'], suspended)), { allowed: true, viaConsult: true, viaOperate: false })
  assert.deepEqual(decide(ctx('admin', [], suspended)), { allowed: false, reason: 'permission-not-granted' })
})
