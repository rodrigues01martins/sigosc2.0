/**
 * DEV-REC-E1 — Serviço Contextual Financeiro (DEC-REC-TEC-001/B): decisão PURA de autorização da consulta
 * contextual das parcerias financeiras da OSC, independente das Conferências Administrativas.
 *
 * Avalia SEPARADAMENTE as duas competências financeiras pelo avaliador do domínio:
 * - `consult financial.view`: na suspensão comercial, somente o administrador que POSSUI a permissão;
 * - `operate financial.edit`: nunca na suspensão comercial (não contorna o bloqueio).
 * Basta uma delas. O administrador não tem competência financeira implícita, e `partnerships.view` não habilita.
 * Autorizar esta consulta NÃO autoriza listar receitas nem cadastrar lançamentos (decisões do serviço financeiro).
 */
import { evaluate, type AuthorizationContext, type DenialReason } from './authorization.ts'
import { REVENUE_EDIT_PERMISSION, REVENUE_VIEW_PERMISSION } from './revenuePrerequisites.ts'

export type FinancialContextDecision =
  | { readonly allowed: true; readonly viaConsult: boolean; readonly viaOperate: boolean }
  | { readonly allowed: false; readonly reason: DenialReason }

export function decideFinancialPartnershipContextAccess(context: AuthorizationContext): FinancialContextDecision {
  const consult = evaluate(context, { kind: 'consult', permission: REVENUE_VIEW_PERMISSION })
  const operate = evaluate(context, { kind: 'operate', permission: REVENUE_EDIT_PERMISSION })
  if (consult.allowed || operate.allowed) return { allowed: true, viaConsult: consult.allowed, viaOperate: operate.allowed }
  // Somente a ESCOLHA do motivo (a autorização já foi decidida acima pelo avaliador): quando falta a consulta e a
  // única competência existente (`financial.edit`) é a bloqueada pela suspensão, o motivo útil é a suspensão.
  const editBlockedBySuspension =
    consult.reason === 'permission-not-granted' && operate.reason === 'commercial-suspension' &&
    (context.membership?.permissions.includes(REVENUE_EDIT_PERMISSION) ?? false)
  return { allowed: false, reason: editBlockedBySuspension ? 'commercial-suspension' : consult.reason }
}
