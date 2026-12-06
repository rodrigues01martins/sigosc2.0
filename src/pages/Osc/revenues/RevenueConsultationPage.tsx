import { useEffect, useReducer, useState } from 'react'
import ds from '../../../components/ds/ds.module.css'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { decideRevenueConsultation } from '../../../domain/revenuePrerequisites.ts'
import { useRevenuesApi } from '../../../hooks/revenuesContext.ts'
import type { RevenueListResult } from '../../../services/revenues/types.ts'
import { RevenueFilters } from './RevenueFilters.tsx'
import { RevenueList } from './RevenueList.tsx'
import { currentCursor, initialPagination, pageIndex, paginationReducer, requestKey, REVENUE_PAGE_SIZE } from './revenuePagination.ts'
import { revenueDenialText, revenueReadFailureText } from './revenueLabels.ts'

interface Props {
  context: AuthorizationContext
  /** Parceria JÁ confirmada na relação financeira autorizada (Entrega 2). */
  partnershipId: string
  onOpenDetail(revenueId: string): void
}

/**
 * DEV-REC-E3 — consulta paginada de receitas da parceria (somente `financial.view`; `financial.edit` não concede).
 * Cada resultado fica vinculado à requisição que o originou (usuário, OSC, parceria, filtros, página e geração):
 * respostas tardias são descartadas. Nenhum POST nem escrita é disparado por esta página.
 */
export function RevenueConsultationPage({ context, partnershipId, onOpenDetail }: Props) {
  const api = useRevenuesApi()
  const decision = decideRevenueConsultation(context)
  const [state, dispatch] = useReducer(paginationReducer, undefined, initialPagination)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; result: RevenueListResult } | null>(null)
  const identity = `${context.uid ?? ''}#${context.oscId}#${partnershipId}`
  const key = `${requestKey(identity, state)}#${attempt}`
  const result = decision.allowed && loaded?.key === key ? loaded.result : null
  const { applied } = state
  const cursor = currentCursor(state)

  useEffect(() => {
    if (!decision.allowed) return
    let alive = true
    void api
      .list(context.oscId, partnershipId, {
        pageSize: REVENUE_PAGE_SIZE,
        ...(applied.categoryId ? { categoryId: applied.categoryId } : {}),
        ...(applied.receivedFrom ? { receivedFrom: applied.receivedFrom } : {}),
        ...(applied.receivedTo ? { receivedTo: applied.receivedTo } : {}),
        ...(cursor ? { cursor } : {}),
      })
      .then((r) => {
        if (alive) setLoaded({ key, result: r })
      })
    return () => {
      alive = false
    }
  }, [decision.allowed, api, context.oscId, partnershipId, applied, cursor, key])

  if (!decision.allowed) {
    return (
      <p className={ds.readOnly} role="note">
        {revenueDenialText(decision.reason)}
      </p>
    )
  }

  const filtered = applied.categoryId !== null || applied.receivedFrom !== null || applied.receivedTo !== null
  const page = pageIndex(state) + 1
  let body
  if (result === null) {
    body = (
      <p className={ds.muted} role="status">
        Carregando receitas…
      </p>
    )
  } else if (!result.ok) {
    body = (
      <div className={ds.error} role="alert">
        <p>{revenueReadFailureText(result, 'list')}</p>
        {result.error === 'invalid-cursor' ? (
          <button type="button" className={ds.secondary} onClick={() => dispatch({ type: 'restart' })}>
            Reiniciar na primeira página
          </button>
        ) : (
          <button type="button" className={ds.secondary} onClick={() => setAttempt((n) => n + 1)}>
            Tentar novamente
          </button>
        )}
      </div>
    )
  } else {
    body = (
      <>
        <RevenueList items={result.items} filtered={filtered} onOpen={onOpenDetail} />
        {page > 1 || result.nextCursor ? (
          <nav aria-label="Paginação das receitas">
            <span>
              <button type="button" className={ds.secondary} disabled={page === 1} onClick={() => dispatch({ type: 'previous' })}>
                Página anterior
              </button>{' '}
              <span aria-live="polite">Página {page}</span>{' '}
              <button type="button" className={ds.secondary} disabled={!result.nextCursor} onClick={() => result.nextCursor && dispatch({ type: 'next', cursor: result.nextCursor })}>
                Próxima página
              </button>
            </span>
          </nav>
        ) : null}
      </>
    )
  }

  return (
    <section className={ds.card} aria-labelledby="rec-consulta">
      <div className={ds.stack}>
        <h3 id="rec-consulta" className={ds.cardTitle}>
          Receitas da parceria
        </h3>
        <p className={ds.muted}>Ordenadas pela data de recebimento, das mais recentes para as mais antigas. {REVENUE_PAGE_SIZE} registros por página.</p>
      </div>
      <RevenueFilters applied={applied} onApply={(filters) => dispatch({ type: 'apply', filters })} onClear={() => dispatch({ type: 'clear' })} />
      {body}
    </section>
  )
}
