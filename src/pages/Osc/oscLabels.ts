import type { Authority } from '../../domain/authorization.ts'
import type { CommercialStatus } from '../../services/organizations/types.ts'

/** Vocabulário do protótipo homologado (PAG-OSC01/03) para a competência do usuário. */
export const AUTHORITY_LABEL: Record<Authority, string> = {
  administrator: 'Administrador único',
  delegate: 'Delegado',
  member: 'Operacional',
}

/** status.commercial.* — rótulos do DS-05 (Regular, Suspensa, Não ativada). */
export const COMMERCIAL_BADGE_LABEL: Record<CommercialStatus, string> = {
  active: 'Regular',
  suspended: 'Suspensa',
  pending: 'Não ativada',
  cancelled: 'Cancelada',
}

export const PAGE_META = {
  identificacao: { title: 'Identificação da OSC', description: 'Dados da organização selecionada.' },
  parcerias: { title: 'Parcerias', description: 'Localização, seleção e cadastro autorizado.' },
  parceria: { title: 'Identificação da Parceria', description: 'Consulta das informações de identificação, situação e vigência da parceria.' },
  plano: { title: 'Plano de Trabalho', description: 'Consulta e cadastro estruturado do Plano de Trabalho aprovado.' },
  indicadores: { title: 'Monitoramento e Avaliação', description: 'Indicadores previstos no Plano de Trabalho vigente.' },
  conferencias: {
    title: 'Conferências Administrativas',
    description: 'Execução Financeira › Receitas: versão do Plano aplicável quando a determinação automática não é possível.',
  },
  'conferencias-selecao': {
    title: 'Conferências Administrativas',
    description: 'Execução Financeira › Receitas: selecione a parceria para consultar ou registrar conferências.',
  },
  usuarios: { title: 'Usuários e Permissões', description: 'Administração de vínculos e permissões no nível da OSC' },
  // DEV-REC-E2 — navegação financeira (DEC-REC-NAV-001/B e 002/B).
  'receitas-selecao': { title: 'Receitas', description: 'Execução Financeira › Receitas: selecione a parceria para o contexto financeiro.' },
  'receitas-contexto': { title: 'Receitas', description: 'Execução Financeira › Receitas: contexto financeiro da parceria selecionada.' },
  'receitas-detalhe': { title: 'Receitas', description: 'Execução Financeira › Receitas: consulta da receita.' },
  'receitas-reservada': { title: 'Receitas', description: 'Execução Financeira › Receitas: funcionalidade ainda não disponível.' },
  invalida: { title: 'Endereço não localizado', description: 'O endereço informado não corresponde a uma página da Gestão da OSC.' },
} as const
