/** DEC-UI-CONF-006/B — classificação do bloqueio `plan-version-indeterminate` e do público da mensagem. */
import { evaluate, type AuthorizationContext } from '../../../domain/authorization.ts'
import type { RevenueApiFailure } from '../../../services/revenues/types.ts'
import { conferenceUiAccess } from './conferenceAccess.ts'

export type ConferenceBlockKind = 'conference-required' | 'conference-conflict' | 'conference-indeterminate'

/** Reconhece o bloqueio `plan-version-indeterminate` devolvido pelo serviço de receitas (C01/C02). */
export function conferenceBlockOf(failure: RevenueApiFailure): ConferenceBlockKind | null {
  if (failure.error !== 'plan-version-indeterminate') return null
  return failure.conference === 'conference-required' || failure.conference === 'conference-conflict' ? failure.conference : 'conference-indeterminate'
}

export type BlockAudience = 'administrator' | 'revenue-member' | 'none'

/** DEC-UI-CONF-006/B: a mensagem acompanha a competência de quem tentou registrar a receita. */
export function blockAudience(context: AuthorizationContext): BlockAudience {
  const access = conferenceUiAccess(context)
  if (access.consult && access.visibility === 'all') return 'administrator'
  const edit = evaluate(context, { kind: 'operate', permission: 'financial.edit' })
  return edit.allowed || access.consult ? 'revenue-member' : 'none'
}
