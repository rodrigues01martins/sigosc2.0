/** DEV-R02-M01-P01-C01 — domínio das conferências administrativas (DEC-AUD-M01-001 a 010). */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addDays, chainSnapshotOf, checkConferenceFinalization, decideConferenceAccess, effectiveConferencesOn,
  resolveConferenceOn, revalidateConference, validateConferenceContent,
  type ConferenceFacts, type FinalizedConference,
} from './revenuePlanConferences.ts'
import type { AuthorizationContext } from './authorization.ts'
import type { VersionTimelineEntry } from './workPlanVersions.ts'

const id = (n: number) => 'rpc_' + n.toString(16).padStart(64, '0')
const original: VersionTimelineEntry = { id: 'original', sequence: 1, registrationStatus: 'finalized', activationStatus: 'superseded', effectiveDate: null, activatedAt: null }
const v2: VersionTimelineEntry = { id: 'v2', sequence: 2, registrationStatus: 'finalized', activationStatus: 'active', effectiveDate: null, activatedAt: null }
const chain = [original, v2]
const draft = (n: number, extra: Partial<ConferenceFacts> = {}): ConferenceFacts => ({
  id: id(n), status: 'draft', workPlanId: 'v2', periodStart: '2026-03-01', periodEnd: '2026-06-30',
  documentaryStatus: 'Termo aditivo sem data de efeitos', justification: 'Conferido com o processo', documentReference: 'Processo 123/2026, fl. 10',
  supersedes: [], chainSnapshot: null, ...extra,
})
const fin = (n: number, extra: Partial<ConferenceFacts> = {}, versions = chain): FinalizedConference => {
  const r = checkConferenceFinalization(draft(n, extra), [], versions)
  assert.ok(r.ok, JSON.stringify(r))
  return r.conference
}

test('C01-D01 rascunho aceita conteúdo incompleto; Unicode NFC; espaços → null; campos desconhecidos recusados', () => {
  const r = validateConferenceContent({ justification: '  Café  ', documentaryStatus: '   ' })
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.content.justification, 'Café')
    assert.equal(r.content.documentaryStatus, null)
    assert.equal(r.content.workPlanId, null)
    assert.deepEqual(r.content.supersedes, [])
  }
  assert.deepEqual(validateConferenceContent({ extra: 1 }), { ok: false, fields: { extra: 'unknown-field' } })
  assert.equal(validateConferenceContent({ workPlanId: 'v1' }).ok, false)
  assert.equal(validateConferenceContent({ periodStart: '2026-02-30' }).ok, false)
  assert.deepEqual(validateConferenceContent({ periodStart: '2026-05-01', periodEnd: '2026-04-01' }), { ok: false, fields: { periodEnd: 'invalid-interval' } })
  assert.equal(validateConferenceContent({ justification: 'a\u0000b' }).ok, false)
  assert.equal(validateConferenceContent({ justification: 'x'.repeat(2001) }).ok, false)
  assert.equal(validateConferenceContent({ supersedes: [id(1), id(1)] }).ok, false)
  assert.equal(validateConferenceContent({ supersedes: ['outra'] }).ok, false)
})

test('C01-D02 conclusão exige versão, intervalo, situação, justificativa e referência (upload opcional)', () => {
  const r = checkConferenceFinalization(draft(1, { justification: null, documentReference: null, periodEnd: null }), [], chain)
  assert.equal(r.ok, false)
  if (!r.ok) assert.deepEqual(r.fields, { justification: 'required', documentReference: 'required', periodEnd: 'required' })
  const ok = checkConferenceFinalization(draft(1), [], chain)
  assert.ok(ok.ok)
  if (ok.ok) assert.deepEqual(ok.conference.chainSnapshot.map((c) => c.id), ['original', 'v2'])
  assert.deepEqual(checkConferenceFinalization(draft(1, { workPlanId: 'v3' }), [], chain), { ok: false, reason: 'version-not-finalized' })
  const inRegistration: VersionTimelineEntry = { ...v2, id: 'v3', sequence: 3, registrationStatus: 'in-registration', activationStatus: null }
  assert.deepEqual(checkConferenceFinalization(draft(1, { workPlanId: 'v3' }), [], [...chain, inRegistration]), { ok: false, reason: 'version-not-finalized' })
})

const ctx = (uid: string, extra: Partial<NonNullable<AuthorizationContext['organization']>> = {}, member: Partial<NonNullable<AuthorizationContext['membership']>> = {}): AuthorizationContext => ({
  uid, oscId: 'oscA',
  organization: { id: 'oscA', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin', ...extra },
  membership: { uid, status: 'active', permissions: [], canManagePermissions: false, ...member },
})
const tc = { instrument: 'termo-colaboracao' as const, administrativeStatus: 'em-execucao' as const }

test('C01-D03 somente o administrador único gerencia; financial.edit, delegado e inativo não', () => {
  assert.deepEqual(decideConferenceAccess(ctx('admin'), tc, 'manage'), { allowed: true, authority: 'administrator' })
  assert.deepEqual(decideConferenceAccess(ctx('editor', {}, { permissions: ['financial.edit', 'financial.view'] }), tc, 'manage'), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(decideConferenceAccess(ctx('delegate', {}, { canManagePermissions: true }), tc, 'manage'), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(decideConferenceAccess(ctx('admin', {}, { status: 'inactive' }), tc, 'manage'), { allowed: false, reason: 'membership-inactive' })
  // Perda da competência: o administrador mudou.
  assert.deepEqual(decideConferenceAccess(ctx('admin', { administratorUid: 'novo' }), tc, 'manage'), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(decideConferenceAccess(ctx('admin', { commercialStatus: 'suspended' }), tc, 'manage'), { allowed: false, reason: 'commercial-suspension' })
  assert.deepEqual(decideConferenceAccess(ctx('admin', { commercialStatus: 'suspended' }), tc, 'consult'), { allowed: true, authority: 'administrator' })
  assert.deepEqual(decideConferenceAccess(ctx('admin'), null, 'manage'), { allowed: false, reason: 'partnership-not-found' })
  assert.deepEqual(decideConferenceAccess(ctx('admin'), { ...tc, instrument: 'acordo-cooperacao' }, 'manage'), { allowed: false, reason: 'financial-not-applicable' })
  assert.deepEqual(decideConferenceAccess(ctx('admin'), { ...tc, administrativeStatus: 'arquivada' }, 'manage'), { allowed: false, reason: 'partnership-archived' })
  assert.deepEqual(decideConferenceAccess({ ...ctx('admin'), uid: null }, tc, 'manage'), { allowed: false, reason: 'not-authenticated' })
})

test('C01-D04 rascunho não produz efeito; finalizada aplica somente dentro do intervalo', () => {
  assert.deepEqual(resolveConferenceOn([draft(1)], chain, '2026-04-01'), { status: 'conference-required' })
  const c = fin(1)
  assert.deepEqual(resolveConferenceOn([c], chain, '2026-04-01'), { status: 'resolved', workPlanId: 'v2', conferenceIds: [c.id] })
  assert.deepEqual(resolveConferenceOn([c], chain, '2026-02-28'), { status: 'conference-required' })
  assert.deepEqual(resolveConferenceOn([c], chain, '2026-07-01'), { status: 'conference-required' })
  assert.equal(resolveConferenceOn([c], chain, '2026-03-01').status, 'resolved')
  assert.equal(resolveConferenceOn([c], chain, '2026-06-30').status, 'resolved')
})

test('C01-D05 revalidação: aplicável, não aplicável e indeterminada (sem alterar datas)', () => {
  const c = fin(1)
  assert.equal(revalidateConference(c, chain), 'applicable')
  // Sucessão cadastral normal de v2 → superseded por v3 com efeitos posteriores ao intervalo.
  const v3late: VersionTimelineEntry = { id: 'v3', sequence: 3, registrationStatus: 'finalized', activationStatus: 'active', effectiveDate: '2026-09-01', activatedAt: null }
  assert.equal(revalidateConference(c, [original, { ...v2, activationStatus: 'superseded' }, v3late]), 'applicable')
  // Nova versão com efeitos dentro do intervalo → indeterminada.
  assert.equal(revalidateConference(c, [original, { ...v2, activationStatus: 'superseded' }, { ...v3late, effectiveDate: '2026-05-01' }]), 'indeterminate')
  // Nova versão sem data de efeitos → indeterminada.
  assert.equal(revalidateConference(c, [original, { ...v2, activationStatus: 'superseded' }, { ...v3late, effectiveDate: null }]), 'indeterminate')
  // Versão em cadastramento é ignorada.
  assert.equal(revalidateConference(c, [...chain, { ...v3late, registrationStatus: 'in-registration', activationStatus: null }]), 'applicable')
  // Data de efeitos de v2 informada depois da conclusão → elemento examinado mudou.
  assert.equal(revalidateConference(c, [original, { ...v2, effectiveDate: '2026-03-15' }]), 'indeterminate')
  // Versão indicada desaparece da cadeia finalizada → não aplicável.
  assert.equal(revalidateConference(c, [original]), 'not-applicable')
  // Ativação regressiva (superseded → active) → indeterminada.
  assert.equal(revalidateConference(fin(2, {}, [original, { ...v2, activationStatus: 'superseded' }, v3late]), chain.concat(v3late)), 'indeterminate')
  assert.equal(resolveConferenceOn([c], [original], '2026-04-01').status, 'conference-not-applicable')
  assert.equal(resolveConferenceOn([c], [original, { ...v2, effectiveDate: '2026-03-15' }], '2026-04-01').status, 'conference-indeterminate')
})

test('C01-D06 substituição total e parcial preserva a anterior e respeita o recorte', () => {
  const old = fin(1, { workPlanId: 'original' })
  const total = checkConferenceFinalization(draft(2, { supersedes: [old.id] }), [old], chain)
  assert.ok(total.ok)
  if (!total.ok) return
  assert.deepEqual(effectiveConferencesOn([old, total.conference], '2026-04-01').map((c) => c.id), [id(2)])
  const partial = checkConferenceFinalization(draft(3, { supersedes: [old.id], periodStart: '2026-05-01' }), [old], chain)
  assert.ok(partial.ok)
  if (!partial.ok) return
  assert.deepEqual(resolveConferenceOn([old, partial.conference], chain, '2026-04-01'), { status: 'resolved', workPlanId: 'original', conferenceIds: [old.id] })
  assert.deepEqual(resolveConferenceOn([old, partial.conference], chain, '2026-05-15'), { status: 'resolved', workPlanId: 'v2', conferenceIds: [id(3)] })
  assert.equal(old.status, 'finalized')
})

test('C01-D07 substituição inválida: rascunho, inexistente, autorreferência e sem sobreposição', () => {
  const old = fin(1)
  assert.deepEqual(checkConferenceFinalization(draft(2, { supersedes: [id(9)] }), [old], chain), { ok: false, reason: 'supersede-invalid' })
  assert.deepEqual(checkConferenceFinalization(draft(2, { supersedes: [id(3)] }), [old, draft(3)], chain), { ok: false, reason: 'supersede-invalid' })
  assert.deepEqual(checkConferenceFinalization(draft(2, { supersedes: [id(2)] }), [old], chain), { ok: false, reason: 'supersede-invalid' })
  assert.deepEqual(checkConferenceFinalization(draft(2, { supersedes: [old.id], periodStart: '2026-08-01', periodEnd: '2026-08-31' }), [old], chain), { ok: false, reason: 'supersede-invalid' })
})

test('C01-D08 conflitos: sobreposição parcial com versões diferentes bloqueia; mesma versão não', () => {
  const a = fin(1, { workPlanId: 'original' })
  const conflict = checkConferenceFinalization(draft(2, { periodStart: '2026-06-01', periodEnd: '2026-09-30' }), [a], chain)
  assert.deepEqual(conflict, { ok: false, reason: 'conference-conflict', conflictingIds: [a.id] })
  // Sem sobreposição: aceita.
  assert.ok(checkConferenceFinalization(draft(2, { periodStart: '2026-07-01', periodEnd: '2026-09-30' }), [a], chain).ok)
  // Mesma versão sobreposta: aceita, e o uso registra as duas conferências.
  const same = checkConferenceFinalization(draft(2, { workPlanId: 'original', periodStart: '2026-06-01', periodEnd: '2026-09-30' }), [a], chain)
  assert.ok(same.ok)
  if (same.ok) assert.deepEqual(resolveConferenceOn([a, same.conference], chain, '2026-06-15'), { status: 'resolved', workPlanId: 'original', conferenceIds: [a.id, id(2)] })
  // Estado conflitante gravado (ex.: dados legados): uso bloqueado, nunca “a mais recente”.
  const b = fin(2, { periodStart: '2026-06-01' })
  assert.deepEqual(resolveConferenceOn([a, b], chain, '2026-06-15'), { status: 'conference-conflict' })
  assert.equal(resolveConferenceOn([a, b], chain, '2026-05-15').status, 'resolved')
})

test('C01-D09 aritmética de datas civis', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.deepEqual(chainSnapshotOf([v2, original]).map((c) => c.sequence), [1, 2])
})
