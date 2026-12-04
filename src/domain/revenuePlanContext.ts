/**
 * DEV-R02-M01-P03-C01 — consultas CONTEXTUAIS mínimas das Conferências Administrativas
 * (DEC-UI-CONF-007/B: parcerias; DEC-UI-CONF-008/B: versões finalizadas do Plano).
 *
 * Competência: exclusivamente a administrativa (`oscs/{oscId}.administratorUid`) com vínculo ativo e OSC
 * cadastralmente ativa. NÃO é consulta dos módulos gerais: não exige nem concede `partnerships.view` ou
 * `work-plan.view`; `financial.view`, `financial.edit` e a delegação não habilitam estas consultas.
 * A suspensão comercial não impede a consulta (o gerenciamento continua bloqueado em `decideConferenceAccess`).
 * As projeções devolvem SOMENTE os campos do contrato; documentos completos nunca chegam ao cliente.
 */
import { evaluate, type AuthorizationContext, type DenialReason } from './authorization.ts'
import { hasFinancialTransfer, isAdministrativeStatus, isInstrument, partnershipTitle, type AdministrativeStatus, type InstrumentId } from './partnerships.ts'
import type { StoredActivationStatus, VersionTimelineEntry } from './workPlanVersions.ts'

export type ContextDecision = { readonly allowed: true } | { readonly allowed: false; readonly reason: DenialReason | 'not-administrator' }

/** Decisão ÚNICA das duas consultas contextuais (o navegador nunca informa a competência). */
export function decideConferenceContextAccess(context: AuthorizationContext): ContextDecision {
  const base = evaluate(context, { kind: 'view-own-permissions' })
  if (!base.allowed) return base
  return base.authority === 'administrator' ? { allowed: true } : { allowed: false, reason: 'not-administrator' }
}

/** Projeção mínima de parceria (nenhum dado cadastral completo, documental ou financeiro). */
export interface ContextPartnership {
  readonly id: string
  readonly label: string
  readonly administrativeStatus: AdministrativeStatus
}

const MAX_INSTRUMENT_NUMBER = 60
const isInstrumentNumber = (v: unknown): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= MAX_INSTRUMENT_NUMBER && v === v.trim() && ![...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)

/**
 * Parceria elegível: instrumento COM transferência financeira e identificação legível íntegra.
 * `eligible` = fatos íntegros conforme o leitor do servidor (`partnershipFacts`); sem eles, a parceria
 * também seria recusada pela API de conferências, então não é oferecida (contada em `omitted`).
 */
export function contextPartnershipItem(
  id: string,
  raw: { instrument: unknown; instrumentNumber: unknown; administrativeStatus: unknown },
  eligible: boolean,
): ContextPartnership | 'not-financial' | 'inconsistent' {
  if (!eligible || !isInstrument(raw.instrument) || !isAdministrativeStatus(raw.administrativeStatus) || !isInstrumentNumber(raw.instrumentNumber)) return 'inconsistent'
  if (!hasFinancialTransfer(raw.instrument as InstrumentId)) return 'not-financial'
  return { id, label: partnershipTitle({ instrument: raw.instrument, instrumentNumber: raw.instrumentNumber }), administrativeStatus: raw.administrativeStatus }
}

/** Ordem determinística: identificação legível (pt-BR) e, no empate, identificador. */
export function sortContextPartnerships(items: readonly ContextPartnership[]): ContextPartnership[] {
  return [...items].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Projeção mínima de versão (nenhuma meta, indicador, valor, documento ou conteúdo do Plano). */
export interface ContextVersion {
  readonly id: string
  readonly sequence: number
  /** Data de efeitos DECLARADA no ato; `null` quando não registrada e sempre na original (nunca presumida). */
  readonly effectiveDate: string | null
  /** Situação de ativação GRAVADA (`null` = não gravada, ex.: original legada). */
  readonly activationStatus: StoredActivationStatus | null
}

/**
 * Versões finalizadas (inclusive substituídas), em ordem de sequência formal. Recebe a cadeia já lida pelo
 * MESMO leitor da conclusão de conferências (`planEntry`): `null` = cadeia inconsistente → nada é devolvido.
 * Listar uma versão NÃO declara sua aplicabilidade: isso é decidido na conclusão e na revalidação.
 */
export function contextVersions(entries: readonly VersionTimelineEntry[] | null): ContextVersion[] | null {
  if (entries === null) return null
  return entries
    .filter((e) => e.registrationStatus === 'finalized')
    .sort((a, b) => a.sequence - b.sequence)
    .map((e) => ({ id: e.id, sequence: e.sequence, effectiveDate: e.sequence > 1 ? e.effectiveDate : null, activationStatus: e.activationStatus }))
}
