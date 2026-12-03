import ds from '../../../components/ds/ds.module.css'
import type { BlockAudience, ConferenceBlockKind } from './revenuePlanBlock.ts'

const SITUATION: Record<ConferenceBlockKind, string> = {
  'conference-required': 'A versão do Plano de Trabalho aplicável à data desta receita não pôde ser determinada automaticamente e não há conferência administrativa concluída que a indique.',
  'conference-conflict': 'Há conferências administrativas concluídas que indicam versões diferentes do Plano de Trabalho para a data desta receita.',
  'conference-indeterminate': 'A conferência administrativa aplicável à data desta receita não permite determinar a versão do Plano de Trabalho.',
}
const ADMIN_ACTION: Record<ConferenceBlockKind, string> = {
  'conference-required': 'Registre e conclua uma conferência administrativa que cubra esta data.',
  'conference-conflict': 'Examine as conferências envolvidas e conclua uma conferência substitutiva que resolva o conflito.',
  'conference-indeterminate': 'Revise as conferências que cobrem esta data; se necessário, conclua uma conferência substitutiva.',
}

interface Props {
  kind: ConferenceBlockKind
  audience: BlockAudience
  /** Somente para o administrador: abre Execução Financeira › Receitas › Conferências desta parceria. */
  onOpenConferences?: () => void
}

/**
 * Aviso de bloqueio da receita por versão indeterminada (DEC-UI-CONF-006/B). Nada é registrado e nenhum
 * valor é presumido. O administrador recebe o caminho para as Conferências; quem opera receitas sabe que a
 * regularização depende do administrador; quem não tem competência não recebe detalhes do bloqueio.
 */
export function RevenuePlanBlockNotice({ kind, audience, onOpenConferences }: Props) {
  if (audience === 'none') {
    return (
      <div className={ds.error} role="alert">
        <p>A receita não foi registrada. Procure o administrador da OSC.</p>
      </div>
    )
  }
  return (
    <div className={ds.warning} role="alert">
      <p>
        <strong>A receita não foi registrada.</strong> {SITUATION[kind]}
      </p>
      {audience === 'administrator' ? (
        <>
          <p>{ADMIN_ACTION[kind]}</p>
          {onOpenConferences ? (
            <button type="button" className={ds.secondary} onClick={onOpenConferences}>
              Abrir Conferências Administrativas
            </button>
          ) : null}
        </>
      ) : (
        <p>A regularização depende do administrador da OSC, responsável pelas conferências administrativas. Os dados informados não foram gravados.</p>
      )}
    </div>
  )
}
