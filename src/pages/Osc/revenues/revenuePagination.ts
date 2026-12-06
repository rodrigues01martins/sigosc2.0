/**
 * DEV-REC-E3 — controlador PURO da consulta paginada de receitas (DEC-REC-TEC-004/B: em memória).
 * O cursor é OPACO: nunca é decodificado, alterado, construído nem renovado aqui (assinado e com validade de
 * 900 s no servidor). A página anterior usa o histórico dos cursores que pediram cada página; a primeira página
 * não tem cursor. Não há total de páginas presumido.
 */
import { isValidDate } from '../../../domain/partnerships.ts'
import { REVENUE_CATEGORIES, type RevenueCategory } from '../../../domain/revenues.ts'

export const REVENUE_PAGE_SIZE = 25

export interface RevenueFilters {
  readonly categoryId: RevenueCategory | null
  readonly receivedFrom: string | null
  readonly receivedTo: string | null
}
export const NO_FILTERS: RevenueFilters = { categoryId: null, receivedFrom: null, receivedTo: null }

export interface PaginationState {
  /** Filtros EFETIVAMENTE aplicados (os editados ficam no formulário). */
  readonly applied: RevenueFilters
  /** `history[i]`: cursor usado para pedir a página i (a primeira é `null`). */
  readonly history: readonly (string | null)[]
  /** Geração: incrementa a cada reinício, invalidando respostas de consultas anteriores. */
  readonly generation: number
}

export const initialPagination = (): PaginationState => ({ applied: NO_FILTERS, history: [null], generation: 0 })

export type PaginationAction =
  | { readonly type: 'apply'; readonly filters: RevenueFilters }
  | { readonly type: 'clear' }
  | { readonly type: 'next'; readonly cursor: string }
  | { readonly type: 'previous' }
  | { readonly type: 'restart' }

export function paginationReducer(state: PaginationState, action: PaginationAction): PaginationState {
  switch (action.type) {
    case 'apply':
      return { applied: action.filters, history: [null], generation: state.generation + 1 }
    case 'clear':
      return { applied: NO_FILTERS, history: [null], generation: state.generation + 1 }
    case 'restart':
      return { ...state, history: [null], generation: state.generation + 1 }
    case 'next':
      return { ...state, history: [...state.history, action.cursor] }
    case 'previous':
      return state.history.length > 1 ? { ...state, history: state.history.slice(0, -1) } : state
  }
}

export const pageIndex = (s: PaginationState) => s.history.length - 1
export const currentCursor = (s: PaginationState) => s.history[s.history.length - 1] ?? null

/** Chave da requisição: identidade (usuário, OSC, parceria) + filtros aplicados + página + geração. */
export function requestKey(identity: string, s: PaginationState): string {
  const f = s.applied
  return JSON.stringify([identity, f.categoryId, f.receivedFrom, f.receivedTo, s.generation, s.history])
}

export type FilterValidation = { readonly ok: true; readonly filters: RevenueFilters } | { readonly ok: false; readonly error: string }

/** Datas CIVIS (AAAA-MM-DD), extremidades inclusivas; nenhum filtro é presumido. */
export function validateFilters(raw: { categoryId: string; receivedFrom: string; receivedTo: string }): FilterValidation {
  const categoryId = raw.categoryId === '' ? null : raw.categoryId
  if (categoryId !== null && !REVENUE_CATEGORIES.some((c) => c === categoryId)) return { ok: false, error: 'Categoria inválida.' }
  const from = raw.receivedFrom === '' ? null : raw.receivedFrom
  const to = raw.receivedTo === '' ? null : raw.receivedTo
  if (from !== null && !isValidDate(from)) return { ok: false, error: 'Data inicial inválida.' }
  if (to !== null && !isValidDate(to)) return { ok: false, error: 'Data final inválida.' }
  if (from !== null && to !== null && from > to) return { ok: false, error: 'A data inicial não pode ser posterior à data final.' }
  return { ok: true, filters: { categoryId: categoryId as RevenueCategory | null, receivedFrom: from, receivedTo: to } }
}
