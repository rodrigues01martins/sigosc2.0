/** DEV-REC-E3 — cliente de receitas SIMULADO (dados fictícios, sem rede). Cursores opacos fictícios. */
import type { RevenueListOptions, RevenueReadFailure, RevenuesApi, RevenueView } from '../../src/services/revenues/types.ts'

export function revenue(id: string, receivedOn: string, extra: Partial<RevenueView> = {}): RevenueView {
  return {
    id, categoryId: 'public-transfer', description: null, amountCents: 100000, netAmountCents: 100000, allocatedReturnsCents: 0, receivedOn,
    exceptionJustification: null, planningLink: null, bankAccountId: null, receiptDocumentRef: null,
    planReference: { workPlanId: 'v2', basis: 'effective-date', conferenceIds: [] }, ...extra,
  }
}

/** `store['oscId/partnershipId']` → receitas (ordenadas como o servidor: data desc, id desc). */
export function fakeRevenues(store: Record<string, RevenueView[]> = {}) {
  const calls: { op: 'list' | 'get' | 'create'; args: unknown[] }[] = []
  const fail: { list?: RevenueReadFailure; get?: RevenueReadFailure } = {}
  const held: (() => void)[] = []
  let hold = false
  const later = <T,>(v: T): Promise<T> => (hold ? new Promise((r) => held.push(() => r(v))) : Promise.resolve(v))
  const sorted = (k: string) => [...(store[k] ?? [])].sort((a, b) => (a.receivedOn !== b.receivedOn ? (a.receivedOn < b.receivedOn ? 1 : -1) : a.id < b.id ? 1 : -1))
  const api: RevenuesApi = {
    async create(...args) {
      calls.push({ op: 'create', args })
      return { ok: false, error: 'unavailable' }
    },
    async list(oscId, partnershipId, options: RevenueListOptions = {}) {
      calls.push({ op: 'list', args: [oscId, partnershipId, options] })
      if (fail.list) return later(fail.list)
      let items = sorted(`${oscId}/${partnershipId}`)
      if (options.categoryId) items = items.filter((r) => r.categoryId === options.categoryId)
      if (options.receivedFrom) items = items.filter((r) => r.receivedOn >= (options.receivedFrom as string))
      if (options.receivedTo) items = items.filter((r) => r.receivedOn <= (options.receivedTo as string))
      const start = options.cursor ? Number(/^opaco:(\d+)$/.exec(options.cursor)?.[1] ?? NaN) : 0
      if (Number.isNaN(start)) return later({ ok: false, error: 'invalid-cursor', status: 400 })
      const size = options.pageSize ?? 25
      const page = items.slice(start, start + size)
      return later({ ok: true, items: page, nextCursor: start + size < items.length ? `opaco:${start + size}` : null })
    },
    async get(oscId, partnershipId, revenueId) {
      calls.push({ op: 'get', args: [oscId, partnershipId, revenueId] })
      if (fail.get) return later(fail.get)
      const found = (store[`${oscId}/${partnershipId}`] ?? []).find((r) => r.id === revenueId)
      return later(found ? { ok: true, revenue: found } : { ok: false, error: 'not-found', status: 404 })
    },
  }
  return { api, calls, fail, store, holdResponses: () => void (hold = true), release: () => { hold = false; held.splice(0).forEach((r) => r()) } }
}
