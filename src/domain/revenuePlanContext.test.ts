/** DEV-R02-M01-P03-C01 — decisão e projeções das consultas contextuais (domínio puro). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AuthorizationContext } from './authorization.ts'
import { contextPartnershipItem, contextVersions, decideConferenceContextAccess, sortContextPartnerships } from './revenuePlanContext.ts'
import type { VersionTimelineEntry } from './workPlanVersions.ts'

const ctx = (uid: string, org: Partial<NonNullable<AuthorizationContext['organization']>> = {}, member: Partial<NonNullable<AuthorizationContext['membership']>> = {}): AuthorizationContext => ({
  uid, oscId: 'oscA',
  organization: { id: 'oscA', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin', ...org },
  membership: { uid, status: 'active', permissions: [], canManagePermissions: false, ...member },
})

test('C01-D01 — somente a competência administrativa; nenhuma permissão individual a substitui', () => {
  assert.deepEqual(decideConferenceContextAccess(ctx('admin')), { allowed: true })
  assert.deepEqual(decideConferenceContextAccess(ctx('admin', { commercialStatus: 'suspended' })), { allowed: true })
  for (const perms of [['financial.view'], ['financial.edit'], ['partnerships.view', 'work-plan.view']] as const) {
    assert.deepEqual(decideConferenceContextAccess(ctx('u', {}, { permissions: perms })), { allowed: false, reason: 'not-administrator' })
  }
  assert.deepEqual(decideConferenceContextAccess(ctx('d', {}, { canManagePermissions: true })), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(decideConferenceContextAccess(ctx('admin', {}, { status: 'inactive' })), { allowed: false, reason: 'membership-inactive' })
  assert.deepEqual(decideConferenceContextAccess(ctx('admin', { registrationStatus: 'inactive' })), { allowed: false, reason: 'organization-not-active' })
  assert.deepEqual(decideConferenceContextAccess(ctx('admin', { id: 'oscB' })), { allowed: false, reason: 'organization-mismatch' })
})

test('C01-D02 — projeção de parceria: mínima, financeira e sem correção de cadastro', () => {
  const raw = { instrument: 'termo-fomento', instrumentNumber: '02/2026', administrativeStatus: 'arquivada' }
  assert.deepEqual(contextPartnershipItem('p1', raw, true), { id: 'p1', label: 'Termo de Fomento 02/2026', administrativeStatus: 'arquivada' })
  assert.equal(contextPartnershipItem('p1', { ...raw, instrument: 'acordo-cooperacao' }, true), 'not-financial')
  assert.equal(contextPartnershipItem('p1', raw, false), 'inconsistent')
  assert.equal(contextPartnershipItem('p1', { ...raw, instrumentNumber: ' 02 ' }, true), 'inconsistent')
  assert.equal(contextPartnershipItem('p1', { ...raw, administrativeStatus: 'x' }, true), 'inconsistent')
  const sorted = sortContextPartnerships([
    { id: 'b', label: 'Termo de Fomento 01/2026', administrativeStatus: 'em-execucao' },
    { id: 'a', label: 'Termo de Fomento 01/2026', administrativeStatus: 'em-execucao' },
    { id: 'c', label: 'Termo de Colaboração 09/2026', administrativeStatus: 'em-execucao' },
  ])
  assert.deepEqual(sorted.map((p) => p.id), ['c', 'a', 'b'])
})

test('C01-D03 — versões: finalizadas (inclusive substituídas), por sequência; cadeia inconsistente → nada', () => {
  const e = (id: string, sequence: number, extra: Partial<VersionTimelineEntry> = {}): VersionTimelineEntry =>
    ({ id, sequence, registrationStatus: 'finalized', activationStatus: null, effectiveDate: null, activatedAt: null, ...extra })
  assert.deepEqual(contextVersions([e('v3', 3, { registrationStatus: 'in-registration' }), e('v2', 2, { activationStatus: 'active', effectiveDate: '2026-03-01' }), e('original', 1, { activationStatus: 'superseded', effectiveDate: '2026-01-01' })]), [
    { id: 'original', sequence: 1, effectiveDate: null, activationStatus: 'superseded' },
    { id: 'v2', sequence: 2, effectiveDate: '2026-03-01', activationStatus: 'active' },
  ])
  assert.equal(contextVersions(null), null)
  assert.deepEqual(contextVersions([]), [])
})
