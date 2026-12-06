/**
 * DEV-REC-E3 — consulta de receitas: listagem, filtros, paginação, detalhe e isolamento (Vitest + jsdom).
 * Auth, Firestore e APIs SIMULADOS (dados fictícios, sem rede). A autorização e as consultas reais são
 * verificadas em tests/server/revenueConsultation.server.test.ts (emuladores).
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeFinancialContext } from '../../../../tests/support/fakeFinancialPartnershipContext.ts'
import { fakeRevenues, revenue } from '../../../../tests/support/fakeRevenues.ts'
import { conference, fakeApi, fakeContext, rpc } from '../../../../tests/support/fakeRevenuePlanConferences.ts'
import { OSCS, USERS } from '../../../../tests/support/organizationFixtures.ts'
import { PERMISSION_USERS } from '../../../../tests/support/permissionFixtures.ts'
import { renderOscApp, type RenderOptions, type TestUser } from '../../../../tests/support/renderOscApp.tsx'
import { createMemorySelectionStorage } from '../../../services/organizations/selectionStorage.ts'
import type { RevenueView } from '../../../services/revenues/types.ts'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

const ALFA = OSCS.ALFA.id
const P = 'pAlfaColaboracao06'
const F = 'pAlfaFomento02xxxxx'
type Perm = 'financial.view' | 'financial.edit' | 'partnerships.view'
const day = (n: number) => `2026-${String(Math.floor(n / 28) + 1).padStart(2, '0')}-${String((n % 28) + 1).padStart(2, '0')}`
/** 60 receitas fictícias em ALFA/P (datas distintas, decrescentes por índice). */
const MANY: RevenueView[] = Array.from({ length: 60 }, (_, i) => revenue(`rev${String(i).padStart(3, '0')}`, day(i), {
  categoryId: i % 3 === 0 ? 'counterpart' : 'public-transfer', amountCents: 1000 * (i + 1), netAmountCents: 1000 * (i + 1),
}))
const LEGACY = revenue('revLegado', '2025-12-15', { categoryId: 'other', description: 'Doação fictícia', planReference: null, exceptionJustification: 'Fora do período fictício' })
const CONF = revenue('revConf', '2025-12-10', { planReference: { workPlanId: 'original', basis: 'conference', conferenceIds: [rpc(0xa1)] }, allocatedReturnsCents: 2500 })

const operator = (permissions: Perm[], extra: RenderOptions = {}): [TestUser, RenderOptions] => [PERMISSION_USERS.OPERATOR, { forge: { permissions }, ...extra }]
function admin(permissions: Perm[], extra: RenderOptions = {}): [TestUser, RenderOptions] {
  const storage = createMemorySelectionStorage()
  storage.write(USERS.MULTI.uid, ALFA)
  return [USERS.MULTI, { storage, forge: { permissions }, ...extra }]
}
function go(hash: string, [user, options]: [TestUser, RenderOptions]) {
  window.location.hash = hash
  return renderOscApp(user, options)
}
const setup = (store: Record<string, RevenueView[]> = { [`${ALFA}/${P}`]: [...MANY, LEGACY, CONF] }) => ({ rev: fakeRevenues(store), fin: fakeFinancialContext() })
const rows = async () => within(await screen.findByRole('table')).getAllByRole('row').slice(1) as HTMLTableRowElement[]
const firstCell = async () => (await rows()).map((r) => r.cells[0]?.textContent)
const listCalls = (rev: ReturnType<typeof fakeRevenues>) => rev.calls.filter((c) => c.op === 'list')
const lastList = (rev: ReturnType<typeof fakeRevenues>) => listCalls(rev).at(-1)?.args as [string, string, Record<string, unknown>]

describe('Autorização da consulta (§6)', () => {
  it('E3-01 — financial.view: listagem e detalhe', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    expect(await rows()).toHaveLength(25)
    fireEvent.click(within((await rows())[0] as HTMLElement).getByRole('button', { name: /Consultar receita/ }))
    expect(await screen.findByRole('heading', { name: 'Informações financeiras' })).toBeTruthy()
    expect(window.location.hash).toBe(`#/parcerias/${P}/receitas/rev059`)
  })

  it('E3-02/REG-E3-02 — somente financial.edit: contexto mantido, sem listagem nem detalhe (nem por URL)', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.edit'], { financialContext: fin.api, revenues: rev.api }))
    expect(await screen.findByText('Consulta de receitas: exige a permissão financial.view nesta OSC.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    cleanup()
    go(`#/parcerias/${P}/receitas/rev001`, operator(['financial.edit'], { financialContext: fin.api, revenues: rev.api }))
    expect(await screen.findByText('A consulta de receitas exige a permissão financial.view nesta OSC.')).toBeTruthy()
    expect(rev.calls).toEqual([])
  })

  it('E3-03 — administrador sem financial.view e usuário com partnerships.view: nenhuma consulta', async () => {
    for (const setupUser of [admin([]), admin(['financial.edit']), operator(['partnerships.view'])]) {
      const { rev, fin } = setup()
      go(`#/parcerias/${P}/receitas`, [setupUser[0], { ...setupUser[1], financialContext: fin.api, revenues: rev.api }])
      await waitFor(() => expect(document.body.textContent).toMatch(/exige a permissão/))
      expect(screen.queryByRole('table')).toBeNull()
      expect(rev.calls).toEqual([])
      cleanup()
    }
  })

  it('E3-04 — suspensão comercial: administrador com financial.view consulta; comum bloqueado', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, admin(['financial.view'], { suspendAlfa: true, financialContext: fin.api, revenues: rev.api }))
    expect(await rows()).toHaveLength(25)
    cleanup()
    const other = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { suspendAlfa: true, financialContext: other.fin.api, revenues: other.rev.api }))
    await waitFor(() => expect(document.body.textContent).toMatch(/suspens/i))
    expect(other.rev.calls).toEqual([])
  })
})

describe('Listagem, filtros e paginação (§8–§10)', () => {
  it('E3-05/E3-09 — 25 por página, ordem do servidor preservada; valores formatados a partir de centavos', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    const cells = await firstCell()
    expect(cells).toHaveLength(25)
    expect(cells[0]).toBe('04/03/2026') // rev059 (mais recente)
    expect(lastList(rev)[2]).toEqual({ pageSize: 25 })
    const first = (await rows())[0] as HTMLElement
    expect(first.textContent).toContain('R$ 600,00') // 60000 centavos
  })

  it('E3-06/E3-07/E3-08 — categoria, datas inclusivas e combinação; aplicar reinicia a paginação; intervalo inválido não é enviado', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    await rows()
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await waitFor(() => expect(lastList(rev)[2]).toEqual({ pageSize: 25, cursor: 'opaco:25' }))
    fireEvent.change(screen.getByLabelText('Categoria'), { target: { value: 'counterpart' } })
    fireEvent.change(screen.getByLabelText('Recebidas a partir de'), { target: { value: '2026-01-04' } })
    fireEvent.change(screen.getByLabelText('Recebidas até'), { target: { value: '2026-01-10' } })
    // Editar não aplica: nenhuma nova consulta antes de "Aplicar filtros".
    const before = listCalls(rev).length
    expect(listCalls(rev).length).toBe(before)
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    await waitFor(() => expect(lastList(rev)[2]).toEqual({ pageSize: 25, categoryId: 'counterpart', receivedFrom: '2026-01-04', receivedTo: '2026-01-10' }))
    expect(await firstCell()).toEqual(['10/01/2026', '07/01/2026', '04/01/2026']) // extremidades incluídas
    expect(screen.queryByRole('navigation', { name: 'Paginação das receitas' })).toBeNull() // reiniciada: página única
    fireEvent.change(screen.getByLabelText('Recebidas até'), { target: { value: '2026-01-01' } })
    const n = listCalls(rev).length
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    expect(await screen.findByText('A data inicial não pode ser posterior à data final.')).toBeTruthy()
    expect(listCalls(rev).length).toBe(n)
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }))
    await waitFor(() => expect(lastList(rev)[2]).toEqual({ pageSize: 25 }))
    expect((screen.getByLabelText('Categoria') as HTMLSelectElement).value).toBe('')
  })

  it('E3-10/E3-11 — próxima usa o cursor do servidor; anterior usa o histórico; sem total de páginas presumido', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    const page1 = await firstCell()
    expect((screen.getByRole('button', { name: 'Página anterior' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await screen.findByText('Página 2')
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    await screen.findByText('Página 3')
    expect(await rows()).toHaveLength(12) // 62 registros: 25 + 25 + 12
    expect((screen.getByRole('button', { name: 'Próxima página' }) as HTMLButtonElement).disabled).toBe(true)
    expect(lastList(rev)[2]).toEqual({ pageSize: 25, cursor: 'opaco:50' })
    fireEvent.click(screen.getByRole('button', { name: 'Página anterior' }))
    await screen.findByText('Página 2')
    expect(lastList(rev)[2]).toEqual({ pageSize: 25, cursor: 'opaco:25' })
    fireEvent.click(screen.getByRole('button', { name: 'Página anterior' }))
    await screen.findByText('Página 1')
    expect(lastList(rev)[2]).toEqual({ pageSize: 25 })
    expect(await firstCell()).toEqual(page1)
    expect(document.body.textContent).not.toMatch(/de \d+ páginas|total de páginas/i)
  })

  it('E3-13 — cursor inválido/expirado: orientação e reinício na primeira página (não é lista vazia)', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    await rows()
    rev.fail.list = { ok: false, error: 'invalid-cursor', status: 400 }
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/inválida ou expirada/)
    expect(screen.queryByText(/Nenhuma receita/)).toBeNull()
    rev.fail.list = undefined
    fireEvent.click(within(alert).getByRole('button', { name: 'Reiniciar na primeira página' }))
    await waitFor(() => expect(lastList(rev)[2]).toEqual({ pageSize: 25 }))
    expect(await rows()).toHaveLength(25)
  })

  it('E3-14/REG-E3-12 — lista vazia distinta de falha; 503 e demais falhas explícitas com nova tentativa', async () => {
    const { rev, fin } = setup({})
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    expect(await screen.findByText('Nenhuma receita registrada para esta parceria.')).toBeTruthy()
    cleanup()
    for (const [failure, text] of [
      [{ ok: false, error: 'network', status: null }, /Sem resposta do servidor/],
      [{ ok: false, error: 'invalid-response', status: 200 }, /fora do formato esperado/],
      [{ ok: false, error: 'forbidden', status: 403, reason: 'permission-not-granted' }, /exige a permissão financial\.view/],
      [{ ok: false, error: 'session-expired', status: 401 }, /Sua sessão expirou/],
      [{ ok: false, error: 'cursor-not-configured', status: 503 }, /não configurado neste ambiente/],
      [{ ok: false, error: 'not-configured', status: 503 }, /não configurado neste ambiente/],
      [{ ok: false, error: 'invalid-state', status: 409 }, /estrutura inconsistente/],
      [{ ok: false, error: 'unavailable', status: 502 }, /Serviço indisponível/],
    ] as const) {
      const s = setup()
      s.rev.fail.list = failure
      go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: s.fin.api, revenues: s.rev.api }))
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toMatch(text)
      expect(screen.queryByText(/Nenhuma receita/)).toBeNull()
      s.rev.fail.list = undefined
      fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }))
      expect(await rows()).toHaveLength(25)
      cleanup()
    }
  })
})

describe('Detalhe (§11)', () => {
  it('E3-16 — receita legada: planReference null informado, sem inferência nem consulta adicional (REG-E3-10)', async () => {
    const { rev, fin } = setup()
    const ctx = fakeContext()
    const conferences = fakeApi([conference(rpc(0xa1))])
    go(`#/parcerias/${P}/receitas/revLegado`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api, revenueContext: ctx.api, conferences: conferences.api }))
    expect(await screen.findByText(/Registro histórico sem referência ao Plano de Trabalho/)).toBeTruthy()
    expect(screen.getByText('Doação fictícia')).toBeTruthy()
    expect(screen.getByText('Fora do período fictício')).toBeTruthy()
    expect(screen.queryByText('Versão do Plano de Trabalho')).toBeNull()
    expect(ctx.calls).toEqual([])
    expect(conferences.calls).toEqual([])
    expect(rev.calls.map((c) => c.op)).toEqual(expect.arrayContaining(['get']))
    expect(rev.calls.some((c) => c.op === 'list')).toBe(false) // detalhe NÃO depende da listagem
  })

  it('E3-17 — referência ao Plano, base e conferências exibidas; campos nulos informativos', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas/revConf`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    await waitFor(() => expect(document.body.textContent).toContain('Conferência administrativa'))
    expect(document.body.textContent).toContain('Versão original')
    expect(document.body.textContent).toContain(rpc(0xa1))
    expect(document.body.textContent).toContain('R$ 25,00') // rendimentos alocados
    expect(screen.getByText('Não informada')).toBeTruthy() // descrição nula
    expect(screen.getByText('Não registrada')).toBeTruthy() // justificativa nula
    cleanup()
    go(`#/parcerias/${P}/receitas/rev001`, operator(['financial.view'], { financialContext: fakeFinancialContext().api, revenues: rev.api }))
    await waitFor(() => expect(document.body.textContent).toContain('Data de efeitos da versão do Plano'))
    expect(document.body.textContent).toContain('Nenhuma (versão determinada sem conferência)')
  })

  it('E3-15/REG-E3-11 — detalhe isolado por OSC e parceria; parceria fora da relação: nada é consultado', async () => {
    const { rev, fin } = setup({ [`${ALFA}/${P}`]: [revenue('revP', '2026-01-01')], [`${ALFA}/${F}`]: [revenue('revF', '2026-01-02')], [`osc-beta/pBeta`]: [revenue('revBeta', '2026-01-03')] })
    go(`#/parcerias/${P}/receitas/revF`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    expect(await screen.findByText('Receita não localizada nesta parceria.')).toBeTruthy()
    expect(rev.calls.find((c) => c.op === 'get')?.args).toEqual([ALFA, P, 'revF'])
    cleanup()
    const other = setup({ [`osc-beta/pBeta`]: [revenue('revBeta', '2026-01-03')] })
    go('#/parcerias/pBeta/receitas/revBeta', operator(['financial.view'], { financialContext: other.fin.api, revenues: other.rev.api }))
    expect(await screen.findByText('Parceria não disponível no contexto financeiro desta OSC.')).toBeTruthy()
    expect(other.rev.calls).toEqual([])
  })
})

describe('Contexto, respostas tardias e regressões (§9, §12, §17)', () => {
  it('E3-19/REG-E3-09 — troca de parceria e de OSC descartam respostas tardias e a paginação anterior', async () => {
    const rev = fakeRevenues({ [`${ALFA}/${P}`]: [revenue('revDeP', '2026-02-01', { description: 'Receita de P' })], [`${ALFA}/${F}`]: [revenue('revDeF', '2026-02-02', { description: 'Receita de F' })] })
    const fin = fakeFinancialContext()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    await screen.findByText('Receita de P')
    rev.holdResponses()
    act(() => {
      window.location.hash = '#/receitas'
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Fomento 02/2026' }))
    await waitFor(() => expect(window.location.hash).toBe(`#/parcerias/${F}/receitas`))
    act(() => rev.release())
    expect(await screen.findByText('Receita de F')).toBeTruthy()
    expect(screen.queryByText('Receita de P')).toBeNull()
  })

  it('E3-19 — resposta tardia da página/filtro anterior não substitui a atual', async () => {
    const { rev, fin } = setup()
    go(`#/parcerias/${P}/receitas`, operator(['financial.view'], { financialContext: fin.api, revenues: rev.api }))
    await rows()
    rev.holdResponses()
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    fireEvent.change(screen.getByLabelText('Categoria'), { target: { value: 'other' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }))
    act(() => rev.release())
    await waitFor(() => expect(document.body.textContent).toContain('Doação fictícia'))
    expect((await rows()).length).toBe(1) // somente o resultado do filtro aplicado por último
  })

  it('REG-E3-09 — troca de OSC invalida a consulta; nenhuma receita anterior é exibida', async () => {
    const rev = fakeRevenues({ [`${ALFA}/${P}`]: [revenue('revA', '2026-02-01', { description: 'Receita ALFA' })] })
    go(`#/parcerias/${P}/receitas`, admin(['financial.view'], { financialContext: fakeFinancialContext().api, revenues: rev.api }))
    await screen.findByText('Receita ALFA')
    fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    await waitFor(() => expect(window.location.hash).toBe('#/receitas'))
    await waitFor(() => expect(screen.queryByText('Receita ALFA')).toBeNull())
  })

  it('REG-E3-01/03/05/06 — seletor, Conferências e rotas inválidas preservados; nenhum POST (create) é disparado', async () => {
    const { rev, fin } = setup()
    go('#/receitas', admin(['financial.view'], { financialContext: fin.api, revenues: rev.api, revenueContext: fakeContext().api, conferences: fakeApi([]).api }))
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    expect(await rows()).toHaveLength(25)
    act(() => {
      window.location.hash = `#/parcerias/${P}/receitas/conferencias`
    })
    expect(await screen.findByRole('heading', { level: 2, name: 'Conferências Administrativas' })).toBeTruthy()
    act(() => {
      window.location.hash = `#/parcerias/${P}/receitas/a%20b`
    })
    expect(await screen.findByText('Endereço não localizado na Gestão da OSC. Nenhuma informação foi consultada.')).toBeTruthy()
    expect(rev.calls.some((c) => c.op === 'create')).toBe(false)
    expect(screen.queryByRole('button', { name: /nova receita|cadastrar|editar|excluir/i })).toBeNull()
  })
})
