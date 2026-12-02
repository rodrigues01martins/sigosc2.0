/**
 * DEV-R01-P01-IMP — pré-condições de acesso à execução financeira de receitas.
 * Decisões puras; o servidor deve obter os fatos autoritativos novamente a cada operação.
 * Não constitui serviço de cadastro, edição, consulta, nem persiste receitas.
 */
import { evaluate, type Authority, type AuthorizationContext, type DenialReason } from './authorization.ts'
import { allowsNewOperationalRecords, hasFinancialTransfer, type AdministrativeStatus, type InstrumentId } from './partnerships.ts'
import { ORIGINAL_WORK_PLAN_ID } from './workPlans.ts'

export const REVENUE_VIEW_PERMISSION = 'financial.view' as const
export const REVENUE_EDIT_PERMISSION = 'financial.edit' as const
export const REVENUE_ORIGINAL_WORK_PLAN_ID = ORIGINAL_WORK_PLAN_ID

export interface RevenuePartnershipFacts {
  readonly instrument: InstrumentId
  readonly administrativeStatus: AdministrativeStatus
}

export interface RevenueOriginalPlanFacts {
  readonly oscId: string
  readonly partnershipId: string
  readonly registrationStatus: string
}

export type RevenuePrerequisiteDenial =
  | DenialReason
  | 'partnership-not-found'
  | 'financial-not-applicable'
  | 'partnership-archived'
  | 'original-work-plan-not-finalized'
  | 'invalid-state'

export type RevenuePrerequisiteDecision =
  | { readonly allowed: true; readonly authority: Authority }
  | { readonly allowed: false; readonly reason: RevenuePrerequisiteDenial }

/**
 * Somente consulta, sem exigir finalização do Plano ou financial.edit.
 * O backend deve confirmar o vínculo entre a receita consultada e a parceria.
 */
export function decideRevenueConsultation(context: AuthorizationContext): RevenuePrerequisiteDecision {
  return evaluate(context, { kind: 'consult', permission: REVENUE_VIEW_PERMISSION })
}

/**
 * Só libera a pré-condição de cadastro: ainda não grava receita.
 * financial.edit não concede financial.view, work-plan.edit ou partnerships.view.
 * Plano posterior (v2 etc.) não é uma condição de cadastro.
 */
export function decideRevenueCreation(
  context: AuthorizationContext,
  partnership: RevenuePartnershipFacts | null,
  originalPlan: RevenueOriginalPlanFacts | null,
  partnershipId: string,
): RevenuePrerequisiteDecision {
  const access = evaluate(context, { kind: 'operate', permission: REVENUE_EDIT_PERMISSION })
  if (!access.allowed) return access
  if (!partnership) return { allowed: false, reason: 'partnership-not-found' }
  if (!hasFinancialTransfer(partnership.instrument)) return { allowed: false, reason: 'financial-not-applicable' }
  if (!allowsNewOperationalRecords(partnership.administrativeStatus)) {
    return { allowed: false, reason: 'partnership-archived' }
  }
  if (!originalPlan) return { allowed: false, reason: 'original-work-plan-not-finalized' }
  if (originalPlan.oscId !== context.oscId || originalPlan.partnershipId !== partnershipId) {
    return { allowed: false, reason: 'invalid-state' }
  }
  if (originalPlan.registrationStatus !== 'finalized') {
    return { allowed: false, reason: 'original-work-plan-not-finalized' }
  }
  return access
}
