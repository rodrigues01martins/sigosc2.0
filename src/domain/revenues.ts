/** DEV-R02-M01-P01: lançamento de receitas (DEC-R02 e PREP-R02-02 DIV-01/02/03). */
import { isValidDate } from './partnerships.ts'

export const REVENUE_CATEGORIES = ['public-transfer', 'counterpart', 'investment-income', 'other'] as const
export type RevenueCategory = (typeof REVENUE_CATEGORIES)[number]
export const MAX_REVENUE_CENTS = 100_000_000_000
export const MAX_REVENUE_TEXT = 2000
/** Schema 1: receitas gravadas antes do C01 (sem `planReference`); preservadas, sem migração. */
export const REVENUE_SCHEMA_VERSION_V1 = 1
/** Schema 2 (C01): inclui `planReference` (versão do Plano usada e base da determinação). */
export const REVENUE_SCHEMA_VERSION = 2
export const REVENUE_PLAN_BASES = ['effective-date', 'before-first-alteration', 'conference'] as const
export type RevenuePlanBasis = (typeof REVENUE_PLAN_BASES)[number]
export interface RevenuePlanReference {
  readonly workPlanId: string
  readonly basis: RevenuePlanBasis
  /** Conferências administrativas usadas (vazio quando a versão foi determinada sem conferência). */
  readonly conferenceIds: readonly string[]
}

export interface RevenueInput {
  readonly categoryId: RevenueCategory
  readonly description: string | null
  readonly amountCents: number
  readonly receivedOn: string
  readonly exceptionJustification: string | null
  readonly planningLink: null
  readonly bankAccountId: null
  readonly receiptDocumentRef: null
}
export type RevenueValidation =
  | { readonly ok: true; readonly data: RevenueInput }
  | { readonly ok: false; readonly fields: Record<string, string> }

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const INPUT_FIELDS = [
  'categoryId', 'description', 'amountCents', 'receivedOn', 'exceptionJustification',
  'planningLink', 'bankAccountId', 'receiptDocumentRef',
]
// eslint-disable-next-line no-control-regex -- recusa intencional de controles em textos financeiros
const CONTROL = /[\u0000-\u001F\u007F\u200B-\u200F\u2028\u2029]/u

/**
 * Canonicalização de texto para persistência e digest (protocolo v2, DEV-R02-M01-P01-C01 / AUD-M01-002):
 * Unicode NFC + trim; texto vazio ou composto apenas por espaços resulta em `null`.
 */
export function normalizedRevenueText(raw: unknown): string | null {
  if (raw === undefined || raw === null || typeof raw !== 'string') return null
  const text = raw.normalize('NFC').trim()
  return text === '' ? null : text
}
/**
 * Protocolo v1 (CONGELADO): reproduz exatamente a normalização anterior ao C01, em que texto só com
 * espaços resultava em `''`. Usado SOMENTE para verificar reenvios de marcadores gravados antes do C01.
 */
export function legacyRevenueTextV1(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') return null
  return raw.normalize('NFC').trim()
}
/** Política comum de texto (tamanho e caracteres de controle) aplicada ao texto já normalizado. */
export function isAcceptableRevenueText(text: string | null, max = MAX_REVENUE_TEXT): boolean {
  return text === null || (text.length <= max && !CONTROL.test(text))
}
/**
 * AUD-M01-008: validação SINTÁTICA (independente do Plano). Inclui data civil válida e não futura,
 * para que a data seja validada ANTES de determinar a versão aplicável.
 */
export function validateRevenueSyntax(raw: unknown, today: string): RevenueValidation {
  if (!isObject(raw)) return { ok: false, fields: { data: 'invalid' } }
  const fields: Record<string, string> = {}
  for (const k of Object.keys(raw)) if (!INPUT_FIELDS.includes(k)) fields[k] = 'unknown-field'
  const categoryId = raw.categoryId
  if (!REVENUE_CATEGORIES.some(c => c === categoryId)) fields.categoryId = 'invalid'
  const amountCents = raw.amountCents
  if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) ||
      amountCents <= 0 || amountCents > MAX_REVENUE_CENTS) fields.amountCents = 'out-of-range'
  const receivedOn = raw.receivedOn
  if (!isValidDate(receivedOn)) fields.receivedOn = 'invalid-date'
  else if (receivedOn > today) fields.receivedOn = 'in-future'
  const description = normalizedRevenueText(raw.description)
  if (raw.description !== undefined && raw.description !== null && typeof raw.description !== 'string') fields.description = 'invalid'
  else if (!isAcceptableRevenueText(description)) fields.description = 'invalid'
  else if (categoryId === 'other' && !description) fields.description = 'required'
  const justification = normalizedRevenueText(raw.exceptionJustification)
  if (raw.exceptionJustification !== undefined && raw.exceptionJustification !== null &&
      typeof raw.exceptionJustification !== 'string') fields.exceptionJustification = 'invalid'
  else if (!isAcceptableRevenueText(justification)) fields.exceptionJustification = 'invalid'
  for (const key of ['planningLink', 'bankAccountId', 'receiptDocumentRef']) {
    if (raw[key] !== null && raw[key] !== undefined) fields[key] = 'reference-unavailable'
  }
  if (Object.keys(fields).length) return { ok: false, fields }
  return { ok: true, data: {
    categoryId: categoryId as RevenueCategory,
    description,
    amountCents: amountCents as number,
    receivedOn: receivedOn as string,
    exceptionJustification: justification,
    planningLink: null, bankAccountId: null, receiptDocumentRef: null,
  } }
}
/** Validação completa: sintática + regras temporais do período de execução da versão aplicável. */
export function validateRevenueInput(raw: unknown, today: string, executionPeriod: {
  start: string; end: string
}): RevenueValidation {
  const syntax = validateRevenueSyntax(raw, today)
  const fields: Record<string, string> = syntax.ok ? {} : { ...syntax.fields }
  if (!isValidDate(executionPeriod.start) || !isValidDate(executionPeriod.end) ||
      executionPeriod.end < executionPeriod.start) fields.executionPeriod = 'invalid-state'
  if (isObject(raw) && fields.exceptionJustification === undefined) {
    const receivedOn = raw.receivedOn
    const justification = normalizedRevenueText(raw.exceptionJustification)
    const outOfPeriod = isValidDate(receivedOn) &&
      (receivedOn < executionPeriod.start || receivedOn > executionPeriod.end)
    if (outOfPeriod && !justification) fields.exceptionJustification = 'required'
    if (!outOfPeriod && justification !== null) fields.exceptionJustification = 'not-applicable'
  }
  if (Object.keys(fields).length || !syntax.ok) return { ok: false, fields }
  return syntax
}

type TextNormalizer = (raw: unknown) => string | null
function normalizePayloadWith(raw: unknown, text: TextNormalizer): RevenueInput | null {
  if (!isObject(raw) || Object.keys(raw).some(k => !INPUT_FIELDS.includes(k))) return null
  if (!REVENUE_CATEGORIES.some(c => c === raw.categoryId) ||
      typeof raw.amountCents !== 'number' || !Number.isSafeInteger(raw.amountCents) ||
      raw.amountCents <= 0 || raw.amountCents > MAX_REVENUE_CENTS || !isValidDate(raw.receivedOn)) return null
  const description = text(raw.description)
  const justification = text(raw.exceptionJustification)
  if ((raw.description != null && typeof raw.description !== 'string') ||
      (raw.exceptionJustification != null && typeof raw.exceptionJustification !== 'string') ||
      !isAcceptableRevenueText(description) || !isAcceptableRevenueText(justification) ||
      (raw.categoryId === 'other' && !description)) return null
  if (['planningLink','bankAccountId','receiptDocumentRef'].some(k => raw[k] != null)) return null
  return {
    categoryId: raw.categoryId as RevenueCategory, amountCents: raw.amountCents, receivedOn: raw.receivedOn,
    description, exceptionJustification: justification, planningLink: null, bankAccountId: null, receiptDocumentRef: null,
  }
}
/** Reconstitui o payload canônico (protocolo v2) para verificar reenvios, sem reaplicar regras temporais mutáveis. */
export function normalizeRevenuePayload(raw: unknown): RevenueInput | null {
  return normalizePayloadWith(raw, normalizedRevenueText)
}
/** Protocolo v1 CONGELADO: somente para marcadores gravados antes do C01 (sem `payloadProtocol`). */
export function normalizeRevenuePayloadV1(raw: unknown): RevenueInput | null {
  return normalizePayloadWith(raw, legacyRevenueTextV1)
}
