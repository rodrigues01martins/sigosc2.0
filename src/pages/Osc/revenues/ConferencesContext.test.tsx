/**
 * DEV-R02-M01-P03-C01 — seleção contextual de parcerias e versões nas Conferências Administrativas
 * (Vitest + jsdom). Auth, Firestore e APIs SIMULADOS (dados fictícios, sem rede). A autorização real das
 * consultas contextuais é verificada em tests/server/revenuePlanContext.server.test.ts.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { conference, draft, fakeApi, fakeContext, rpc, CONTEXT_VERSIONS } from '../../../../tests/support/fakeRevenuePlanConferences.ts'
import { OSCS, USERS } from '../../../../tests/support/organizationFixtures.ts'
import { renderOscApp, type RenderOptions } from '../../../../tests/support/renderOscApp.tsx'
import { createMemorySelectionStorage } from '../../../services/organizations/selectionStorage.ts'
import type { ConferenceInput } from '../../../services/revenuePlanConferences/types.ts'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

const ALFA = OSCS.ALFA.id
const P = 'pAlfaColaboracao06'
const F = 'pAlfaFomento02xxxxx'
const ARCHIVED = 'pAlfaFomento03Arq'
const ADMIN = USERS.MULTI
const A = rpc(0xa1)

/** Administrador de ALFA SEM `partnerships.view` e SEM `work-plan.view` (nenhuma permissão individual). */
function admin(extra: RenderOptions = {}): RenderOptions {
  const storage = createMemorySelectionStorage()
  storage.write(ADMIN.uid, ALFA)
  return { storage, forge: { permissions: [] }, ...extra }
}
const go = (hash: string, options: RenderOptions) => {
  window.location.hash = hash
  return renderOscApp(ADMIN, options)
}
const conf = (p: string, suffix = '') => `#/parcerias/${p}/receitas/conferencias${suffix}`
const nav = () => screen.getByRole('navigation', { name: 'Navegação da Gestão da OSC' })
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 2, name })
const contextText = () => screen.getByLabelText('Contexto atual').textContent ?? ''
const versionSelect = () => screen.getByLabelText('Versão do Plano de Trabalho') as HTMLSelectElement
const optionTexts = () => [...versionSelect().options].map((o) => o.textContent)

describe('Seleção contextual de parceria (DEC-UI-CONF-007/B)', () => {
  it('C01-U01/U02/U03 — sem partnerships.view: seletor no menu, seleção abre a rota existente com a referência legível', async () => {
    const ctx = fakeContext()
    const f = fakeApi([conference(A)])
    const { partnerships } = go('#/identificacao', admin({ revenueContext: ctx.api, conferences: f.api }))
    const menu = await screen.findByRole('navigation', { name: 'Navegação da Gestão da OSC' })
    fireEvent.click(await within(menu).findByRole('button', { name: 'Receitas · Conferências administrativas' }))
    await heading('Selecione a parceria')
    expect(window.location.hash).toBe('#/receitas/conferencias')
    expect(await screen.findByText('Termo de Colaboração 06/2026')).toBeTruthy()
    expect(screen.getByText(/Arquivada · somente consulta/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    await heading('Conferências Administrativas')
    expect(window.location.hash).toBe(conf(P))
    await waitFor(() => expect(contextText()).toContain('Parceria: Termo de Colaboração 06/2026 · Em execução'))
    expect(f.calls[0]?.args).toEqual([ALFA, P])
    expect(partnerships.calls).toEqual([]) // nenhuma consulta geral de parcerias (Firestore)
  })

  it('C01-U10 — navegação direta continua funcionando; parceria fora da OSC tem resposta neutra', async () => {
    const f = fakeApi([conference(A)])
    go(conf(P, `/${A}`), admin({ revenueContext: fakeContext().api, conferences: f.api }))
    await heading('Conferência concluída')
    await waitFor(() => expect(contextText()).toContain('Termo de Colaboração 06/2026'))
    cleanup()
    const g = fakeApi([])
    g.failReads.list = { ok: false, error: 'forbidden', status: 403, reason: 'partnership-not-found' }
    go(conf('pDeOutraOsc'), admin({ revenueContext: fakeContext().api, conferences: g.api }))
    expect(await screen.findByText('Parceria não localizada nesta OSC.')).toBeTruthy()
    expect(contextText()).toContain('Parceria: não selecionada')
  })

  it('C01-U14 — nenhuma informação ou acesso adicional dos módulos gerais', async () => {
    const { partnerships, workPlans } = go(conf(P, '/nova'), admin({ revenueContext: fakeContext().api, conferences: fakeApi([]).api }))
    await screen.findByRole('option', { name: /Versão 2 \(v2\)/ })
    const items = within(nav()).getAllByRole('button').map((b) => b.textContent)
    expect(items).not.toContain('Identificação da parceria')
    expect(items).not.toContain('Plano de Trabalho')
    expect(items).not.toContain('Monitoramento e Avaliação')
    expect(partnerships.calls).toEqual([])
    expect(workPlans.reads).toEqual([])
    // Somente identificação e situação: nenhum objeto, vigência, valor ou conteúdo do Plano.
    expect(document.body.textContent).not.toMatch(/Oficinas socioeducativas|metas|indicadores previstos/i)
  })

  it('C01-U08 — troca de OSC descarta a relação anterior, inclusive respostas tardias', async () => {
    const ctx = fakeContext()
    ctx.holdResponses()
    go('#/receitas/conferencias', admin({ revenueContext: ctx.api }))
    await screen.findByText('Carregando parcerias…')
    fireEvent.change(screen.getByLabelText('OSC selecionada'), { target: { value: OSCS.BETA.id } })
    await waitFor(() => expect(screen.queryByText('Carregando parcerias…')).toBeNull())
    act(() => ctx.release())
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText('Termo de Colaboração 06/2026')).toBeNull()
  })

  it('C01-U12 (seleção) — suspensão comercial: administrador consulta o contexto; gestão bloqueada', async () => {
    const ctx = fakeContext()
    go('#/receitas/conferencias', admin({ suspendAlfa: true, revenueContext: ctx.api, conferences: fakeApi([conference(A)]).api }))
    fireEvent.click(await screen.findByRole('button', { name: 'Selecionar Termo de Colaboração 06/2026' }))
    await heading('Conferências Administrativas')
    expect(screen.queryByRole('button', { name: 'Nova conferência' })).toBeNull()
    expect(ctx.calls.some((c) => c.op === 'versions')).toBe(false)
  })

  it('C01-U11 — parceria arquivada: consulta histórica permitida, gestão bloqueada', async () => {
    go(conf(ARCHIVED), admin({ revenueContext: fakeContext().api, conferences: fakeApi([conference(A)]).api }))
    expect(await screen.findByText(/Parceria arquivada: as conferências permanecem disponíveis para consulta histórica/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nova conferência' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Ver detalhes da conferência/ }))
    await heading('Conferência concluída')
    expect(screen.queryByRole('button', { name: 'Criar conferência substitutiva' })).toBeNull()
    cleanup()
    go(conf(ARCHIVED, '/nova'), admin({ revenueContext: fakeContext().api, conferences: fakeApi([]).api }))
    expect(await screen.findByText('Parceria arquivada: novas conferências e alterações não são permitidas.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Concluir conferência' })).toBeNull()
  })
})

describe('Versões contextuais do Plano (DEC-UI-CONF-008/B)', () => {
  it('C01-U04/U05/U06 — sem work-plan.view: versões finalizadas, nenhuma escolhida; histórica selecionável', async () => {
    const f = fakeApi([])
    const ctx = fakeContext()
    const { workPlans } = go(conf(P, '/nova'), admin({ revenueContext: ctx.api, conferences: f.api }))
    await screen.findByRole('option', { name: /Versão 2 \(v2\)/ })
    expect(optionTexts()).toEqual([
      'Não informada',
      'Versão original (original) · substituída',
      'Versão 2 (v2) · efeitos desde 01/03/2026 · referência cadastral ativa',
    ])
    expect(versionSelect().value).toBe('')
    expect(screen.getByText(/A lista não indica qual se aplica ao intervalo/)).toBeTruthy()
    fireEvent.change(versionSelect(), { target: { value: 'original' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }))
    await heading('Editar rascunho')
    expect((f.calls.find((c) => c.op === 'create')?.args[3] as ConferenceInput).workPlanId).toBe('original')
    expect(ctx.calls.filter((c) => c.op === 'versions').every((c) => c.args[0] === ALFA && c.args[1] === P)).toBe(true)
    expect(workPlans.reads).toEqual([])
  })

  it('C01-U07 — lista vazia distinta de falha de rede; nenhuma identificação manual', async () => {
    go(conf(P, '/nova'), admin({ revenueContext: fakeContext({ versions: { [P]: [] } }).api, conferences: fakeApi([]).api }))
    expect(await screen.findByText(/Nenhuma versão finalizada do Plano de Trabalho foi encontrada/)).toBeTruthy()
    expect(versionSelect().tagName).toBe('SELECT')
    expect(optionTexts()).toEqual(['Não informada'])
    cleanup()
    const ctx = fakeContext()
    ctx.fail.versions = { ok: false, error: 'network', status: null }
    go(conf(P, '/nova'), admin({ revenueContext: ctx.api, conferences: fakeApi([]).api }))
    expect(await screen.findByText(/Sem resposta do servidor: não foi possível consultar as versões/)).toBeTruthy()
    expect(screen.queryByText(/Nenhuma versão finalizada/)).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Versão do Plano de Trabalho' })).toBeNull()
    ctx.fail.versions = undefined
    fireEvent.click(screen.getByRole('button', { name: 'Consultar versões novamente' }))
    expect(await screen.findByRole('option', { name: /Versão 2 \(v2\)/ })).toBeTruthy()
  })

  it('C01-U09 — troca de parceria invalida as versões anteriores', async () => {
    const ctx = fakeContext({ versions: { [P]: [CONTEXT_VERSIONS[0] as never], [F]: CONTEXT_VERSIONS } })
    go(conf(P, '/nova'), admin({ revenueContext: ctx.api, conferences: fakeApi([]).api }))
    await screen.findByRole('option', { name: /Versão original/ })
    expect(optionTexts()).toHaveLength(2)
    act(() => {
      window.location.hash = conf(F, '/nova')
    })
    await screen.findByRole('option', { name: /Versão 2 \(v2\)/ })
    expect(optionTexts()).toHaveLength(3)
    expect(ctx.calls.filter((c) => c.op === 'versions').map((c) => c.args[1])).toContain(F)
  })

  it('C01-U13 — formulário e conclusão direta do P03 continuam funcionando com a versão contextual', async () => {
    const f = fakeApi([draft(rpc(0xd4), { workPlanId: null })])
    go(conf(P, `/${rpc(0xd4)}/editar`), admin({ revenueContext: fakeContext().api, conferences: f.api }))
    await screen.findByRole('option', { name: /Versão 2 \(v2\)/ })
    fireEvent.change(versionSelect(), { target: { value: 'v2' } })
    fireEvent.change(screen.getByLabelText('Referência documental'), { target: { value: 'Processo fictício 003/2026' } })
    fireEvent.click(screen.getByRole('button', { name: 'Concluir conferência' }))
    await heading('Conferência concluída')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(f.ops().filter((o) => o === 'update' || o === 'finalize')).toEqual(['update', 'finalize'])
    expect((f.calls.find((c) => c.op === 'update')?.args[5] as ConferenceInput).workPlanId).toBe('v2')
  })
})
