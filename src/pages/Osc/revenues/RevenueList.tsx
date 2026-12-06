import ds from '../../../components/ds/ds.module.css'
import type { RevenueView } from '../../../services/revenues/types.ts'
import styles from './Conferences.module.css'
import { CATEGORY_LABEL, formatCents, formatCivilDate } from './revenueLabels.ts'

interface Props {
  items: readonly RevenueView[]
  filtered: boolean
  onOpen(id: string): void
}

/** DEV-REC-E3 — listagem somente leitura, na ORDEM do servidor (recebimento decrescente; identificador decrescente). */
export function RevenueList({ items, filtered, onOpen }: Props) {
  if (items.length === 0) {
    return (
      <div className={ds.empty} role="status">
        <p>{filtered ? 'Nenhuma receita encontrada para os filtros aplicados.' : 'Nenhuma receita registrada para esta parceria.'}</p>
      </div>
    )
  }
  return (
    <div className={`${ds.tableScroll} ${styles.tableWrap}`} tabIndex={0} role="region" aria-label="Tabela de receitas (role horizontalmente se necessário)">
      <table className={ds.table}>
        <caption className={ds.srOnly}>Receitas da parceria</caption>
        <thead>
          <tr>
            <th scope="col">Recebimento</th>
            <th scope="col">Categoria</th>
            <th scope="col">Descrição</th>
            <th scope="col">Valor bruto</th>
            <th scope="col">Valor líquido</th>
            <th scope="col">Rendimentos alocados</th>
            <th scope="col">
              <span className={ds.srOnly}>Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id}>
              <td>{formatCivilDate(r.receivedOn)}</td>
              <td>{CATEGORY_LABEL[r.categoryId]}</td>
              <td>{r.description ?? '—'}</td>
              <td>{formatCents(r.amountCents)}</td>
              <td>{formatCents(r.netAmountCents)}</td>
              <td>{r.allocatedReturnsCents > 0 ? formatCents(r.allocatedReturnsCents) : '—'}</td>
              <td>
                <button type="button" className={ds.linkButton} onClick={() => onOpen(r.id)} aria-label={`Consultar receita de ${formatCivilDate(r.receivedOn)} (${CATEGORY_LABEL[r.categoryId]}, ${formatCents(r.amountCents)})`}>
                  Consultar
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
