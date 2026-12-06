import { useCallback, useMemo, useSyncExternalStore } from 'react'

/**
 * Navegação da Gestão da OSC por fragmento de URL (DEV-01.4): `#/identificacao`,
 * `#/parcerias`, `#/usuarios` e, na DEV-02.1, `#/parcerias/{id}` (Identificação da
 * Parceria). Não exige reescrita de rotas na Vercel e preserva voltar/avançar.
 * A rota NÃO concede acesso: cada página verifica a autorização, e o identificador
 * da parceria é SEMPRE consultado sob a OSC ativa (as Security Rules decidem).
 */
export const OSC_ROUTES = ['identificacao', 'parcerias', 'usuarios'] as const
export type OscRoute =
  | (typeof OSC_ROUTES)[number] | 'parceria' | 'plano' | 'indicadores' | 'conferencias' | 'conferencias-selecao'
  | FinancialRoute | 'invalida'

/**
 * DEV-REC-E2 (DEC-REC-TEC-002/B) — rotas financeiras PRÓPRIAS:
 * - `#/receitas` → `receitas-selecao` (seletor financeiro contextual);
 * - `#/parcerias/{id}/receitas` → `receitas-contexto` (página contextual transitória);
 * - `#/parcerias/{id}/receitas/{receitaId}` → `receitas-detalhe` (DEV-REC-E3: consulta individual da receita);
 * - `#/parcerias/{id}/receitas/nova` → `receitas-reservada` (indisponível até a Entrega 4; nada é consultado).
 * A rota NÃO concede acesso: a competência financeira e a parceria são revalidadas pela página.
 */
export const FINANCIAL_ROUTES = ['receitas-selecao', 'receitas-contexto', 'receitas-detalhe', 'receitas-reservada'] as const
export type FinancialRoute = (typeof FINANCIAL_ROUTES)[number]
export const isFinancialRoute = (r: OscRoute): r is FinancialRoute => (FINANCIAL_ROUTES as readonly string[]).includes(r)
export const FINANCIAL_SELECTION_HASH = 'receitas'
/** Identificador sintaticamente válido (mesmo contrato do Serviço Contextual Financeiro). */
const FINANCIAL_ID = /^[A-Za-z0-9_-]{1,128}$/

/**
 * DEV-R02-M01-P03-C01 (DEC-UI-CONF-007/B): `#/receitas/conferencias` — ponto de SELEÇÃO contextual da parceria
 * para as Conferências Administrativas (não é um segundo módulo: a seleção leva à rota da parceria abaixo).
 */
export const CONFERENCE_SELECTION_HASH = 'receitas/conferencias'

/** Rotas subordinadas a uma parceria (`#/parcerias/{id}[/plano|/indicadores|/receitas/conferencias…]`). */
export const PARTNERSHIP_ROUTES = ['parceria', 'plano', 'indicadores', 'conferencias'] as const
export const isPartnershipRoute = (r: OscRoute): r is (typeof PARTNERSHIP_ROUTES)[number] => (PARTNERSHIP_ROUTES as readonly string[]).includes(r)

/**
 * DEV-R02-M01-P03 — Execução Financeira → Receitas → Conferências Administrativas:
 * `#/parcerias/{id}/receitas/conferencias[/nova[/substitui/{rpc}]|/{rpc}[/editar]]`.
 * Qualquer outro sufixo é `invalid` (resposta neutra; nada é consultado).
 */
export type ConferenceLocation =
  | { readonly kind: 'list' }
  | { readonly kind: 'new'; readonly supersedes: string | null }
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'edit'; readonly id: string }
  | { readonly kind: 'invalid' }

export interface OscLocation {
  readonly route: OscRoute
  /** Somente nas rotas de parceria; texto bruto da URL (validado pela consulta). */
  readonly partnershipId: string | null
  /** Somente na rota `conferencias`. */
  readonly conference?: ConferenceLocation
  /** Somente em `receitas-reservada`: funcionalidade futura indicada pela URL (nunca consultada). */
  readonly reserved?: 'nova'
  /** Somente em `receitas-detalhe`: identificador sintaticamente válido (o servidor confirma o vínculo). */
  readonly revenueId?: string
}

const RPC = 'rpc_[0-9a-f]{64}'
export function parseConferenceSuffix(suffix: string): ConferenceLocation {
  if (suffix === '') return { kind: 'list' }
  if (suffix === '/nova') return { kind: 'new', supersedes: null }
  const sub = new RegExp(`^/nova/substitui/(${RPC})$`).exec(suffix)
  if (sub) return { kind: 'new', supersedes: sub[1] as string }
  const detail = new RegExp(`^/(${RPC})(/editar)?$`).exec(suffix)
  if (detail) return detail[2] ? { kind: 'edit', id: detail[1] as string } : { kind: 'detail', id: detail[1] as string }
  return { kind: 'invalid' }
}

/** Sufixo da URL para uma localização de conferência (inverso de `parseConferenceSuffix`). */
export function conferenceSuffix(location: ConferenceLocation): string {
  switch (location.kind) {
    case 'list':
    case 'invalid':
      return ''
    case 'new':
      return location.supersedes ? `/nova/substitui/${location.supersedes}` : '/nova'
    case 'detail':
      return `/${location.id}`
    case 'edit':
      return `/${location.id}/editar`
  }
}

function readHash(): string {
  return globalThis.location?.hash.replace(/^#\/?/, '') ?? ''
}

const decodeId = (raw: string) => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return ''
  }
}

/**
 * Precedência OBRIGATÓRIA (DEV-REC-E2 §5.1): 1) seletor das Conferências; 2) rotas completas das Conferências;
 * 3) seletor financeiro; 4) contexto financeiro da parceria; 5) rotas financeiras futuras (reservadas);
 * 6) rotas gerais; 7) endereço inválido (`invalida`, nunca convertido silenciosamente em `identificacao`).
 */
export function parseLocation(hash: string): OscLocation {
  // 1–2. Conferências Administrativas (inalteradas).
  if (hash === CONFERENCE_SELECTION_HASH) return { route: 'conferencias-selecao', partnershipId: null }
  const conferences = /^parcerias\/([^/]+)\/receitas\/conferencias(\/.*)?$/.exec(hash)
  if (conferences) {
    return { route: 'conferencias', partnershipId: decodeId(conferences[1] as string), conference: parseConferenceSuffix(conferences[2] ?? '') }
  }
  // 3. Seletor financeiro (somente o endereço exato; `receitas/…` desconhecido é inválido).
  if (hash === FINANCIAL_SELECTION_HASH) return { route: 'receitas-selecao', partnershipId: null }
  if (hash.startsWith(FINANCIAL_SELECTION_HASH + '/')) return { route: 'invalida', partnershipId: null }
  // 4–5. Contexto financeiro e rotas futuras: identificador sintaticamente validado (malformado → inválido).
  const financial = /^parcerias\/([^/]+)\/receitas(?:\/([^/]+))?$/.exec(hash)
  if (financial || /^parcerias\/[^/]+\/receitas\//.test(hash)) {
    const id = financial ? decodeId(financial[1] as string) : ''
    if (!financial || !FINANCIAL_ID.test(id)) return { route: 'invalida', partnershipId: null }
    const sub = financial[2]
    if (sub === undefined) return { route: 'receitas-contexto', partnershipId: id }
    if (sub === 'nova') return { route: 'receitas-reservada', partnershipId: id, reserved: 'nova' }
    if (FINANCIAL_ID.test(sub)) return { route: 'receitas-detalhe', partnershipId: id, revenueId: sub }
    return { route: 'invalida', partnershipId: null }
  }
  // 6. Rotas gerais. DEV-02.2: `#/parcerias/{id}/plano` (PAG-OSC05); DEV-02.4: `/indicadores` (PAG-OSC08).
  const plan = /^parcerias\/([^/]+)\/(plano|indicadores)$/.exec(hash)
  if (plan) return { route: plan[2] as 'plano' | 'indicadores', partnershipId: decodeId(plan[1] as string) }
  const detail = /^parcerias\/([^/]+)$/.exec(hash)
  if (detail) return { route: 'parceria', partnershipId: decodeId(detail[1] as string) }
  if (hash === '') return { route: 'identificacao', partnershipId: null }
  if ((OSC_ROUTES as readonly string[]).includes(hash)) return { route: hash as OscRoute, partnershipId: null }
  // 7. Endereço inválido: resposta neutra (nada é consultado).
  return { route: 'invalida', partnershipId: null }
}

function subscribe(listener: () => void) {
  globalThis.addEventListener?.('hashchange', listener)
  return () => globalThis.removeEventListener?.('hashchange', listener)
}

export function useOscRoute(): [OscLocation, (route: OscRoute, partnershipId?: string, conference?: ConferenceLocation, revenueId?: string) => void] {
  const hash = useSyncExternalStore(subscribe, readHash, () => '')
  const location = useMemo(() => parseLocation(hash), [hash])
  const navigate = useCallback((next: OscRoute, partnershipId?: string, conference?: ConferenceLocation, revenueId?: string) => {
    const target =
      next === 'receitas-selecao'
        ? FINANCIAL_SELECTION_HASH
        : next === 'receitas-detalhe' && partnershipId && revenueId
          ? `parcerias/${encodeURIComponent(partnershipId)}/receitas/${encodeURIComponent(revenueId)}`
        : next === 'receitas-contexto' || next === 'receitas-reservada' || next === 'receitas-detalhe'
          ? partnershipId ? `parcerias/${encodeURIComponent(partnershipId)}/receitas` : FINANCIAL_SELECTION_HASH
          : next === 'invalida'
            ? 'identificacao'
            : next === 'conferencias' && partnershipId
        ? `parcerias/${encodeURIComponent(partnershipId)}/receitas/conferencias${conferenceSuffix(conference ?? { kind: 'list' })}`
        : isPartnershipRoute(next) && partnershipId
        ? `parcerias/${encodeURIComponent(partnershipId)}${next === 'parceria' ? '' : `/${next}`}`
        : isPartnershipRoute(next)
          ? 'parcerias'
          : next === 'conferencias-selecao'
            ? CONFERENCE_SELECTION_HASH
            : next
    if (readHash() !== target || globalThis.location.hash === '') globalThis.location.hash = `/${target}`
  }, [])
  return [location, navigate]
}
