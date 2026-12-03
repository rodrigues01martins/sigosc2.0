import ds from '../../../components/ds/ds.module.css'
import type { ConferenceView } from '../../../services/revenuePlanConferences/types.ts'
import partnershipStyles from '../partnerships/Partnerships.module.css'
import { ConferenceBadges } from './ConferenceBadges.tsx'
import styles from './Conferences.module.css'
import { REVALIDATION_HELP, dateTimeText, intervalText, shortId, versionText } from './conferenceLabels.ts'

interface Props {
  conference: ConferenceView
  /** Conferências que o servidor autorizou listar (para intervalos das relações); pode faltar. */
  related: readonly ConferenceView[] | null
  currentUid: string | null
  canManage: boolean
  suspended: boolean
  onOpen(id: string): void
  onEdit(): void
  onSupersede(): void
}

/** Recorte efetivamente sobreposto entre dois intervalos (dados do servidor; nenhuma relação é inferida). */
function overlap(a: ConferenceView, b: ConferenceView | undefined): { start: string; end: string; whole: boolean } | null {
  if (!b || !a.periodStart || !a.periodEnd || !b.periodStart || !b.periodEnd) return null
  const start = a.periodStart > b.periodStart ? a.periodStart : b.periodStart
  const end = a.periodEnd < b.periodEnd ? a.periodEnd : b.periodEnd
  return start <= end ? { start, end, whole: start === a.periodStart && end === a.periodEnd } : null
}

const actorText = (uid: string | null, current: string | null) => (uid === null ? null : uid === current ? 'Você' : 'Outro usuário da OSC')

/** Detalhes (DEC-UI-CONF-003/B e 005/A): identificação e aplicabilidade, fundamentação e histórico. */
export function ConferenceDetail({ conference: c, related, currentUid, canManage, suspended, onOpen, onEdit, onSupersede }: Props) {
  const find = (id: string) => related?.find((x) => x.id === id)
  const applicability = c.revalidation ?? 'not-evaluated'
  const relation = (id: string, role: 'supersedes' | 'supersededBy') => {
    const other = find(id)
    // Recorte do intervalo DESTA conferência alcançado pela substituição.
    const cut = role === 'supersededBy' ? overlap(c, other) : other ? overlap(other, c) : null
    return (
      <li key={id}>
        <button type="button" className={ds.linkButton} onClick={() => onOpen(id)}>
          Conferência <span className={styles.mono}>{shortId(id)}</span>
        </button>
        {other ? (
          <span>
            {' '}
            · {versionText(other.workPlanId)} · {intervalText(other.periodStart, other.periodEnd)} · <ConferenceBadges conference={other} />
          </span>
        ) : null}
        {cut ? (
          <p className={ds.muted}>
            {role === 'supersededBy'
              ? cut.whole
                ? `Substitui esta conferência em todo o intervalo (${intervalText(cut.start, cut.end)}).`
                : `Substituição parcial: somente ${intervalText(cut.start, cut.end)}. Fora desse recorte, esta conferência permanece preservada e pode continuar valendo, conforme a revalidação.`
              : cut.whole
                ? `Esta conferência a substitui em todo o intervalo dela (${intervalText(cut.start, cut.end)}).`
                : `Substituição parcial: somente ${intervalText(cut.start, cut.end)} do intervalo dela.`}
          </p>
        ) : null}
      </li>
    )
  }
  const history: [string, string | null][] = [
    ['Criada por', actorText(c.createdBy, currentUid)],
    ['Criada em', dateTimeText(c.createdAt)],
    ['Última alteração por', actorText(c.updatedBy, currentUid)],
    ['Última alteração em', dateTimeText(c.updatedAt)],
    ['Concluída por', actorText(c.finalizedBy, currentUid)],
    ['Concluída em', dateTimeText(c.finalizedAt)],
  ]
  return (
    <div className={styles.sections}>
      <section className={ds.card} aria-labelledby="conf-identificacao">
        <div className={styles.header}>
          <div className={ds.stack}>
            <h2 id="conf-identificacao" className={ds.sectionTitle}>
              Identificação e aplicabilidade
            </h2>
            <ConferenceBadges conference={c} />
          </div>
          {canManage ? (
            <div className={styles.actions}>
              {c.status === 'draft' ? (
                <button type="button" className={ds.primary} onClick={onEdit}>
                  Continuar edição
                </button>
              ) : (
                <button type="button" className={ds.primary} onClick={onSupersede}>
                  Criar conferência substitutiva
                </button>
              )}
            </div>
          ) : null}
        </div>
        <dl className={partnershipStyles.dl}>
          <div>
            <dt>Identificador</dt>
            <dd className={styles.mono}>{c.id}</dd>
          </div>
          <div>
            <dt>Versão do Plano de Trabalho</dt>
            <dd>{versionText(c.workPlanId)}</dd>
          </div>
          <div>
            <dt>Intervalo</dt>
            <dd>{intervalText(c.periodStart, c.periodEnd)}</dd>
          </div>
        </dl>
        <p className={applicability === 'applicable' ? ds.info : applicability === 'indeterminate' ? ds.warning : ds.notice} role="note">
          {REVALIDATION_HELP[applicability]}
        </p>
        {c.status === 'finalized' ? (
          <p className={ds.readOnly}>
            Conferência concluída: registro imutável. Revisões são feitas por meio de nova conferência substitutiva, preservando esta.
            A conclusão não é aprovação jurídica nem alteração formal do Plano.
          </p>
        ) : null}
        {suspended && !canManage ? <p className={ds.readOnly}>Assinatura suspensa: consulta disponível; gestão de conferências indisponível.</p> : null}
      </section>

      <section className={ds.card} aria-labelledby="conf-fundamentacao">
        <h2 id="conf-fundamentacao" className={ds.sectionTitle}>
          Fundamentação
        </h2>
        <dl className={partnershipStyles.dl}>
          <div>
            <dt>Situação documental examinada</dt>
            <dd>{c.documentaryStatus ?? 'Não informada'}</dd>
          </div>
          <div>
            <dt>Fundamentação administrativa</dt>
            <dd>{c.justification ?? 'Não informada'}</dd>
          </div>
          <div>
            <dt>Referência documental</dt>
            {/* Referência TEXTUAL declarada: nunca apresentada como link de documento. */}
            <dd>{c.documentReference ?? 'Não informada'}</dd>
          </div>
        </dl>
      </section>

      <section className={ds.card} aria-labelledby="conf-historico">
        <h2 id="conf-historico" className={ds.sectionTitle}>
          Histórico
        </h2>
        <dl className={partnershipStyles.dl}>
          {history
            .filter(([, v]) => v !== null)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <h3 className={ds.cardTitle}>Conferências que esta substitui</h3>
        {c.supersedes.length ? <ul className={styles.related}>{c.supersedes.map((id) => relation(id, 'supersedes'))}</ul> : <p className={ds.muted}>Nenhuma.</p>}
        <h3 className={ds.cardTitle}>Conferências que substituíram esta</h3>
        {c.supersededBy.length ? <ul className={styles.related}>{c.supersededBy.map((id) => relation(id, 'supersededBy'))}</ul> : <p className={ds.muted}>Nenhuma.</p>}
      </section>
    </div>
  )
}
