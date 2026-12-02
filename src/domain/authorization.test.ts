/** Testes do catálogo e do avaliador de autorização (DEV-01.3) — `npm test`. Lógica pura. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GRANTABLE_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_MODULES,
  evaluate,
  sanitizePermissions,
  type AuthorizationContext,
  type MembershipFacts,
  type OrganizationFacts,
} from './authorization.ts'

const osc: OrganizationFacts = { id: 'osc-a', registrationStatus: 'active', commercialStatus: 'active', administratorUid: 'admin' }
const member = (uid: string, extra: Partial<MembershipFacts> = {}): MembershipFacts => ({
  uid, status: 'active', permissions: [], canManagePermissions: false, ...extra,
})
const ctx = (m: MembershipFacts | null, o: OrganizationFacts | null = osc, uid = m?.uid ?? null): AuthorizationContext => ({
  uid, oscId: 'osc-a', organization: o, membership: m,
})

test('Catálogo: IDs estáveis, únicos, por módulo, sem identificadores genéricos', () => {
  const ids = PERMISSION_CATALOG.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
  const modules = new Set(PERMISSION_MODULES.map((m) => m.id))
  for (const entry of PERMISSION_CATALOG) {
    assert.match(entry.id, /^[a-z-]+\.[a-z-]+$/)
    assert.ok(modules.has(entry.module))
    assert.ok(entry.id.startsWith(`${entry.module}.`))
  }
  for (const generic of ['admin', 'administrator', 'superuser', 'all', '*', 'root', 'owner']) {
    assert.equal(ids.some((id) => id === generic || id.endsWith(`.${generic}`) || id.endsWith('.*')), false, generic)
  }
  // Pendentes de especificação nunca são concedíveis.
  for (const entry of PERMISSION_CATALOG.filter((p) => p.status !== 'grantable')) {
    assert.equal((GRANTABLE_PERMISSIONS as readonly string[]).includes(entry.id), false)
  }
})

test('sanitizePermissions: legado, textos livres e tipos inválidos não concedem nada', () => {
  assert.deepEqual(sanitizePermissions(undefined), [])
  assert.deepEqual(sanitizePermissions('partnerships.view'), [])
  assert.deepEqual(sanitizePermissions(['admin', 'all', '*', 'execution.edit', 7, null]), []) // DEC-PAR-001 e DEV-R01-P01: exemplo pendente trocado
  assert.deepEqual(sanitizePermissions(['documents.view', 'partnerships.view', 'documents.view']), ['partnerships.view', 'documents.view'])
})

test('Identidade e vínculo: autenticação isolada não autoriza', () => {
  assert.deepEqual(evaluate(ctx(null, osc, null), { kind: 'list-members' }), { allowed: false, reason: 'not-authenticated' })
  assert.deepEqual(evaluate(ctx(null, osc, 'u1'), { kind: 'view-own-permissions' }), { allowed: false, reason: 'no-membership' })
  assert.deepEqual(evaluate(ctx(member('u1'), osc, 'u2'), { kind: 'view-own-permissions' }), { allowed: false, reason: 'no-membership' })
  assert.deepEqual(evaluate({ ...ctx(member('u1')), oscId: 'osc-b' }, { kind: 'view-own-permissions' }), { allowed: false, reason: 'organization-mismatch' })
  assert.deepEqual(evaluate(ctx(member('u1', { status: 'inactive' })), { kind: 'view-own-permissions' }), { allowed: false, reason: 'membership-inactive' })
  assert.deepEqual(evaluate(ctx(member('u1'), { ...osc, registrationStatus: 'pending' }), { kind: 'view-own-permissions' }), { allowed: false, reason: 'organization-not-active' })
})

test('Administrador vem só de administratorUid; delegação não é administração', () => {
  const admin = member('admin')
  const delegate = member('d1', { canManagePermissions: true })
  const target = member('t1')
  assert.deepEqual(evaluate(ctx(admin), { kind: 'grant-delegation', target }), { allowed: true, authority: 'administrator' })
  assert.deepEqual(evaluate(ctx(delegate), { kind: 'grant-delegation', target }), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(evaluate(ctx(delegate), { kind: 'revoke-delegation', target: member('d2', { canManagePermissions: true }) }), { allowed: false, reason: 'not-administrator' })
  assert.deepEqual(evaluate(ctx(member('u1')), { kind: 'grant-permission', target, permission: 'partnerships.view' }), { allowed: false, reason: 'not-authorized' })
  // OSC sem administrador designado: ninguém é administrador.
  assert.deepEqual(evaluate(ctx(member('u1'), { ...osc, administratorUid: null }), { kind: 'list-members' }), { allowed: false, reason: 'not-authorized' })
})

test('Concessão: permissão válida, alvo ativo, sem autoconcessão; delegado não altera o administrador', () => {
  const admin = member('admin')
  const delegate = member('d1', { canManagePermissions: true })
  const target = member('t1')
  const grant = (actor: MembershipFacts, t: MembershipFacts | null, permission: unknown = 'partnerships.view') =>
    evaluate(ctx(actor), { kind: 'grant-permission', target: t, permission })
  assert.equal(grant(admin, target).allowed, true)
  assert.equal(grant(delegate, target).allowed, true)
  assert.deepEqual(grant(delegate, delegate), { allowed: false, reason: 'self-modification' })
  assert.deepEqual(grant(admin, admin), { allowed: false, reason: 'self-modification' })
  assert.deepEqual(grant(delegate, admin), { allowed: false, reason: 'target-is-administrator' })
  assert.deepEqual(grant(admin, null), { allowed: false, reason: 'target-not-member' })
  assert.deepEqual(grant(admin, member('t2', { status: 'inactive' })), { allowed: false, reason: 'target-not-active' })
  for (const bad of ['execution.edit', 'admin', 'all', '*', '', 42]) {
    assert.deepEqual(grant(admin, target, bad), { allowed: false, reason: 'invalid-permission' })
  }
  // Revogação de vínculo inativo é permitida (reduz privilégios).
  assert.equal(evaluate(ctx(admin), { kind: 'revoke-permission', target: member('t2', { status: 'inactive' }), permission: 'partnerships.view' }).allowed, true)
})

test('Suspensão comercial: bloqueia alterações e operação; administrador mantém só a consulta', () => {
  const suspended = { ...osc, commercialStatus: 'suspended' }
  const admin = member('admin')
  const delegate = member('d1', { canManagePermissions: true })
  const op = member('o1', { permissions: ['partnerships.view'] })
  const target = member('t1')
  assert.deepEqual(evaluate(ctx(admin, suspended), { kind: 'list-members' }), { allowed: true, authority: 'administrator' })
  assert.deepEqual(evaluate(ctx(delegate, suspended), { kind: 'list-members' }), { allowed: false, reason: 'commercial-suspension' })
  for (const kind of ['grant-permission', 'revoke-permission'] as const) {
    assert.deepEqual(evaluate(ctx(admin, suspended), { kind, target, permission: 'partnerships.view' }), { allowed: false, reason: 'commercial-suspension' })
  }
  assert.deepEqual(evaluate(ctx(admin, suspended), { kind: 'grant-delegation', target }), { allowed: false, reason: 'commercial-suspension' })
  assert.deepEqual(evaluate(ctx(op, suspended), { kind: 'operate', permission: 'partnerships.view' }), { allowed: false, reason: 'commercial-suspension' })
  assert.equal(evaluate(ctx(op, suspended), { kind: 'view-own-permissions' }).allowed, true)
})

test('Operação futura exige permissão individual; administrador não tem permissões implícitas', () => {
  const op = member('o1', { permissions: ['partnerships.view'] })
  assert.equal(evaluate(ctx(op), { kind: 'operate', permission: 'partnerships.view' }).allowed, true)
  assert.deepEqual(evaluate(ctx(op), { kind: 'operate', permission: 'financial.view' }), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(evaluate(ctx(member('admin')), { kind: 'operate', permission: 'partnerships.view' }), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(evaluate(ctx(op), { kind: 'operate', permission: 'execution.edit' }), { allowed: false, reason: 'invalid-permission' })
  // DEC-PAR-001: partnerships.edit é concedível; sem concessão individual, é negada.
  assert.deepEqual(evaluate(ctx(op), { kind: 'operate', permission: 'partnerships.edit' }), { allowed: false, reason: 'permission-not-granted' })
})

test('DEV-R01-P01 (CT-05) — financial.edit concedível, independente e sem concessão implícita', () => {
  const entry = PERMISSION_CATALOG.find((p) => p.id === 'financial.edit')
  assert.equal(entry?.status, 'grantable')
  assert.equal(entry?.module, 'financial')
  assert.ok((GRANTABLE_PERMISSIONS as readonly string[]).includes('financial.edit'))
  assert.deepEqual(sanitizePermissions(['financial.edit']), ['financial.edit'])
  // Demais pendentes permanecem não concedíveis.
  for (const id of ['users.invite', 'execution.edit', 'documents.edit', 'accountability.edit']) {
    assert.equal(PERMISSION_CATALOG.find((p) => p.id === id)?.status, 'pending-specification', id)
  }
  const viewer = member('v1', { permissions: ['financial.view'] })
  const editor = member('e1', { permissions: ['financial.edit'] })
  const operate = (m: MembershipFacts, o: OrganizationFacts = osc) => evaluate(ctx(m, o), { kind: 'operate', permission: 'financial.edit' })
  const consult = (m: MembershipFacts) => evaluate(ctx(m), { kind: 'consult', permission: 'financial.view' })
  // Independência entre view e edit.
  assert.deepEqual(operate(viewer), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(consult(editor), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(operate(editor), { allowed: true, authority: 'member' })
  // Nenhuma concessão automática: sem permissão individual, administrador e delegado são negados.
  assert.deepEqual(operate(member('u0')), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(operate(member('admin')), { allowed: false, reason: 'permission-not-granted' })
  assert.deepEqual(operate(member('d1', { canManagePermissions: true })), { allowed: false, reason: 'permission-not-granted' })
  // Vínculo inativo e suspensão comercial.
  assert.deepEqual(operate(member('e2', { status: 'inactive', permissions: ['financial.edit'] })), { allowed: false, reason: 'membership-inactive' })
  assert.deepEqual(operate(editor, { ...osc, commercialStatus: 'suspended' }), { allowed: false, reason: 'commercial-suspension' })
  assert.deepEqual(operate(member('admin', { permissions: ['financial.edit'] }), { ...osc, commercialStatus: 'suspended' }), { allowed: false, reason: 'commercial-suspension' })
  // Mecanismo de concessão existente: administrador ou delegado concede a alvo ativo.
  assert.equal(evaluate(ctx(member('admin')), { kind: 'grant-permission', target: member('t1'), permission: 'financial.edit' }).allowed, true)
  assert.equal(evaluate(ctx(member('d1', { canManagePermissions: true })), { kind: 'grant-permission', target: member('t1'), permission: 'financial.edit' }).allowed, true)
  assert.deepEqual(evaluate(ctx(member('m1')), { kind: 'grant-permission', target: member('t1'), permission: 'financial.edit' }), { allowed: false, reason: 'not-authorized' })
})
