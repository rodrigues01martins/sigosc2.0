/** DEV-R02-M01-P03 — vocabulário das Conferências Administrativas (situação ≠ aplicabilidade: DEC-UI-CONF-003/B). */
import { DENIAL_MESSAGE, type DenialReason } from '../../../domain/authorization.ts'
import { isVersionId, versionLabel, type StoredActivationStatus } from '../../../domain/workPlanVersions.ts'
import type { ConferenceFailure, ConferenceStatus, Revalidation } from '../../../services/revenuePlanConferences/types.ts'
import type { ContextFailure, ContextVersion } from '../../../services/revenuePlanContext/types.ts'

export const STATUS_LABEL: Record<ConferenceStatus, string> = {
  draft: 'Rascunho',
  finalized: 'Concluída',
}

/** Aplicabilidade sempre textual (nunca apenas cor). */
export const REVALIDATION_LABEL: Record<Revalidation | 'not-evaluated', string> = {
  applicable: 'Aplicável',
  'not-applicable': 'Não aplicável',
  indeterminate: 'Indeterminada',
  'not-evaluated': 'Não avaliada (rascunho)',
}

export const REVALIDATION_HELP: Record<Revalidation | 'not-evaluated', string> = {
  applicable: 'A cadeia de versões do Plano não mudou de forma relevante desde a conclusão: pode fundamentar receitas nas datas do intervalo em que estiver efetiva.',
  'not-applicable': 'A versão indicada não está mais finalizada na cadeia do Plano: esta conferência não fundamenta receitas.',
  indeterminate: 'A cadeia de versões mudou depois da conclusão e a continuidade não pôde ser comprovada: receitas que dependam dela ficam bloqueadas até nova conferência.',
  'not-evaluated': 'Rascunhos não produzem efeito e não são avaliados.',
}

export function versionText(workPlanId: string | null): string {
  if (!workPlanId) return 'Não informada'
  if (!isVersionId(workPlanId)) return workPlanId
  return workPlanId === 'original' ? versionLabel(1) : versionLabel(Number(workPlanId.slice(1)))
}

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
export function intervalText(start: string | null, end: string | null): string {
  if (!start && !end) return 'Não informado'
  return `${start ? brDate(start) : '—'} a ${end ? brDate(end) : '—'}`
}
export function dateTimeText(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}
/** Identificação curta e estável (o identificador completo fica no atributo `title`). */
export const shortId = (id: string) => `${id.slice(4, 12)}…${id.slice(-4)}`

export const FIELD_LABEL: Record<string, string> = {
  workPlanId: 'Versão do Plano de Trabalho',
  periodStart: 'Data inicial',
  periodEnd: 'Data final',
  documentaryStatus: 'Situação documental examinada',
  justification: 'Fundamentação administrativa',
  documentReference: 'Referência documental',
  supersedes: 'Conferências substituídas',
}

export function fieldErrorText(field: string, code: string): string {
  switch (code) {
    case 'required':
      return field === 'workPlanId' ? 'Informe a versão do Plano para concluir.' : 'Obrigatório para concluir.'
    case 'invalid-date':
      return 'Data inválida.'
    case 'invalid-interval':
      return 'A data final não pode ser anterior à inicial.'
    case 'unknown-field':
      return 'Campo não reconhecido.'
    default:
      return field === 'workPlanId' ? 'Identificador de versão inválido (use original, v2, v3…).' : 'Valor inválido (texto com até 2.000 caracteres, sem quebras de linha ou caracteres de controle).'
  }
}

const CONFERENCE_DENIAL: Record<string, string> = {
  'not-administrator': 'Somente o administrador da OSC cria, edita, conclui ou substitui conferências administrativas.',
  'permission-not-granted': 'A consulta de conferências exige a permissão individual “Consultar gestão financeira” ou a condição de administrador da OSC.',
  'partnership-not-found': 'Parceria não localizada nesta OSC.',
  'financial-not-applicable': 'Esta parceria não envolve transferência de recursos: não há receitas nem conferências.',
  'partnership-archived': 'Parceria arquivada: novas conferências e alterações não são permitidas.',
}
export function denialText(reason: string | undefined): string {
  if (!reason) return 'Acesso negado.'
  return CONFERENCE_DENIAL[reason] ?? DENIAL_MESSAGE[reason as DenialReason] ?? 'Acesso negado.'
}

/** Mensagem orientativa para cada falha (dados locais sempre preservados nas gravações). */
export function failureText(f: ConferenceFailure): string {
  switch (f.error) {
    case 'session-expired':
      return 'Sua sessão expirou. Entre novamente para continuar; nada foi gravado nesta tentativa.'
    case 'network':
      return 'Sem resposta do servidor. Verifique a conexão e tente novamente: a mesma operação será reenviada sem duplicar.'
    case 'unavailable':
    case 'internal':
    case 'not-configured':
      return 'Serviço indisponível no momento. Tente novamente mais tarde; nenhum resultado foi presumido.'
    case 'invalid-response':
      return 'O servidor devolveu dados fora do formato esperado. Nada foi exibido como válido.'
    case 'forbidden':
      return denialText(f.reason)
    case 'not-found':
      return 'Conferência não localizada.'
    case 'stale':
      return 'A conferência foi alterada em outra sessão depois que você a abriu. Seus dados locais foram mantidos; recarregue do servidor para continuar.'
    case 'idempotency-conflict':
      return 'Esta operação já foi registrada com outro conteúdo. Recarregue a conferência antes de tentar de novo.'
    case 'conference-finalized':
      return 'A conferência já está concluída e não pode ser alterada. Para revisar, crie uma conferência substitutiva.'
    case 'invalid-conference':
      return 'Revise os campos indicados. Nada foi gravado.'
    case 'version-not-finalized':
      return 'A versão indicada não existe ou não está finalizada no Plano de Trabalho desta parceria.'
    case 'supersede-invalid':
      return 'Só é possível substituir conferências concluídas desta parceria cujo intervalo se sobreponha ao informado.'
    case 'conference-conflict':
      return 'Há conferência concluída e aplicável que indica outra versão para parte deste intervalo. Substitua-a explicitamente ou ajuste o intervalo.'
    case 'invalid-plan-state':
      return 'A cadeia de versões do Plano está em estado inconsistente. Nenhuma conclusão é possível até a regularização.'
    case 'invalid-conference-state':
    case 'invalid-state':
      return 'Há registro de conferência em estado inválido nesta parceria. Nenhum dado foi usado; procure o suporte.'
    case 'conflict':
      return 'Outra operação concorrente foi concluída primeiro. Recarregue os dados e tente novamente.'
    case 'invalid-request':
      return 'Requisição recusada pelo servidor (formato inválido).'
    default:
      return 'Não foi possível concluir a operação.'
  }
}

/** DEV-R02-M01-P03-C01: falhas das consultas contextuais — nunca apresentadas como lista vazia. */
export function contextFailureText(f: ContextFailure, scope: 'partnerships' | 'versions'): string {
  const what = scope === 'partnerships' ? 'as parcerias' : 'as versões do Plano de Trabalho'
  switch (f.error) {
    case 'session-expired':
      return 'Sua sessão expirou. Entre novamente para continuar.'
    case 'network':
      return `Sem resposta do servidor: não foi possível consultar ${what}. Verifique a conexão e tente novamente.`
    case 'forbidden':
      return denialText(f.reason)
    case 'not-found':
      return 'Parceria não localizada.'
    case 'invalid-plan-state':
      return 'O cadastro das versões do Plano de Trabalho está inconsistente: nenhuma versão pode ser oferecida com segurança. Nada foi corrigido automaticamente.'
    case 'invalid-response':
      return `O servidor devolveu dados fora do formato esperado ao consultar ${what}. Nada foi exibido como válido.`
    default:
      return `Serviço indisponível: não foi possível consultar ${what} agora. Tente novamente mais tarde; nenhum resultado foi presumido.`
  }
}

/** Situação de ativação GRAVADA (cadastral). Não indica aplicabilidade a receitas. */
export const ACTIVATION_LABEL: Record<StoredActivationStatus | 'none', string> = {
  active: 'referência cadastral ativa',
  superseded: 'substituída',
  'pending-decision': 'pendente de decisão',
  'awaiting-finalization': 'aguardando finalização',
  none: 'situação de ativação não gravada',
}

/** "Versão 2 (v2) · efeitos desde 01/03/2026 · substituída" — tudo do servidor, nada presumido. */
export function contextVersionText(v: ContextVersion): string {
  const effects = v.sequence === 1 ? null : v.effectiveDate ? `efeitos desde ${brDate(v.effectiveDate)}` : 'data de efeitos não registrada'
  return [`${versionLabel(v.sequence)} (${v.id})`, effects, ACTIVATION_LABEL[v.activationStatus ?? 'none']].filter(Boolean).join(' · ')
}
