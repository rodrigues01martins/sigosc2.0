import ds from '../../../components/ds/ds.module.css'
import type { ConferenceView } from '../../../services/revenuePlanConferences/types.ts'
import { ConferenceBadges } from './ConferenceBadges.tsx'
import styles from './Conferences.module.css'
import { intervalText, shortId, versionText } from './conferenceLabels.ts'

interface Props {
  items: readonly ConferenceView[]
  visibility: 'all' | 'finalized'
  canManage: boolean
  onOpen(id: string): void
  onNew(): void
}

/** Listagem (DEC-UI-CONF-001/A, 003/B): só o que o servidor autorizou; substituição não é uma situação. */
export function ConferenceList({ items, visibility, canManage, onOpen, onNew }: Props) {
  const sorted = [...items].sort((a, b) => (a.periodStart ?? '9999') < (b.periodStart ?? '9999') ? -1 : (a.periodStart ?? '9999') > (b.periodStart ?? '9999') ? 1 : a.id < b.id ? -1 : 1)
  return (
    <section className={ds.card} aria-labelledby="conf-lista">
      <div className={styles.header}>
        <div className={ds.stack}>
          <h2 id="conf-lista" className={ds.sectionTitle}>
            Conferências da parceria
          </h2>
          <p className={ds.muted}>
            {visibility === 'all'
              ? 'Rascunhos e conferências concluídas. A situação administrativa e a aplicabilidade são independentes: uma conferência concluída só fundamenta receitas enquanto for aplicável.'
              : 'Somente conferências concluídas. A aplicabilidade indica se cada uma ainda pode fundamentar receitas.'}
          </p>
        </div>
        {canManage ? (
          <button type="button" className={ds.primary} onClick={onNew}>
            Nova conferência
          </button>
        ) : null}
      </div>
      {sorted.length === 0 ? (
        <div className={ds.empty} role="status">
          <p>Nenhuma conferência {visibility === 'all' ? '' : 'concluída '}registrada para esta parceria.</p>
        </div>
      ) : (
        <div className={`${ds.tableScroll} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Tabela de conferências (role horizontalmente se necessário)">
          <table className={ds.table}>
            <caption className={ds.srOnly}>Conferências administrativas da parceria</caption>
            <thead>
              <tr>
                <th scope="col">Conferência</th>
                <th scope="col">Versão do Plano</th>
                <th scope="col">Intervalo</th>
                <th scope="col">Situação e aplicabilidade</th>
                <th scope="col">Substituição</th>
                <th scope="col">
                  <span className={ds.srOnly}>Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => (
                <tr key={c.id}>
                  <td>
                    <span className={styles.mono} title={c.id}>
                      {shortId(c.id)}
                    </span>
                  </td>
                  <td>{versionText(c.workPlanId)}</td>
                  <td>{intervalText(c.periodStart, c.periodEnd)}</td>
                  <td>
                    <ConferenceBadges conference={c} />
                  </td>
                  <td>
                    {[
                      c.supersedes.length ? `Substitui ${c.supersedes.length}` : null,
                      c.supersededBy.length ? `Substituída (total ou parcialmente) por ${c.supersededBy.length}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                  <td>
                    <button type="button" className={ds.linkButton} onClick={() => onOpen(c.id)} aria-label={`Ver detalhes da conferência ${shortId(c.id)}`}>
                      Detalhes
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
