/**
 * DEV-R02-M01-P03 — Interface das Conferências Administrativas (Vitest + jsdom). Auth, Firestore e a API
 * de conferências são SIMULADOS (dados fictícios, sem rede). A autorização real, a imutabilidade e a
 * revalidação são verificadas em tests/server/revenuePlanConferences.server.test.ts; aqui, a interface.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { memberPath, OSCS, USERS } from '../../../../tests/support/organizationFixtures.ts'
import { PERMISSION_USERS } from '../../../../tests/support/permissionFixtures.ts'
import { renderOscApp, type RenderOptions, type TestUser } from '../../../../tests/support/renderOscApp.tsx'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { createMemorySelectionStorage } from '../../../services/organizations/selectionStorage.ts'
import type { ConferenceFailure, ConferenceInput, ConferenceView, RevenuePlanConferencesApi } from '../../../services/revenuePlanConferences/types.ts'
import { RevenuePlanBlockNotice } from './RevenuePlanBlockNotice.tsx'
import { blockAudience, conferenceBlockOf } from './revenuePlanBlock.ts'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

const ALFA = OSCS.ALFA.id
const P = 'pAlfaColaboracao06'
const ADMIN = USERS.MULTI
const OP = PERMISSION_USERS.OPERATOR
const rpc = (n: number) => `rpc_${n.toString(16).padStart(64, '0')}`
const A = rpc(0xa1)
const B = rpc(0xb2)
const D = rpc(0xd4)

function conference(id: string, over: Partial<ConferenceView> = {}): ConferenceView {
  return {
    id,
    status: 'finalized',
    workPlanId: 'original',
    periodStart: '2026-03-01',
    periodEnd: '2026-06-30',
    documentaryStatus: 'Aditivo assinado sem data de efeitos.',
    justification: `Fundamentação fictícia própria de ${id.slice(-4)}.`,
    documentReference: 'Processo fictício 001/2026, fls. 10-12',
    supersedes: [],
    supersededBy: [],
    revalidation: 'applicable',
    createdBy: ADMIN.uid,
    finalizedBy: ADMIN.uid,
    finalizedAt: '2026-04-10T12:00:00.000Z',
    revision: 2,
    createdAt: '2026-04-09T12:00:00.000Z',
    updatedBy: ADMIN.uid,
    updatedAt: '2026-04-10T12:00:00.000Z',
    ...over,
  }
}
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('valor esperado ausente')
  return value
}
const draft = (id: string, over: Partial<ConferenceView> = {}) =>
  conference(id, { status: 'draft', revalidation: null, finalizedBy: null, finalizedAt: null, documentReference: null, revision: 1, ...over })

/** API simulada: guarda estado, registra chamadas e permite injetar falhas por operação. */
function fakeApi(initial: ConferenceView[], { viewer = 'admin' as 'admin' | 'financial' } = {}) {
  const store = new Map(initial.map((c) => [c.id, c]))
  const calls: { op: string; args: unknown[] }[] = []
  const failNext: Partial<Record<'list' | 'get' | 'create' | 'update' | 'finalize', ConferenceFailure>> = {}
  /** Leituras repetem a falha até serem liberadas (o StrictMode executa os efeitos duas vezes). */
  const failReads: Partial<Record<'list' | 'get', ConferenceFailure>> = {}
  let counter = 0x100
  const visible = (c: ConferenceView) => viewer === 'admin' || c.status === 'finalized'
  const take = (op: keyof typeof failNext) => {
    const f = failNext[op]
    failNext[op] = undefined
    return f
  }
  const api: RevenuePlanConferencesApi = {
    async list(...args) {
      calls.push({ op: 'list', args })
      return failReads.list ?? { ok: true, items: [...store.values()].filter(visible) }
    },
    async get(...args) {
      calls.push({ op: 'get', args })
      const c = store.get(args[2])
      return failReads.get ?? (c && visible(c) ? { ok: true, conference: c } : { ok: false, error: 'not-found', status: 404 })
    },
    async create(oscId, partnershipId, requestId, data) {
      calls.push({ op: 'create', args: [oscId, partnershipId, requestId, data] })
      const f = take('create')
      if (f) return f
      const id = rpc(counter++)
      store.set(id, draft(id, { ...data, documentReference: data.documentReference, revision: 1 }))
      return { ok: true, conference: { id, revision: 1, changed: true } }
    },
    async update(oscId, partnershipId, id, expectedRevision, requestId, data) {
      calls.push({ op: 'update', args: [oscId, partnershipId, id, expectedRevision, requestId, data] })
      const f = take('update')
      if (f) return f
      const c = must(store.get(id))
      if (c.revision !== expectedRevision) return { ok: false, error: 'stale', status: 409, revision: c.revision ?? undefined }
      store.set(id, { ...c, ...data, revision: expectedRevision + 1 })
      return { ok: true, conference: { id, revision: expectedRevision + 1, changed: true } }
    },
    async finalize(oscId, partnershipId, id, expectedRevision, requestId) {
      calls.push({ op: 'finalize', args: [oscId, partnershipId, id, expectedRevision, requestId] })
      const f = take('finalize')
      if (f) return f
      const c = must(store.get(id))
      store.set(id, { ...c, status: 'finalized', revalidation: 'applicable', finalizedBy: ADMIN.uid, finalizedAt: '2026-05-01T12:00:00.000Z', revision: expectedRevision + 1 })
      return { ok: true, conference: { id, revision: expectedRevision + 1, changed: true } }
    },
  }
  return { api, store, calls, failNext, failReads, ops: () => calls.map((c) => c.op) }
}

/** Administrador de ALFA (sem `financial.view`) com ALFA já selecionada; permissões extras opcionais. */
function adminOptions(permissions: string[] = [], extra: RenderOptions = {}): RenderOptions {
  const storage = createMemorySelectionStorage()
  storage.write(ADMIN.uid, ALFA)
  return { storage, forge: { permissions }, ...extra }
}
function operatorOptions(permissions: string[], extra: RenderOptions = {}): RenderOptions {
  return {
    ...extra,
    prepare: (db) => {
      const path = memberPath({ oscId: ALFA, uid: OP.uid })
      db.docs.set(path, { ...db.docs.get(path), permissions })
    },
  }
}
function open(hash: string, user: TestUser, options: RenderOptions) {
  window.location.hash = `#/parcerias/${P}/receitas/conferencias${hash}`
  return renderOscApp(user, options)
}
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 2, name })

describe('Acesso e visibilidade (DEC-AUD-M01-012/B)', () => {
  it('P03-U01 — administrador sem financial.view consulta rascunhos e concluídas; nenhuma permissão implícita', async () => {
    const f = fakeApi([conference(A), draft(D)])
    const { fakeDb } = open('', ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferências da parceria')
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Nova conferência' })).toBeTruthy()
    expect(screen.getByText('Execução Financeira')).toBeTruthy()
    expect(f.calls[0]).toEqual({ op: 'list', args: [ALFA, P] })
    // Nenhuma permissão foi gravada no vínculo do administrador.
    expect(fakeDb.docs.get(memberPath({ oscId: ALFA, uid: ADMIN.uid }))?.permissions).toEqual([])
  })

  it('P03-U02 — financial.view: somente concluídas, sem ações de gestão; rascunho por URL é "não localizado"', async () => {
    const f = fakeApi([conference(A), draft(D)], { viewer: 'financial' })
    open('', OP, operatorOptions(['financial.view'], { conferences: f.api }))
    await heading('Conferências da parceria')
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(1)
    expect(screen.getByText(/Você consulta somente as conferências concluídas/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nova conferência' })).toBeNull()
    cleanup()
    open(`/${D}`, OP, operatorOptions(['financial.view'], { conferences: f.api }))
    expect(await heading('Conferência não localizada')).toBeTruthy()
    expect(screen.getByText('Conferência não localizada.')).toBeTruthy()
  })

  it('P03-U03 — somente financial.edit: acesso negado sem chamar a API; sem item no menu', async () => {
    const f = fakeApi([conference(A)])
    open('', OP, operatorOptions(['partnerships.view', 'financial.edit'], { conferences: f.api }))
    expect(await screen.findByText(/exige a permissão individual “Consultar gestão financeira”/)).toBeTruthy()
    expect(f.calls).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /Conferências administrativas/ })).toBeNull()
  })

  it('P03-U04 — endereço inválido: resposta neutra, sem chamada à API', async () => {
    const f = fakeApi([conference(A)])
    open('/qualquer/coisa', ADMIN, adminOptions([], { conferences: f.api }))
    expect(await screen.findByText('Endereço não localizado.')).toBeTruthy()
    expect(f.calls).toHaveLength(0)
  })

  it('P03-U05 — financial.view sem gestão: criação por URL direta é bloqueada', async () => {
    const f = fakeApi([conference(A)], { viewer: 'financial' })
    open('/nova', OP, operatorOptions(['financial.view'], { conferences: f.api }))
    expect(await screen.findByText(/competência exclusiva do administrador/)).toBeTruthy()
    expect(f.ops()).not.toContain('create')
    expect(screen.queryByRole('button', { name: 'Concluir conferência' })).toBeNull()
  })
})

describe('Rascunho, edição e conclusão direta (DEC-UI-CONF-002/A e 004/A)', () => {
  it('P03-U06 — cria rascunho incompleto, segue para edição e retoma do servidor', async () => {
    const f = fakeApi([])
    open('/nova', ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Nova conferência')
    // Três seções do formulário único.
    expect(screen.getAllByRole('group').map((g) => g.querySelector('legend')?.textContent)).toEqual(['1. Versão e intervalo', '2. Fundamentação documental', '3. Substituições'])
    // Sem work-plan.view: identificação manual, sinalizada como NÃO verificada.
    expect(screen.getByText(/NÃO é verificada pela interface/)).toBeTruthy()
    fill('Versão do Plano de Trabalho', 'v2')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    expect(await heading('Editar rascunho')).toBeTruthy()
    expect(screen.getByText(/Rascunho criado/)).toBeTruthy()
    const create = must(f.calls.find((c) => c.op === 'create'))
    expect((create.args[3] as ConferenceInput).workPlanId).toBe('v2')
    expect((create.args[3] as ConferenceInput).justification).toBeNull()
    expect(window.location.hash).toMatch(/\/receitas\/conferencias\/rpc_[0-9a-f]{64}\/editar$/)
    expect((screen.getByLabelText('Versão do Plano de Trabalho') as HTMLInputElement).value).toBe('v2')
  })

  it('P03-U20 — com work-plan.view: seleção entre versões FINALIZADAS; sem a permissão, nenhuma leitura do Plano', async () => {
    const f = fakeApi([])
    const { workPlans } = open(
      '/nova',
      ADMIN,
      adminOptions(['work-plan.view'], {
        conferences: f.api,
        workPlans: [
          { oscId: ALFA, partnershipId: P, status: 'finalized' },
          { oscId: ALFA, partnershipId: P, sequence: 2, status: 'in-registration' },
        ],
      }),
    )
    await heading('Nova conferência')
    const select = (await screen.findByLabelText('Versão do Plano de Trabalho')) as HTMLSelectElement
    expect(select.tagName).toBe('SELECT')
    expect([...select.options].map((o) => o.textContent)).toEqual(['Não informada', 'Versão original (original)'])
    expect(workPlans.reads.length).toBeGreaterThan(0)
    cleanup()
    const second = open('/nova', ADMIN, adminOptions([], { conferences: fakeApi([]).api, workPlans: [{ oscId: ALFA, partnershipId: P, status: 'finalized' }] }))
    await heading('Nova conferência')
    expect(screen.getByLabelText('Versão do Plano de Trabalho').tagName).toBe('INPUT')
    expect(second.workPlans.reads).toEqual([])
  })

  it('P03-U07 — conclusão direta, sem modal: salva alterações pendentes e conclui com a revisão nova', async () => {
    const f = fakeApi([draft(D)])
    open(`/${D}/editar`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Editar rascunho')
    fill('Referência documental', 'Processo fictício 002/2026')
    fireEvent.click(screen.getByRole('button', { name: 'Concluir conferência' }))
    expect(await heading('Conferência concluída')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(f.ops().filter((o) => o !== 'list' && o !== 'get')).toEqual(['update', 'finalize'])
    const update = must(f.calls.find((c) => c.op === 'update'))
    const finalize = must(f.calls.find((c) => c.op === 'finalize'))
    expect(update.args[3]).toBe(1)
    expect(finalize.args[3]).toBe(2)
    expect(screen.getByText(/Conferência concluída. O registro agora é imutável/)).toBeTruthy()
    expect(screen.getByText(/registro imutável/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Continuar edição' })).toBeNull()
  })

  it('P03-U08 — conclusão recusada (campos): formulário mantido, erros ligados aos campos, foco no alerta', async () => {
    const f = fakeApi([draft(D)])
    f.failNext.finalize = { ok: false, error: 'invalid-conference', status: 422, fields: { documentReference: 'required' } }
    open(`/${D}/editar`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Editar rascunho')
    fireEvent.click(screen.getByRole('button', { name: 'Concluir conferência' }))
    const alert = await screen.findByRole('alert')
    const field = screen.getByLabelText('Referência documental')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(field.getAttribute('aria-describedby')).toContain('documentReference-error')
    expect(screen.getByText('Obrigatório para concluir.')).toBeTruthy()
    await waitFor(() => expect(alert.parentElement?.contains(document.activeElement) || document.activeElement === alert.parentElement).toBe(true))
    expect(f.ops()).not.toContain('update') // nada pendente: conclui direto
  })

  it('P03-U09 — revisão desatualizada: dados locais preservados e recarga somente explícita', async () => {
    const f = fakeApi([draft(D)])
    open(`/${D}/editar`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Editar rascunho')
    f.store.set(D, { ...must(f.store.get(D)), revision: 5, justification: 'Alterada em outra sessão.' })
    fill('Fundamentação administrativa', 'Texto local do usuário.')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    expect(await screen.findByText(/alterada em outra sessão depois que você a abriu/)).toBeTruthy()
    expect((screen.getByLabelText('Fundamentação administrativa') as HTMLTextAreaElement).value).toBe('Texto local do usuário.')
    fireEvent.click(screen.getByRole('button', { name: /Recarregar do servidor/ }))
    await waitFor(() => expect((screen.getByLabelText('Fundamentação administrativa') as HTMLTextAreaElement).value).toBe('Alterada em outra sessão.'))
  })

  it('P03-U10 — falha de rede: nada presumido; nova tentativa reutiliza o mesmo requestId', async () => {
    const f = fakeApi([])
    f.failNext.create = { ok: false, error: 'network', status: null }
    open('/nova', ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Nova conferência')
    fill('Data inicial', '2026-03-01')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    expect(await screen.findByText(/Sem resposta do servidor/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    await heading('Editar rascunho')
    const creates = f.calls.filter((c) => c.op === 'create')
    expect(creates).toHaveLength(2)
    expect(must(creates[0]).args[2]).toBe(must(creates[1]).args[2])
  })

  it('P03-U11 — sessão expirada e conflito entre conferências exibem orientação e vínculos', async () => {
    const f = fakeApi([conference(A), draft(D)])
    f.failNext.finalize = { ok: false, error: 'conference-conflict', status: 409, conflictingIds: [A] }
    open(`/${D}/editar`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Editar rascunho')
    fireEvent.click(screen.getByRole('button', { name: 'Concluir conferência' }))
    const link = await screen.findByRole('button', { name: /Ver conferência conflitante/ })
    f.failNext.update = { ok: false, error: 'session-expired', status: 401 }
    fill('Data final', '2026-07-31')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    expect(await screen.findByText(/Sua sessão expirou/)).toBeTruthy()
    expect(link).toBeTruthy()
  })
})

describe('Consulta, substituição e aplicabilidade (DEC-UI-CONF-003/B e 005/A)', () => {
  it('P03-U12 — concluída em leitura; edição por URL direta é recusada com orientação', async () => {
    const f = fakeApi([conference(A)])
    open(`/${A}/editar`, ADMIN, adminOptions([], { conferences: f.api }))
    expect(await screen.findByText(/Conferência concluída é imutável e não pode ser editada/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Salvar rascunho' })).toBeNull()
    expect(screen.queryByLabelText('Fundamentação administrativa')).toBeNull()
  })

  it('P03-U13 — substitutiva parte dos detalhes: supersedes preenchido e fundamentação NÃO copiada', async () => {
    const f = fakeApi([conference(A)])
    open(`/${A}`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferência concluída')
    fireEvent.click(screen.getByRole('button', { name: 'Criar conferência substitutiva' }))
    await heading('Nova conferência substitutiva')
    expect(window.location.hash).toBe(`#/parcerias/${P}/receitas/conferencias/nova/substitui/${A}`)
    const group = screen.getByRole('group', { name: '3. Substituições' })
    expect((within(group).getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Fundamentação administrativa') as HTMLTextAreaElement).value).toBe('')
    expect((screen.getByLabelText('Situação documental examinada') as HTMLTextAreaElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    await heading('Editar rascunho')
    expect((must(f.calls.find((c) => c.op === 'create')).args[3] as ConferenceInput).supersedes).toEqual([A])
  })

  it('P03-U14 — histórico navega por supersedes/supersededBy e indica substituição parcial', async () => {
    const f = fakeApi([
      conference(A, { supersededBy: [B] }),
      conference(B, { supersedes: [A], periodStart: '2026-05-01', periodEnd: '2026-06-30' }),
    ])
    open(`/${A}`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferência concluída')
    expect(screen.getByText(/Substituição parcial: somente 01\/05\/2026 a 30\/06\/2026/)).toBeTruthy()
    fireEvent.click(must(screen.getAllByRole('button', { name: /^Conferência / }).find((b) => b.textContent?.includes(B.slice(-4)))))
    await waitFor(() => expect(window.location.hash).toBe(`#/parcerias/${P}/receitas/conferencias/${B}`))
    await waitFor(() => expect(screen.getByText(B)).toBeTruthy())
    // Voltar do navegador restaura a conferência anterior.
    window.history.back()
    await waitFor(() => expect(screen.getByText(A)).toBeTruthy())
  })

  it('P03-U15 — situação e aplicabilidade independentes; indeterminada nunca aparece como válida', async () => {
    const f = fakeApi([conference(A, { revalidation: 'indeterminate' }), conference(B, { revalidation: 'not-applicable' }), draft(D)])
    open('', ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferências da parceria')
    const rowOf = (id: string) => must(screen.getAllByRole('row').find((r) => r.textContent?.includes(id.slice(-4)) && r.textContent.includes(id.slice(4, 12))))
    expect(rowOf(A).textContent).toContain('Situação administrativa: Concluída')
    expect(rowOf(A).textContent).toContain('Aplicabilidade: Indeterminada')
    expect(rowOf(A).textContent).not.toContain('Aplicável')
    expect(rowOf(B).textContent).toContain('Aplicabilidade: Não aplicável')
    expect(rowOf(D).textContent).toContain('Situação administrativa: Rascunho')
    expect(rowOf(D).textContent).toContain('Não avaliada (rascunho)')
  })

  it('P03-U16 — documento inválido ou indisponível: nada exibido como válido; nova tentativa explícita', async () => {
    const f = fakeApi([conference(A)])
    f.failReads.list = { ok: false, error: 'invalid-response', status: 200 }
    open('', ADMIN, adminOptions([], { conferences: f.api }))
    expect(await screen.findByText(/fora do formato esperado/)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    f.failReads.list = undefined
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(await heading('Conferências da parceria')).toBeTruthy()
  })
})

describe('Suspensão, troca de OSC e teclado', () => {
  it('P03-U17 — suspensão comercial: administrador consulta; gestão bloqueada', async () => {
    const f = fakeApi([conference(A), draft(D)])
    open('', ADMIN, adminOptions([], { suspendAlfa: true, conferences: f.api }))
    await heading('Conferências da parceria')
    expect(screen.getByText(/OSC em suspensão comercial/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nova conferência' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: `Ver detalhes da conferência ${A.slice(4, 12)}…${A.slice(-4)}` }))
    await heading('Conferência concluída')
    expect(screen.queryByRole('button', { name: 'Criar conferência substitutiva' })).toBeNull()
  })

  it('P03-U18 — troca de OSC descarta o contexto da conferência', async () => {
    const f = fakeApi([conference(A)])
    open(`/${A}`, ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferência concluída')
    fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    await waitFor(() => expect(window.location.hash).toBe('#/parcerias'))
    expect(screen.queryByText(A)).toBeNull()
  })

  it('P03-U19 — foco vai ao título a cada tela; ações acessíveis por teclado (botões nativos)', async () => {
    const f = fakeApi([conference(A)])
    open('', ADMIN, adminOptions([], { conferences: f.api }))
    await heading('Conferências da parceria')
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Conferências Administrativas'))
    fireEvent.click(screen.getByRole('button', { name: /Ver detalhes da conferência/ }))
    await heading('Conferência concluída')
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H2'))
    expect(document.activeElement?.textContent).toBe('Conferência concluída')
    for (const b of screen.getAllByRole('button')) expect(b.tagName).toBe('BUTTON')
  })
})

describe('Aviso de bloqueio de receitas (DEC-UI-CONF-006/B) — apresentação', () => {
  const ctx = (permissions: string[], admin: boolean): AuthorizationContext =>
    ({
      uid: 'u1',
      oscId: ALFA,
      organization: { ...OSCS.ALFA, administratorUid: admin ? 'u1' : 'outro' },
      membership: { uid: 'u1', oscId: ALFA, status: 'active', permissions, canManagePermissions: false },
    }) as unknown as AuthorizationContext

  it('P03-B01 — reconhece as três situações e ignora outros erros', () => {
    expect(conferenceBlockOf({ ok: false, error: 'plan-version-indeterminate', conference: 'conference-required' })).toBe('conference-required')
    expect(conferenceBlockOf({ ok: false, error: 'plan-version-indeterminate', conference: 'conference-conflict' })).toBe('conference-conflict')
    expect(conferenceBlockOf({ ok: false, error: 'plan-version-indeterminate', conference: 'outro' })).toBe('conference-indeterminate')
    expect(conferenceBlockOf({ ok: false, error: 'invalid-plan-state' })).toBeNull()
  })

  it('P03-B02 — público conforme a competência: administrador, operador de receitas e sem competência', () => {
    expect(blockAudience(ctx([], true))).toBe('administrator')
    expect(blockAudience(ctx(['financial.edit'], false))).toBe('revenue-member')
    expect(blockAudience(ctx(['financial.view'], false))).toBe('revenue-member')
    expect(blockAudience(ctx(['partnerships.view'], false))).toBe('none')
  })

  it('P03-B03 — administrador recebe o caminho às Conferências', () => {
    let opened = 0
    render(<RevenuePlanBlockNotice kind="conference-conflict" audience="administrator" onOpenConferences={() => opened++} />)
    expect(screen.getByRole('alert').textContent).toContain('indicam versões diferentes')
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Conferências Administrativas' }))
    expect(opened).toBe(1)
  })

  it('P03-B04 — operador: regularização depende do administrador; sem competência: nenhum detalhe', () => {
    render(<RevenuePlanBlockNotice kind="conference-required" audience="revenue-member" />)
    expect(screen.getByText(/depende do administrador da OSC/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    render(<RevenuePlanBlockNotice kind="conference-indeterminate" audience="none" />)
    expect(screen.getByRole('alert').textContent).toBe('A receita não foi registrada. Procure o administrador da OSC.')
    expect(screen.queryByText(/conferência/i)).toBeNull()
  })
})
