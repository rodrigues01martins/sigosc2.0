/**
 * DEV-REC-E2 — navegação financeira, seletor contextual e página transitória (Vitest + jsdom).
 * Auth, Firestore e APIs SIMULADOS (dados fictícios, sem rede). A autorização real do serviço contextual
 * é verificada em tests/server/financialPartnershipContext.server.test.ts (Entrega 1).
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { firestoreError } from '../../../../tests/support/fakeOrganizationsSdk.ts'
import { fakeFinancialContext, FINANCIAL_PARTNERSHIPS } from '../../../../tests/support/fakeFinancialPartnershipContext.ts'
import { conference, fakeApi, fakeContext, rpc } from '../../../../tests/support/fakeRevenuePlanConferences.ts'
import { OSCS, USERS } from '../../../../tests/support/organizationFixtures.ts'
import { PERMISSION_USERS } from '../../../../tests/support/permissionFixtures.ts'
import { renderOscApp, type RenderOptions, type TestUser } from '../../../../tests/support/renderOscApp.tsx'
import { createMemorySelectionStorage } from '../../../services/organizations/selectionStorage.ts'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

const ALFA = OSCS.ALFA.id
const P = 'pAlfaColaboracao06'
const ARCHIVED = 'pAlfaFomento03Arq'
const OPERATOR = PERMISSION_USERS.OPERATOR
const ADMIN = USERS.MULTI
type Perm = 'financial.view' | 'financial.edit' | 'partnerships.view'

const nav = () => screen.findByRole('navigation', { name: 'Navegação da Gestão da OSC' })
const navButtons = async () => within(await nav()).queryAllByRole('button').map((b) => b.textContent)
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 2, name })
const contextText = () => screen.getByLabelText('Contexto atual').textContent ?? ''
/** Operacional de ALFA (não administrador) com as permissões indicadas (vistas pelo navegador). */
const operator = (permissions: Perm[], extra: RenderOptions = {}): [TestUser, RenderOptions] => [OPERATOR, { forge: { permissions }, ...extra }]
/** Administrador de ALFA (MULTI, várias OSCs) com as permissões indicadas em ALFA. */
function admin(permissions: Perm[], extra: RenderOptions = {}): [TestUser, RenderOptions] {
  const storage = createMemorySelectionStorage()
  storage.write(ADMIN.uid, ALFA)
  return [ADMIN, { storage, forge: { permissions }, ...extra }]
}
function go(hash: string, [user, options]: [TestUser, RenderOptions]) {
  window.location.hash = hash
  return renderOscApp(user, options)
}

describe('Entrada Receitas no menu (§6)', () => {
  it('E2-01/E2-02 — visível com financial.view e somente com financial.edit; leva ao seletor e marca a página ativa', async () => {
    for (const perms of [['financial.view'], ['financial.edit']] as Perm[][]) {
      const fin = fakeFinancialContext()
      go('#/identificacao', operator(perms, { financialContext: fin.api }))
      const menu = await nav()
      const entry = await within(menu).findByRole('button', { name: 'Receitas' })
      fireEvent.click(entry)
      await heading('Selecione a parceria')
      expect(window.location.hash).toBe('#/receitas')
      await waitFor(() => expect(within(menu).getByRole('button', { name: 'Receitas' }).getAttribute('aria-current')).toBe('page'))
      cleanup()
    }
  })

  it('E2-03/E2-04 — sem competência financeira (inclusive partnerships.view e administrador): entrada oculta e acesso negado', async () => {
    for (const setup of [operator([]), operator(['partnerships.view']), admin([])]) {
      const fin = fakeFinancialContext()
      go('#/receitas', [setup[0], { ...setup[1], financialContext: fin.api }])
      await heading('Selecione a parceria')
      expect(await navButtons()).not.toContain('Receitas')
      expect(screen.getByText(/exige a permissão de consulta \(financial\.view\) ou de cadastro \(financial\.edit\)/)).toBeTruthy()
      expect(fin.calls).toEqual([]) // nenhuma consulta sem competência
      cleanup()
    }
  })

  it('E2-17 — administrador sem competência financeira mantém as Conferências; com financeira, as duas entradas coexistem', async () => {
    go('#/identificacao', admin([], { revenueContext: fakeContext().api }))
    const items = await navButtons()
    expect(items).toContain('Receitas · Conferências administrativas')
    expect(items).not.toContain('Receitas')
    cleanup()
    go('#/identificacao', admin(['financial.view'], { revenueContext: fakeContext().api }))
    await waitFor(async () => expect(await navButtons()).toEqual(expect.arrayContaining(['Receitas', 'Receitas · Conferências administrativas'])))
  })
})

describe('Seletor financeiro contextual (§7)', () => {
  it('E2-05/E2-06/E2-07 — somente a API financeira; identificação e situação na ordem do servidor; arquivada selecionável', async () => {
    const fin = fakeFinancialContext()
    const ctx = fakeContext()
    const { partnerships, workPlans } = go('#/receitas', operator(['financial.view'], { financialContext: fin.api, revenueContext: ctx.api }))
    const list = await screen.findByRole('list', { name: 'Parcerias para o contexto financeiro' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Termo de Colaboração 06/2026 · Em execuçãoSelecionar',
      'Termo de Fomento 02/2026 · SuspensaSelecionar',
      'Termo de Fomento 03/2025 · Arquivada · consulta históricaSelecionar',
    ])
    expect(new Set(fin.calls)).toEqual(new Set([ALFA])) // StrictMode pode repetir o efeito; sempre a OSC ativa
    expect(ctx.calls).toEqual([]) // serviço contextual das Conferências não é usado
    expect(partnerships.calls).toEqual([]) // nenhuma consulta geral de parcerias (Firestore)
    expect(workPlans.reads).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar Termo de Fomento 03/2025' }))
    await heading('Contexto financeiro da parceria')
    expect(window.location.hash).toBe(`#/parcerias/${ARCHIVED}/receitas`)
    await waitFor(() => expect(contextText()).toContain('Parceria: Termo de Fomento 03/2025 · Arquivada'))
    expect(screen.getByText(/Arquivada · consulta histórica/)).toBeTruthy()
    // Seleção financeira NÃO altera a seleção geral de Parcerias (E2-R10): itens da parceria seguem ocultos.
    expect(await navButtons()).not.toContain('Identificação da parceria')
  })

  it('E2-08 — lista vazia e aviso de omitidas', async () => {
    go('#/receitas', operator(['financial.view'], { financialContext: fakeFinancialContext({ relations: {} }).api }))
    expect(await screen.findByText('Nenhuma parceria com transferência de recursos registrada nesta OSC.')).toBeTruthy()
    cleanup()
    go('#/receitas', operator(['financial.view'], { financialContext: fakeFinancialContext({ omitted: 2 }).api }))
    expect(await screen.findByText(/2 parcerias com cadastro inconsistente não puderam ser oferecidas/)).toBeTruthy()
    expect(screen.getByText('Termo de Colaboração 06/2026')).toBeTruthy()
  })

  it('E2-09 — falhas HTTP nunca viram lista vazia; nova tentativa manual', async () => {
    const cases: [Parameters<typeof fakeFinancialContext>[0], { ok: false; error: never; status: number | null; reason?: string }, RegExp][] = [
      [undefined, { ok: false, error: 'network' as never, status: null }, /Sem resposta do servidor/],
      [undefined, { ok: false, error: 'invalid-response' as never, status: 200 }, /fora do formato esperado/],
      [undefined, { ok: false, error: 'forbidden' as never, status: 403, reason: 'membership-inactive' }, /./],
      [undefined, { ok: false, error: 'session-expired' as never, status: 401 }, /Sua sessão expirou/],
      [undefined, { ok: false, error: 'not-configured' as never, status: 503 }, /não configurado neste ambiente/],
      [undefined, { ok: false, error: 'unavailable' as never, status: 502 }, /Serviço indisponível/],
    ]
    for (const [, failure, text] of cases) {
      const fin = fakeFinancialContext()
      fin.state.fail = failure
      go('#/receitas', operator(['financial.view'], { financialContext: fin.api }))
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toMatch(text)
      expect(screen.queryByText(/Nenhuma parceria/)).toBeNull()
      fin.state.fail = undefined
      const before = fin.calls.length
      fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }))
      expect(await screen.findByText('Termo de Colaboração 06/2026')).toBeTruthy()
      expect(fin.calls.length).toBeGreaterThan(before)
      cleanup()
    }
  })
})

describe('Página contextual e URL direta (§8)', () => {
  it('E2-13/E2-20 — URL direta revalida: parceria inexistente, de outra OSC, omitida ou cooperação → resposta neutra', async () => {
    for (const id of ['pDeOutraOsc', 'pBetaColaboracao', 'pInconsistente']) {
      const fin = fakeFinancialContext({ relations: { 'osc-alfa': FINANCIAL_PARTNERSHIPS, 'osc-beta': [{ id: 'pBetaColaboracao', label: 'Termo de Colaboração BETA 01/2026', administrativeStatus: 'em-execucao' }] }, omitted: 1 })
      go(`#/parcerias/${id}/receitas`, operator(['financial.view'], { financialContext: fin.api }))
      expect(await screen.findByText('Parceria não disponível no contexto financeiro desta OSC.')).toBeTruthy()
      expect(new Set(fin.calls)).toEqual(new Set([ALFA])) // sempre a OSC ativa, nunca a pretendida pela URL
      expect(contextText()).toContain('Parceria: não selecionada')
      expect(document.body.textContent).not.toContain('BETA')
      cleanup()
    }
  })

  it('E2-13 — URL direta sem competência: nada é consultado nem exibido', async () => {
    const fin = fakeFinancialContext()
    go(`#/parcerias/${P}/receitas`, admin([], { financialContext: fin.api }))
    expect(await screen.findByText(/exige a permissão de consulta/)).toBeTruthy()
    expect(fin.calls).toEqual([])
    expect(document.body.textContent).not.toContain('Termo de Colaboração 06/2026')
  })

  it('Competências na página: view → só consulta futura; edit → só cadastro futuro; nada de E3/E4 (E2-18)', async () => {
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fakeFinancialContext().api }))
    expect(await screen.findByText(/Consulta de receitas desta parceria: será disponibilizada em etapa futura/)).toBeTruthy()
    expect(screen.queryByText(/Cadastro de receitas desta parceria/)).toBeNull()
    cleanup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.edit'], { financialContext: fakeFinancialContext().api }))
    expect(await screen.findByText(/Cadastro de receitas desta parceria: será disponibilizado em etapa futura/)).toBeTruthy()
    expect(screen.queryByText(/Consulta de receitas desta parceria/)).toBeNull()
    // Nenhuma listagem, filtro, formulário, valor ou ação de cadastro.
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('combobox', { name: /filtro|período/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /nova receita|cadastrar|registrar|salvar/i })).toBeNull()
    expect(document.body.textContent).not.toMatch(/R\$|saldo|banc/i)
  })

  it('E2-18 — rotas reservadas `nova` e `{receitaId}` ficam indisponíveis, sem formulário nem consulta de receitas', async () => {
    go(`#/parcerias/${P}/receitas/nova`, operator(['financial.edit'], { financialContext: fakeFinancialContext().api }))
    expect(await screen.findByText(/O cadastro de receitas ainda não está disponível nesta versão/)).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    cleanup()
    go(`#/parcerias/${P}/receitas/rec_0001`, operator(['financial.view'], { financialContext: fakeFinancialContext().api }))
    expect(await screen.findByText(/O detalhamento de receitas ainda não está disponível nesta versão/)).toBeTruthy()
  })

  it('Endereço inválido ou identificador malformado: resposta neutra, sem conversão para a Identificação e sem consulta', async () => {
    for (const hash of ['#/parcerias/a%2Fb/receitas', '#/receitas/xyz', '#/rota-desconhecida', `#/parcerias/${P}/receitas/nova/extra`]) {
      const fin = fakeFinancialContext()
      go(hash, operator(['financial.view'], { financialContext: fin.api }))
      expect(await screen.findByText('Endereço não localizado na Gestão da OSC. Nenhuma informação foi consultada.')).toBeTruthy()
      expect(window.location.hash).toBe(hash)
      expect(fin.calls).toEqual([])
      cleanup()
      window.location.hash = ''
    }
  })
})

describe('Isolamento de contexto (§9)', () => {
  it('E2-10 — troca de OSC invalida o contexto anterior e reavalia a competência na nova OSC', async () => {
    const fin = fakeFinancialContext()
    go(`#/parcerias/${P}/receitas`, admin(['financial.view'], { financialContext: fin.api }))
    await waitFor(() => expect(contextText()).toContain('Termo de Colaboração 06/2026'))
    fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    // BETA: suspensão comercial e MULTI não é administrador → bloqueio seguro, sem dados de ALFA.
    await waitFor(() => expect(window.location.hash).toBe('#/receitas'))
    await waitFor(() => expect(screen.queryByText(/Termo de Colaboração 06\/2026/)).toBeNull())
    expect(await navButtons()).not.toContain('Receitas')
  })

  it('E2-10/E2-12 — troca para OSC com competência: nova relação; resposta tardia da OSC anterior descartada', async () => {
    const fin = fakeFinancialContext({ relations: { 'osc-alfa': FINANCIAL_PARTNERSHIPS, 'osc-beta': [{ id: 'pBeta01', label: 'Termo de Fomento BETA 01/2026', administrativeStatus: 'em-execucao' }] } })
    const [user, options] = admin(['financial.view'], {
      financialContext: fin.api,
      prepare: (db) => {
        db.docs.set('oscs/osc-beta', { ...db.docs.get('oscs/osc-beta'), commercialStatus: 'active' })
        db.docs.set(`oscs/osc-beta/members/${ADMIN.uid}`, { ...db.docs.get(`oscs/osc-beta/members/${ADMIN.uid}`), permissions: ['financial.view'] })
      },
    })
    fin.holdResponses()
    go('#/receitas', [user, options])
    await screen.findByText('Carregando parcerias…')
    fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    await waitFor(() => expect(fin.calls).toContain(OSCS.BETA.id))
    act(() => fin.release())
    expect(await screen.findByText('Termo de Fomento BETA 01/2026')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText('Termo de Colaboração 06/2026')).toBeNull()
    expect(contextText()).toContain(OSCS.BETA.name)
  })

  it('Troca de OSC malsucedida: mantém a OSC atual, volta ao seletor financeiro e não consulta a OSC pretendida', async () => {
    const fin = fakeFinancialContext()
    const { fakeDb } = go(`#/parcerias/${P}/receitas`, admin(['financial.view'], { financialContext: fin.api }))
    await waitFor(() => expect(contextText()).toContain('Termo de Colaboração 06/2026'))
    fakeDb.fail('getMembership', firestoreError('unavailable'))
    await act(async () => {
      fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    })
    expect((await screen.findAllByRole('alert')).some((a) => /Falha de conexão/.test(a.textContent ?? ''))).toBe(true)
    expect(window.location.hash).toBe('#/receitas')
    expect(contextText()).toContain(OSCS.ALFA.name)
    expect(contextText()).toContain('Parceria: não selecionada')
    expect(fin.calls).not.toContain(OSCS.BETA.id)
  })

  it('E2-11/E2-12 — logout e nova autenticação descartam a seleção; resposta tardia da sessão anterior ignorada', async () => {
    const fin = fakeFinancialContext()
    go('#/receitas', operator(['financial.view'], {
      financialContext: fin.api,
      prepare: (db) => db.docs.set(`oscs/osc-gama/members/${USERS.SINGLE.uid}`, { ...db.docs.get(`oscs/osc-gama/members/${USERS.SINGLE.uid}`), permissions: ['financial.view'] }),
    }))
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    await waitFor(() => expect(contextText()).toContain('Termo de Colaboração 06/2026'))
    // Retém a próxima resposta (pedida pela sessão do OPERATOR) e troca de usuário.
    fin.holdResponses()
    const before = fin.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Voltar à seleção de parcerias' }))
    await waitFor(() => expect(fin.calls.length).toBeGreaterThan(before))
    await screen.findByText('Carregando parcerias…')
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }))
    fireEvent.change(await screen.findByLabelText('E-mail'), { target: { value: USERS.SINGLE.email } })
    fireEvent.change(screen.getByLabelText('Senha'), { target: { value: USERS.SINGLE.password } })
    fin.state.relations = { 'osc-gama': [{ id: 'pGama01', label: 'Termo de Colaboração GAMA 01/2026', administrativeStatus: 'em-execucao' }] }
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))
    await nav()
    act(() => fin.release())
    window.location.hash = '#/receitas'
    expect(await screen.findByText('Termo de Colaboração GAMA 01/2026')).toBeTruthy()
    expect(screen.queryByText('Termo de Colaboração 06/2026')).toBeNull()
    expect(contextText()).toContain('Parceria: não selecionada')
    expect(fin.calls.at(-1)).toBe(OSCS.GAMA.id)
  })
})

describe('Suspensão, histórico, acessibilidade e regressão', () => {
  it('E2-16 — suspensão comercial: comum bloqueado; administrador só com financial.view; financial.edit não contorna', async () => {
    go('#/receitas', operator(['financial.view', 'financial.edit'], { suspendAlfa: true, financialContext: fakeFinancialContext().api }))
    await waitFor(() => expect(document.body.textContent).toMatch(/suspens/i))
    expect(screen.queryByText('Termo de Colaboração 06/2026')).toBeNull()
    cleanup()
    const fin = fakeFinancialContext()
    go('#/receitas', admin(['financial.edit'], { suspendAlfa: true, financialContext: fin.api }))
    expect(await screen.findByText(/somente para consulta pelo administrador que tenha a permissão financial\.view/)).toBeTruthy()
    expect(await navButtons()).not.toContain('Receitas')
    expect(fin.calls).toEqual([])
    cleanup()
    go(`#/parcerias/${P}/receitas`, admin(['financial.view', 'financial.edit'], { suspendAlfa: true, financialContext: fakeFinancialContext().api }))
    expect(await screen.findByText(/Consulta de receitas desta parceria/)).toBeTruthy()
    expect(screen.queryByText(/Cadastro de receitas desta parceria/)).toBeNull() // edit bloqueado pela suspensão
  })

  it('E2-15 — voltar/avançar preserva URLs válidas e revalida o contexto', async () => {
    const fin = fakeFinancialContext()
    go('#/receitas', operator(['financial.view'], { financialContext: fin.api }))
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    await heading('Contexto financeiro da parceria')
    act(() => window.history.back())
    await heading('Selecione a parceria')
    expect(window.location.hash).toBe('#/receitas')
    act(() => window.history.forward())
    await heading('Contexto financeiro da parceria')
    await waitFor(() => expect(contextText()).toContain('Termo de Colaboração 06/2026'))
    expect(window.location.hash).toBe(`#/parcerias/${P}/receitas`)
    expect(fin.calls.length).toBeGreaterThanOrEqual(3) // cada exibição revalida pela API
  })

  it('E2-19 — foco no título, operação por teclado (botões nativos), navegação acessível e página ativa', async () => {
    go('#/receitas', operator(['financial.view'], { financialContext: fakeFinancialContext().api }))
    const h = await heading('Selecione a parceria')
    await waitFor(() => expect(document.activeElement).toBe(h))
    expect(screen.getByRole('navigation', { name: 'Localização' })).toBeTruthy()
    const button = await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' })
    expect(button.tagName).toBe('BUTTON')
    button.focus()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    const page = await heading('Contexto financeiro da parceria')
    await waitFor(() => expect(document.activeElement).toBe(page))
    expect(within(await nav()).getByRole('button', { name: 'Receitas' }).getAttribute('aria-current')).toBe('page')
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Localização' })).getByRole('button', { name: 'Receitas' }))
    await heading('Selecione a parceria')
    expect(screen.getByRole('listitem', { current: true }).textContent).toContain('Termo de Colaboração 06/2026')
  })

  it('E2-17/E2-14 — Conferências continuam funcionais e não colidem com as rotas financeiras', async () => {
    const f = fakeApi([conference(rpc(0xa1))])
    const fin = fakeFinancialContext()
    go(`#/parcerias/${P}/receitas/conferencias`, admin(['financial.view'], { revenueContext: fakeContext().api, conferences: f.api, financialContext: fin.api }))
    await heading('Conferências Administrativas')
    expect(fin.calls).toEqual([]) // rota de conferências não aciona o serviço financeiro
    expect(within(await nav()).getByRole('button', { name: 'Receitas · Conferências administrativas' }).getAttribute('aria-current')).toBe('page')
    expect(within(await nav()).getByRole('button', { name: 'Receitas' }).getAttribute('aria-current')).toBeNull()
    cleanup()
    go('#/receitas/conferencias', admin([], { revenueContext: fakeContext().api, conferences: fakeApi([]).api, financialContext: fin.api }))
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    await heading('Conferências Administrativas')
    expect(window.location.hash).toBe(`#/parcerias/${P}/receitas/conferencias`)
    expect(fin.calls).toEqual([])
  })
})
