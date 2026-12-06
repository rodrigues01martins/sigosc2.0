/** DEV-REC-E3 — vocabulário e formatação de APRESENTAÇÃO das receitas (centavos inteiros = fonte de verdade). */
import { DENIAL_MESSAGE, type DenialReason } from '../../../domain/authorization.ts'
import type { RevenueCategory, RevenuePlanBasis } from '../../../domain/revenues.ts'
import { isVersionId, versionLabel } from '../../../domain/workPlanVersions.ts'
import type { RevenueReadFailure } from '../../../services/revenues/types.ts'

export const CATEGORY_LABEL: Record<RevenueCategory, string> = {
  'public-transfer': 'Repasse público',
  counterpart: 'Contrapartida',
  'investment-income': 'Rendimentos de aplicação financeira',
  other: 'Outras receitas',
}

export const BASIS_LABEL: Record<RevenuePlanBasis, string> = {
  'effective-date': 'Data de efeitos da versão do Plano',
  'before-first-alteration': 'Anterior à primeira alteração do Plano (versão original)',
  conference: 'Conferência administrativa',
}

/** Formatação exata em reais a partir de centavos inteiros (sem aritmética de ponto flutuante). */
export function formatCents(cents: number): string {
  const negative = cents < 0
  const abs = BigInt(Math.abs(cents))
  const reais = new Intl.NumberFormat('pt-BR').format(abs / 100n)
  const centavos = (abs % 100n).toString().padStart(2, '0')
  return `${negative ? '-' : ''}R$ ${reais},${centavos}`
}

/** Data civil AAAA-MM-DD → DD/MM/AAAA (sem conversão para instante UTC). */
export const formatCivilDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export function planVersionText(workPlanId: string): string {
  if (!isVersionId(workPlanId)) return workPlanId
  return workPlanId === 'original' ? versionLabel(1) : versionLabel(Number(workPlanId.slice(1)))
}

const REVENUE_DENIAL: Partial<Record<DenialReason, string>> = {
  'permission-not-granted': 'A consulta de receitas exige a permissão financial.view nesta OSC.',
}

export function revenueReadFailureText(f: RevenueReadFailure, what: 'list' | 'detail'): string {
  const subject = what === 'list' ? 'as receitas' : 'a receita'
  switch (f.error) {
    case 'session-expired':
      return 'Sua sessão expirou. Entre novamente para continuar.'
    case 'network':
      return `Sem resposta do servidor: não foi possível consultar ${subject}. Verifique a conexão e tente novamente.`
    case 'invalid-response':
      return `O servidor devolveu dados fora do formato esperado ao consultar ${subject}. Nada foi exibido como válido.`
    case 'forbidden':
      return f.reason ? (REVENUE_DENIAL[f.reason as DenialReason] ?? DENIAL_MESSAGE[f.reason as DenialReason] ?? 'Acesso negado.') : 'Acesso negado.'
    case 'not-found':
      return 'Receita não localizada nesta parceria.'
    case 'invalid-state':
      return 'Há registro de receita com estrutura inconsistente nesta parceria. Nada foi corrigido automaticamente.'
    case 'invalid-cursor':
      return 'A página solicitada não pôde ser recuperada (referência de paginação inválida ou expirada). Reinicie a consulta na primeira página.'
    case 'cursor-not-configured':
    case 'not-configured':
      return 'Serviço de consulta de receitas não configurado neste ambiente. Nenhum resultado foi presumido.'
    case 'invalid-request':
      return 'Consulta recusada pelo servidor: parâmetros inválidos.'
    default:
      return `Serviço indisponível: não foi possível consultar ${subject} agora. Tente novamente mais tarde; nenhum resultado foi presumido.`
  }
}

export const revenueDenialText = (reason: string) => REVENUE_DENIAL[reason as DenialReason] ?? DENIAL_MESSAGE[reason as DenialReason] ?? 'Acesso negado.'
