/**
 * DEV-REC-E2 — carregamento e vocabulário compartilhados pelo seletor financeiro e pela página contextual.
 * Fonte ÚNICA: cliente do Serviço Contextual Financeiro (Entrega 1). Nenhum acesso ao Firestore, à API geral
 * de parcerias ou ao serviço contextual das Conferências.
 */
import { useEffect, useState } from 'react'
import { DENIAL_MESSAGE, type AuthorizationContext, type DenialReason } from '../../../domain/authorization.ts'
import { decideFinancialPartnershipContextAccess, type FinancialContextDecision } from '../../../domain/financialPartnershipContext.ts'
import { useFinancialPartnershipContextApi } from '../../../hooks/financialPartnershipContextContext.ts'
import type { FinancialContextFailure, FinancialContextResult } from '../../../services/financialPartnershipContext/types.ts'

export type FinancialRelation = Exclude<FinancialContextResult, FinancialContextFailure>

/**
 * Consulta a relação contextual SOMENTE quando a competência financeira é reconhecida localmente.
 * Cada resultado fica vinculado à requisição que o originou (`uid + OSC + escopo + tentativa`): respostas
 * tardias de outro usuário, OSC, parceria ou tentativa nunca são exibidas (desmontar não cancela o HTTP).
 */
export function useFinancialRelation(context: AuthorizationContext, scope: string) {
  const api = useFinancialPartnershipContextApi()
  const decision: FinancialContextDecision = decideFinancialPartnershipContextAccess(context)
  const [loaded, setLoaded] = useState<{ key: string; result: FinancialContextResult } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = `${context.uid ?? ''}#${context.oscId}#${scope}#${attempt}`
  const result = decision.allowed && loaded?.key === key ? loaded.result : null

  useEffect(() => {
    if (!decision.allowed) return
    let alive = true
    void api.partnerships(context.oscId).then((r) => {
      if (alive) setLoaded({ key, result: r })
    })
    return () => {
      alive = false
    }
  }, [decision.allowed, api, context.oscId, key])

  return { decision, result, retry: () => setAttempt((n) => n + 1) }
}

const FINANCIAL_DENIAL: Partial<Record<DenialReason, string>> = {
  'permission-not-granted': 'O contexto financeiro exige a permissão de consulta (financial.view) ou de cadastro (financial.edit) de receitas nesta OSC.',
  'commercial-suspension': 'OSC com suspensão comercial: o contexto financeiro permanece disponível somente para consulta pelo administrador que tenha a permissão financial.view.',
}

export function financialDenialText(reason: string | undefined): string {
  if (!reason) return 'Acesso negado.'
  return FINANCIAL_DENIAL[reason as DenialReason] ?? DENIAL_MESSAGE[reason as DenialReason] ?? 'Acesso negado.'
}

/** Cada falha tem mensagem própria: nenhuma é convertida em lista vazia. */
export function financialFailureText(f: FinancialContextFailure): string {
  switch (f.error) {
    case 'session-expired':
      return 'Sua sessão expirou. Entre novamente para continuar.'
    case 'network':
      return 'Sem resposta do servidor: não foi possível consultar as parcerias. Verifique a conexão e tente novamente.'
    case 'invalid-response':
      return 'O servidor devolveu dados fora do formato esperado ao consultar as parcerias. Nada foi exibido como válido.'
    case 'forbidden':
      return financialDenialText(f.reason)
    case 'not-configured':
      return 'Serviço contextual financeiro não configurado neste ambiente. Nenhum resultado foi presumido.'
    default:
      return 'Serviço indisponível: não foi possível consultar as parcerias agora. Tente novamente mais tarde; nenhum resultado foi presumido.'
  }
}

export const omittedText = (n: number) =>
  `${n === 1 ? '1 parceria com cadastro inconsistente não pôde ser oferecida.' : `${n} parcerias com cadastro inconsistente não puderam ser oferecidas.`} Nada foi corrigido automaticamente.`
