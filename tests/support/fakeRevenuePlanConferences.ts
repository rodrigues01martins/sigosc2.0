/**
 * Fakes das APIs de conferências e das consultas contextuais (DEV-R02-M01-P03 e P03-C01) — testes de
 * interface; dados fictícios, sem rede. Estado em memória, chamadas registradas e falhas injetáveis.
 */
import type { ConferenceFailure, ConferenceView, RevenuePlanConferencesApi } from '../../src/services/revenuePlanConferences/types.ts'
import type { ContextFailure, ContextPartnership, ContextVersion, RevenuePlanContextApi } from '../../src/services/revenuePlanContext/types.ts'
import { USERS } from './organizationFixtures.ts'

const ADMIN = USERS.MULTI
export const rpc = (n: number) => `rpc_${n.toString(16).padStart(64, '0')}`

export function conference(id: string, over: Partial<ConferenceView> = {}): ConferenceView {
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
export function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('valor esperado ausente')
  return value
}
export const draft = (id: string, over: Partial<ConferenceView> = {}) =>
  conference(id, { status: 'draft', revalidation: null, finalizedBy: null, finalizedAt: null, documentReference: null, revision: 1, ...over })

/** API simulada: guarda estado, registra chamadas e permite injetar falhas por operação. */
export function fakeApi(initial: ConferenceView[], { viewer = 'admin' as 'admin' | 'financial' } = {}) {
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


export const CONTEXT_PARTNERSHIPS: ContextPartnership[] = [
  { id: 'pAlfaColaboracao06', label: 'Termo de Colaboração 06/2026', administrativeStatus: 'em-execucao' },
  { id: 'pAlfaFomento02xxxxx', label: 'Termo de Fomento 02/2026', administrativeStatus: 'suspensa' },
  { id: 'pAlfaFomento03Arq', label: 'Termo de Fomento 03/2025', administrativeStatus: 'arquivada' },
]
export const CONTEXT_VERSIONS: ContextVersion[] = [
  { id: 'original', sequence: 1, effectiveDate: null, activationStatus: 'superseded' },
  { id: 'v2', sequence: 2, effectiveDate: '2026-03-01', activationStatus: 'active' },
]

/** Consultas contextuais simuladas: relação por OSC e versões por parceria; falhas persistentes injetáveis. */
export function fakeContext({ partnerships = { 'osc-alfa': CONTEXT_PARTNERSHIPS } as Record<string, ContextPartnership[]>, versions = {} as Record<string, ContextVersion[]> } = {}) {
  const calls: { op: string; args: string[] }[] = []
  const fail: Partial<Record<'partnerships' | 'versions', ContextFailure>> = {}
  /** Respostas retidas até `release()` (simula resposta tardia após troca de contexto). */
  const held: (() => void)[] = []
  let hold = false
  const later = <T,>(value: T) => (hold ? new Promise<T>((resolve) => held.push(() => resolve(value))) : Promise.resolve(value))
  const api: RevenuePlanContextApi = {
    async partnerships(oscId) {
      calls.push({ op: 'partnerships', args: [oscId] })
      return later(fail.partnerships ?? { ok: true as const, items: partnerships[oscId] ?? [], omitted: 0 })
    },
    async versions(oscId, partnershipId) {
      calls.push({ op: 'versions', args: [oscId, partnershipId] })
      return later(fail.versions ?? { ok: true as const, items: versions[partnershipId] ?? CONTEXT_VERSIONS })
    },
  }
  return {
    api, calls, fail,
    holdResponses: () => void (hold = true),
    release: () => { hold = false; held.splice(0).forEach((r) => r()) },
  }
}
