import { useCallback, useMemo, useSyncExternalStore } from 'react'

/**
 * Navegação da Gestão da OSC por fragmento de URL (DEV-01.4): `#/identificacao`,
 * `#/parcerias`, `#/usuarios` e, na DEV-02.1, `#/parcerias/{id}` (Identificação da
 * Parceria). Não exige reescrita de rotas na Vercel e preserva voltar/avançar.
 * A rota NÃO concede acesso: cada página verifica a autorização, e o identificador
 * da parceria é SEMPRE consultado sob a OSC ativa (as Security Rules decidem).
 */
export const OSC_ROUTES = ['identificacao', 'parcerias', 'usuarios'] as const
export type OscRoute = (typeof OSC_ROUTES)[number] | 'parceria' | 'plano' | 'indicadores' | 'conferencias' | 'conferencias-selecao'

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

export function parseLocation(hash: string): OscLocation {
  if (hash === CONFERENCE_SELECTION_HASH) return { route: 'conferencias-selecao', partnershipId: null }
  const conferences = /^parcerias\/([^/]+)\/receitas\/conferencias(\/.*)?$/.exec(hash)
  if (conferences) {
    let id: string
    try {
      id = decodeURIComponent(conferences[1] as string)
    } catch {
      id = ''
    }
    return { route: 'conferencias', partnershipId: id, conference: parseConferenceSuffix(conferences[2] ?? '') }
  }
  // DEV-02.2: `#/parcerias/{id}/plano` — Plano de Trabalho (PAG-OSC05); DEV-02.4: `/indicadores` (PAG-OSC08).
  const plan = /^parcerias\/([^/]+)\/(plano|indicadores)$/.exec(hash)
  if (plan) {
    let id: string
    try {
      id = decodeURIComponent(plan[1] as string)
    } catch {
      id = ''
    }
    return { route: plan[2] as 'plano' | 'indicadores', partnershipId: id }
  }
  const detail = /^parcerias\/([^/]+)$/.exec(hash)
  if (detail) {
    let id: string
    try {
      id = decodeURIComponent(detail[1] as string)
    } catch {
      id = ''
    }
    return { route: 'parceria', partnershipId: id }
  }
  const route = (OSC_ROUTES as readonly string[]).includes(hash) ? (hash as OscRoute) : 'identificacao'
  return { route, partnershipId: null }
}

function subscribe(listener: () => void) {
  globalThis.addEventListener?.('hashchange', listener)
  return () => globalThis.removeEventListener?.('hashchange', listener)
}

export function useOscRoute(): [OscLocation, (route: OscRoute, partnershipId?: string, conference?: ConferenceLocation) => void] {
  const hash = useSyncExternalStore(subscribe, readHash, () => '')
  const location = useMemo(() => parseLocation(hash), [hash])
  const navigate = useCallback((next: OscRoute, partnershipId?: string, conference?: ConferenceLocation) => {
    const target =
      next === 'conferencias' && partnershipId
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
