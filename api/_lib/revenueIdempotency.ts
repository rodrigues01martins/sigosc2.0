/** Protocolo versionado de idempotência do cadastro de receitas; exclusivamente servidor. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { RevenueInput } from '../../src/domain/revenues.ts'
const PREFIX_PAYLOAD = 'SIGOSC:R02-M01:revenue-create:payload:v1\n'
const PREFIX_KEY = 'SIGOSC:R02-M01:request-key:v1\n'
const CURSOR_DOMAIN = 'SIGOSC:R02-M01:cursor:v1\n'
/** C01 (AUD-M01-002): protocolo v2 — texto só com espaços passa a `null`. O v1 permanece congelado. */
const PREFIX_PAYLOAD_V2 = 'SIGOSC:R02-M01-C01:revenue-create:payload:v2\n'
const PREFIX_CONFERENCE_KEY = 'SIGOSC:R02-M01-C01:conference-key:v1\n'
const PREFIX_CONFERENCE_CONTENT = 'SIGOSC:R02-M01-C01:conference-content:v1\n'
/** Protocolo gravado nos marcadores novos; marcadores sem o campo são do protocolo v1. */
export const REVENUE_PAYLOAD_PROTOCOL = 2
export const CURSOR_TTL_SECONDS = 900

/** RFC 8785/JCS para o subconjunto estrito de JSON aceito pelo contrato de receitas. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value) && Number.isSafeInteger(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const record = value as Record<string, unknown>
    return '{' + Object.keys(record).sort().map(key => {
      if (record[key] === undefined) throw new Error('undefined-canonical-field')
      return JSON.stringify(key) + ':' + canonicalJson(record[key])
    }).join(',') + '}'
  }
  throw new Error('invalid-canonical-value')
}
export const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex')
export function revenuePayloadDigest(data: RevenueInput): string {
  return sha256Hex(PREFIX_PAYLOAD + canonicalJson(data))
}
/** v2: mesmo formato canônico, domínio distinto; NÃO substitui digests históricos (v1). */
export function revenuePayloadDigestV2(data: RevenueInput): string {
  return sha256Hex(PREFIX_PAYLOAD_V2 + canonicalJson(data))
}
/** ID determinístico da conferência por autor + requestId (reenvio não duplica). */
export function conferenceIdFor(actorUid: string, requestId: string): string {
  return 'rpc_' + sha256Hex(PREFIX_CONFERENCE_KEY + canonicalJson({
    actorUid, operation: 'revenue-plan-conference.create', requestId,
  }))
}
export function conferenceContentDigest(content: Record<string, unknown>): string {
  return sha256Hex(PREFIX_CONFERENCE_CONTENT + canonicalJson(content))
}
export function revenueRequestKey(actorUid: string, requestId: string): string {
  return 'rr_' + sha256Hex(PREFIX_KEY + canonicalJson({
    actorUid, operation: 'revenue.create', requestId,
  }))
}
export interface RevenueCursor {
  v: 1
  oscId: string
  partnershipId: string
  filterKey: string
  receivedOn: string
  revenueId: string
  expiresAt: number
}
function cursorKey(secret: string): Buffer | null {
  const key = Buffer.from(secret, 'utf8')
  return key.length >= 32 ? key : null
}
export function encodeRevenueCursor(cursor: RevenueCursor, secret: string): string {
  const key = cursorKey(secret)
  if (!key) throw new Error('cursor-not-configured')
  const content = Buffer.from(canonicalJson(cursor), 'utf8').toString('base64url')
  const mac = createHmac('sha256', key).update(CURSOR_DOMAIN + content).digest('base64url')
  return content + '.' + mac
}
export function decodeRevenueCursor(token: string, secret: string, nowSeconds: number): RevenueCursor | null {
  const key = cursorKey(secret)
  if (!key || !/^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{43}$/.test(token)) return null
  const [encoded = '', claimed = ''] = token.split('.')
  const actual = createHmac('sha256', key).update(CURSOR_DOMAIN + encoded).digest()
  const supplied = Buffer.from(claimed, 'base64url')
  if (supplied.length !== actual.length || !timingSafeEqual(supplied, actual)) return null
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const c = parsed as Record<string, unknown>
  if (c.v !== 1 || typeof c.oscId !== 'string' || typeof c.partnershipId !== 'string' ||
      typeof c.filterKey !== 'string' || typeof c.receivedOn !== 'string' || typeof c.revenueId !== 'string' ||
      typeof c.expiresAt !== 'number' || !Number.isSafeInteger(c.expiresAt) ||
      c.expiresAt <= nowSeconds || c.expiresAt > nowSeconds + CURSOR_TTL_SECONDS ||
      !/^\d{4}-\d{2}-\d{2}$/.test(c.receivedOn)) return null
  if (canonicalJson(c) !== Buffer.from(encoded, 'base64url').toString('utf8')) return null
  if (Object.keys(c).length !== 7) return null
  return c as unknown as RevenueCursor
}
export function cursorFilterKey(categoryId: string | null, from: string | null, to: string | null): string {
  return sha256Hex('SIGOSC:R02-M01:filters:v1\n' + canonicalJson({ categoryId, from, to }))
}
