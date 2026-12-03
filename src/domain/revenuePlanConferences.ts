/**
 * DEV-R02-M01-P01-C01 — Conferência administrativa da versão do Plano de Trabalho aplicável a receitas
 * (DEC-AUD-M01-001 a 010). Módulo de DOMÍNIO, puro e determinístico: o servidor relê os fatos
 * autoritativos em transação e aplica estas decisões. A conclusão de uma conferência NÃO é aprovação
 * jurídica nem alteração formal do Plano: apenas registra, de forma rastreável, a versão a utilizar
 * num intervalo em que a determinação automática (`applicableVersionOn`) é indeterminada.
 */
import { evaluate, isCommerciallySuspended, type Authority, type AuthorizationContext, type DenialReason } from './authorization.ts'
import { allowsNewOperationalRecords, hasFinancialTransfer, isValidDate, type AdministrativeStatus, type InstrumentId } from './partnerships.ts'
import { isAcceptableRevenueText, normalizedRevenueText } from './revenues.ts'
import { isVersionId, type StoredActivationStatus, type VersionTimelineEntry } from './workPlanVersions.ts'

export const CONFERENCE_SCHEMA_VERSION = 1
/** DEC-AUD-M01-012/B: permissão individual EXISTENTE (nenhuma nova permissão no catálogo). */
export const CONFERENCE_VIEW_PERMISSION = 'financial.view' as const
export const MAX_CONFERENCE_TEXT = 2000
export const MAX_SUPERSEDED_CONFERENCES = 20
export const CONFERENCE_ID_PATTERN = /^rpc_[0-9a-f]{64}$/
export type ConferenceStatus = 'draft' | 'finalized'

/** Conteúdo editável (rascunho admite campos nulos — DEC-AUD-M01-009). */
export interface ConferenceContent {
  readonly workPlanId: string | null
  readonly periodStart: string | null
  readonly periodEnd: string | null
  /** Descrição da situação documental examinada. */
  readonly documentaryStatus: string | null
  readonly justification: string | null
  /** Referência documental verificável (DEC-AUD-M01-003: obrigatória; upload opcional e não implementado). */
  readonly documentReference: string | null
  /** Conferências finalizadas que esta substitui (DEC-AUD-M01-007), com justificativa no campo próprio. */
  readonly supersedes: readonly string[]
}
export const CONFERENCE_CONTENT_FIELDS = [
  'workPlanId', 'periodStart', 'periodEnd', 'documentaryStatus', 'justification', 'documentReference', 'supersedes',
] as const

/** Elemento da cadeia de versões capturado na conclusão (base da revalidação — DEC-AUD-M01-005). */
export interface ChainElement {
  readonly id: string
  readonly sequence: number
  readonly registrationStatus: 'finalized'
  readonly activationStatus: StoredActivationStatus | null
  readonly effectiveDate: string | null
}

export interface ConferenceFacts extends ConferenceContent {
  readonly id: string
  readonly status: ConferenceStatus
  /** Somente em conferências finalizadas. */
  readonly chainSnapshot: readonly ChainElement[] | null
}

export interface FinalizedConference extends ConferenceFacts {
  readonly status: 'finalized'
  readonly workPlanId: string
  readonly periodStart: string
  readonly periodEnd: string
  readonly chainSnapshot: readonly ChainElement[]
}

export type ConferenceValidation =
  | { readonly ok: true; readonly content: ConferenceContent }
  | { readonly ok: false; readonly fields: Record<string, string> }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function text(raw: unknown, field: string, fields: Record<string, string>): string | null {
  if (raw !== undefined && raw !== null && typeof raw !== 'string') { fields[field] = 'invalid'; return null }
  const value = normalizedRevenueText(raw)
  if (!isAcceptableRevenueText(value, MAX_CONFERENCE_TEXT)) { fields[field] = 'invalid'; return null }
  return value
}

/** Validação do RASCUNHO: campos ausentes/vazios viram `null`; valores presentes devem ser válidos. */
export function validateConferenceContent(raw: unknown): ConferenceValidation {
  if (!isObject(raw)) return { ok: false, fields: { data: 'invalid' } }
  const fields: Record<string, string> = {}
  for (const k of Object.keys(raw)) if (!(CONFERENCE_CONTENT_FIELDS as readonly string[]).includes(k)) fields[k] = 'unknown-field'
  const workPlanId = raw.workPlanId ?? null
  if (workPlanId !== null && !isVersionId(workPlanId)) fields.workPlanId = 'invalid'
  const periodStart = raw.periodStart ?? null
  const periodEnd = raw.periodEnd ?? null
  if (periodStart !== null && !isValidDate(periodStart)) fields.periodStart = 'invalid-date'
  if (periodEnd !== null && !isValidDate(periodEnd)) fields.periodEnd = 'invalid-date'
  if (isValidDate(periodStart) && isValidDate(periodEnd) && periodEnd < periodStart) fields.periodEnd = 'invalid-interval'
  const documentaryStatus = text(raw.documentaryStatus, 'documentaryStatus', fields)
  const justification = text(raw.justification, 'justification', fields)
  const documentReference = text(raw.documentReference, 'documentReference', fields)
  const supersedesRaw = raw.supersedes ?? []
  let supersedes: string[] = []
  if (!Array.isArray(supersedesRaw) || supersedesRaw.length > MAX_SUPERSEDED_CONFERENCES ||
      supersedesRaw.some((x) => typeof x !== 'string' || !CONFERENCE_ID_PATTERN.test(x)) ||
      new Set(supersedesRaw).size !== supersedesRaw.length) fields.supersedes = 'invalid'
  else supersedes = [...(supersedesRaw as string[])].sort()
  if (Object.keys(fields).length) return { ok: false, fields }
  return { ok: true, content: {
    workPlanId: workPlanId as string | null, periodStart: periodStart as string | null, periodEnd: periodEnd as string | null,
    documentaryStatus, justification, documentReference, supersedes,
  } }
}

/** Conclusão: validação completa (DEC-AUD-M01-003/004). */
export function completenessErrors(content: ConferenceContent): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const k of ['workPlanId', 'periodStart', 'periodEnd', 'documentaryStatus', 'justification', 'documentReference'] as const) {
    if (content[k] === null) fields[k] = 'required'
  }
  if (content.periodStart !== null && content.periodEnd !== null && content.periodEnd < content.periodStart) fields.periodEnd = 'invalid-interval'
  return fields
}

// ---------------------------------------------------------------------------
// Autorização (DEC-AUD-M01-002 e 010)
// ---------------------------------------------------------------------------

export type ConferenceDenial = DenialReason | 'partnership-not-found' | 'financial-not-applicable' | 'partnership-archived'
export type ConferenceDecision =
  | {
      readonly allowed: true
      readonly authority: Authority
      /** DEC-AUD-M01-012/B: `all` (administrador: rascunhos e concluídas) ou `finalized` (financial.view). */
      readonly visibility: 'all' | 'finalized'
    }
  | { readonly allowed: false; readonly reason: ConferenceDenial }

export interface ConferencePartnershipFacts {
  readonly instrument: InstrumentId
  readonly administrativeStatus: AdministrativeStatus
}

function partnershipDenial(partnership: ConferencePartnershipFacts | null, mode: 'manage' | 'consult'): ConferenceDenial | null {
  if (!partnership) return 'partnership-not-found'
  if (!hasFinancialTransfer(partnership.instrument)) return 'financial-not-applicable'
  if (mode === 'manage' && !allowsNewOperationalRecords(partnership.administrativeStatus)) return 'partnership-archived'
  return null
}

/**
 * Gerenciamento (`manage`: criar, editar, concluir, substituir) — DEC-AUD-M01-002/010: somente o administrador único
 * (`oscs/{oscId}.administratorUid`) com vínculo ativo; bloqueado na suspensão comercial. Nenhuma permissão financeira
 * (`financial.view`/`financial.edit`) nem delegação habilita o gerenciamento, e o administrador não precisa delas.
 *
 * Consulta (`consult`) — DEC-AUD-M01-012/B, duas modalidades:
 * - administrativa: o administrador consulta rascunhos e concluídas, inclusive na suspensão comercial;
 * - financeira: `financial.view` individual consulta SOMENTE concluídas; na suspensão, negada (regra `consult`).
 * `financial.edit` isoladamente não concede consulta.
 */
export function decideConferenceAccess(
  context: AuthorizationContext,
  partnership: ConferencePartnershipFacts | null,
  mode: 'manage' | 'consult',
): ConferenceDecision {
  const base = evaluate(context, { kind: 'view-own-permissions' })
  if (!base.allowed) return base
  if (base.authority === 'administrator') {
    if (mode === 'manage' && context.organization && isCommerciallySuspended(context.organization)) {
      return { allowed: false, reason: 'commercial-suspension' }
    }
    const denial = partnershipDenial(partnership, mode)
    return denial ? { allowed: false, reason: denial } : { allowed: true, authority: 'administrator', visibility: 'all' }
  }
  if (mode === 'manage') return { allowed: false, reason: 'not-administrator' }
  const financial = evaluate(context, { kind: 'consult', permission: CONFERENCE_VIEW_PERMISSION })
  if (!financial.allowed) return financial
  const denial = partnershipDenial(partnership, mode)
  return denial ? { allowed: false, reason: denial } : { allowed: true, authority: financial.authority, visibility: 'finalized' }
}

// ---------------------------------------------------------------------------
// Cadeia de versões e revalidação (DEC-AUD-M01-005)
// ---------------------------------------------------------------------------

/** Elementos documentais relevantes: somente versões finalizadas, em ordem de sequência. */
export function chainSnapshotOf(versions: readonly VersionTimelineEntry[]): ChainElement[] {
  return versions
    .filter((v) => v.registrationStatus === 'finalized')
    .map((v) => ({ id: v.id, sequence: v.sequence, registrationStatus: 'finalized' as const, activationStatus: v.activationStatus, effectiveDate: v.sequence > 1 ? v.effectiveDate : null }))
    .sort((a, b) => a.sequence - b.sequence)
}

export type Revalidation = 'applicable' | 'not-applicable' | 'indeterminate'

/** Evolução de ativação esperada sem alterar o conteúdo examinado (sucessão cadastral normal). */
function compatibleActivation(before: ChainElement, now: ChainElement): boolean {
  if (before.activationStatus === now.activationStatus) return true
  if (now.activationStatus !== 'superseded') return false
  return before.activationStatus === 'active' || (before.sequence === 1 && before.activationStatus === null)
}

/**
 * Comparação determinística entre a cadeia capturada na conclusão e a cadeia atual.
 * - `not-applicable`: a versão indicada deixou de existir como versão finalizada.
 * - `indeterminate`: algum elemento examinado mudou (sequência, data de efeitos, situação) ou surgiu versão
 *   finalizada cujos efeitos podem alcançar o intervalo (sem data de efeitos, ou com data ≤ fim do intervalo).
 * - `applicable`: nada relevante mudou. Datas e versões nunca são alteradas automaticamente.
 */
export function revalidateConference(conference: FinalizedConference, versions: readonly VersionTimelineEntry[]): Revalidation {
  const current = chainSnapshotOf(versions)
  if (!current.some((v) => v.id === conference.workPlanId)) return 'not-applicable'
  if (!conference.chainSnapshot.some((v) => v.id === conference.workPlanId)) return 'indeterminate'
  for (const before of conference.chainSnapshot) {
    const now = current.find((v) => v.id === before.id)
    if (!now || now.sequence !== before.sequence || now.effectiveDate !== before.effectiveDate || !compatibleActivation(before, now)) return 'indeterminate'
  }
  for (const now of current) {
    if (conference.chainSnapshot.some((v) => v.id === now.id)) continue
    if (now.sequence === 1 || now.effectiveDate === null || now.effectiveDate <= conference.periodEnd) return 'indeterminate'
  }
  return 'applicable'
}

// ---------------------------------------------------------------------------
// Substituição, vigência por data e conflitos (DEC-AUD-M01-007 e 008)
// ---------------------------------------------------------------------------

export const covers = (c: { periodStart: string; periodEnd: string }, date: string) => c.periodStart <= date && date <= c.periodEnd
const overlaps = (a: { periodStart: string; periodEnd: string }, b: { periodStart: string; periodEnd: string }) =>
  a.periodStart <= b.periodEnd && b.periodStart <= a.periodEnd

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function isFinalized(c: ConferenceFacts): c is FinalizedConference {
  return c.status === 'finalized' && c.workPlanId !== null && c.periodStart !== null && c.periodEnd !== null && c.chainSnapshot !== null
}

/**
 * Conferências EFETIVAS numa data: finalizadas, cujo intervalo contém a data e que não foram substituídas por
 * conferência finalizada cujo intervalo também contém a data (substituição parcial respeita o recorte).
 */
export function effectiveConferencesOn(conferences: readonly ConferenceFacts[], date: string): FinalizedConference[] {
  const finalized = conferences.filter(isFinalized)
  return finalized.filter((c) => covers(c, date) &&
    !finalized.some((s) => s.id !== c.id && s.supersedes.includes(c.id) && covers(s, date)))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
}

export type ConferenceResolution =
  | { readonly status: 'resolved'; readonly workPlanId: string; readonly conferenceIds: readonly string[] }
  | { readonly status: 'conference-required' | 'conference-conflict' | 'conference-indeterminate' }

/**
 * Uso numa receita (somente quando a versão é indeterminada). O usuário NÃO escolhe a conferência.
 * DEC-AUD-M01-011/B: cada conferência efetiva na data é revalidada individualmente.
 * - `not-applicable`: não fundamenta a receita e é DESCARTADA; não bloqueia por simplesmente existir.
 * - `indeterminate`: continuidade não comprovada → bloqueio preventivo (não equivale a não aplicável).
 * - `applicable`: fundamentos; versões divergentes → conflito; nenhum fundamento → conferência exigida.
 * Nunca se usa “a mais recente”; somente as conferências efetivamente utilizadas são retornadas.
 */
export function resolveConferenceOn(conferences: readonly ConferenceFacts[], versions: readonly VersionTimelineEntry[], date: string): ConferenceResolution {
  const results = effectiveConferencesOn(conferences, date).map((c) => ({ c, r: revalidateConference(c, versions) }))
  if (results.some((x) => x.r === 'indeterminate')) return { status: 'conference-indeterminate' }
  const grounds = results.filter((x) => x.r === 'applicable').map((x) => x.c)
  const [first] = grounds
  if (!first) return { status: 'conference-required' }
  if (grounds.some((c) => c.workPlanId !== first.workPlanId)) return { status: 'conference-conflict' }
  return { status: 'resolved', workPlanId: first.workPlanId, conferenceIds: grounds.map((c) => c.id) }
}

export type FinalizationDenial =
  | 'incomplete'
  | 'version-not-finalized'
  | 'supersede-invalid'
  | 'conference-conflict'

export type FinalizationCheck =
  | { readonly ok: true; readonly conference: FinalizedConference }
  | { readonly ok: false; readonly reason: FinalizationDenial; readonly fields?: Record<string, string>; readonly conflictingIds?: readonly string[] }

/**
 * Conclusão (DEC-AUD-M01-004/007/008/009): conteúdo completo; versão indicada finalizada; substituídas
 * finalizadas, da mesma parceria, sem autorreferência e com intervalo sobreposto; e nenhuma conferência
 * efetiva e aplicável, com versão diferente, em qualquer data do intervalo após a substituição.
 */
export function checkConferenceFinalization(
  target: ConferenceFacts,
  others: readonly ConferenceFacts[],
  versions: readonly VersionTimelineEntry[],
): FinalizationCheck {
  if (target.status !== 'draft') return { ok: false, reason: 'incomplete' }
  const fields = completenessErrors(target)
  if (Object.keys(fields).length) return { ok: false, reason: 'incomplete', fields }
  const snapshot = chainSnapshotOf(versions)
  if (!snapshot.some((v) => v.id === target.workPlanId)) return { ok: false, reason: 'version-not-finalized' }
  const candidate: FinalizedConference = { ...(target as FinalizedConference), status: 'finalized', chainSnapshot: snapshot }
  const rest = others.filter((c) => c.id !== target.id)
  for (const id of candidate.supersedes) {
    const old = rest.find((c) => c.id === id)
    if (id === target.id || !old || !isFinalized(old) || !overlaps(old, candidate)) return { ok: false, reason: 'supersede-invalid' }
  }
  const all = [...rest, candidate]
  const points = new Set<string>([candidate.periodStart])
  for (const c of rest.filter(isFinalized)) {
    for (const p of [c.periodStart, addDays(c.periodEnd, 1)]) if (p > candidate.periodStart && p <= candidate.periodEnd) points.add(p)
  }
  const conflicting = new Set<string>()
  for (const p of points) {
    for (const c of effectiveConferencesOn(all, p)) {
      if (c.id !== candidate.id && c.workPlanId !== candidate.workPlanId && revalidateConference(c, versions) === 'applicable') conflicting.add(c.id)
    }
  }
  if (conflicting.size) return { ok: false, reason: 'conference-conflict', conflictingIds: [...conflicting].sort() }
  return { ok: true, conference: candidate }
}
