/**
 * DEV-R02-M01-P03 — decisão de EXIBIÇÃO das Conferências Administrativas (DEC-AUD-M01-012/B).
 * Espelha `decideConferenceAccess` sem os fatos da parceria (que o navegador pode não ter):
 * apenas decide o que mostrar. O servidor decide de novo a cada operação.
 */
import { evaluate, isCommerciallySuspended, type AuthorizationContext, type DenialReason } from '../../../domain/authorization.ts'
import { CONFERENCE_VIEW_PERMISSION } from '../../../domain/revenuePlanConferences.ts'

export type ConferenceUiAccess =
  | { readonly consult: false; readonly reason: DenialReason }
  | {
      readonly consult: true
      /** `all`: administrador (rascunhos e concluídas); `finalized`: `financial.view`. */
      readonly visibility: 'all' | 'finalized'
      /** Criar, editar, concluir e substituir: somente o administrador, fora da suspensão comercial. */
      readonly canManage: boolean
      readonly suspended: boolean
    }

export function conferenceUiAccess(context: AuthorizationContext): ConferenceUiAccess {
  const base = evaluate(context, { kind: 'view-own-permissions' })
  if (!base.allowed) return { consult: false, reason: base.reason }
  const suspended = context.organization ? isCommerciallySuspended(context.organization) : false
  // O administrador consulta sem `financial.view` (nenhuma permissão financeira implícita é concedida).
  if (base.authority === 'administrator') return { consult: true, visibility: 'all', canManage: !suspended, suspended }
  const financial = evaluate(context, { kind: 'consult', permission: CONFERENCE_VIEW_PERMISSION })
  if (!financial.allowed) return { consult: false, reason: financial.reason }
  return { consult: true, visibility: 'finalized', canManage: false, suspended }
}
