import { useEffect, useState } from 'react'
import ds from '../../../components/ds/ds.module.css'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { decideRevenueConsultation } from '../../../domain/revenuePrerequisites.ts'
import { useRevenuesApi } from '../../../hooks/revenuesContext.ts'
import type { RevenueGetResult } from '../../../services/revenues/types.ts'
import partnershipStyles from '../partnerships/Partnerships.module.css'
import styles from './Conferences.module.css'
import { BASIS_LABEL, CATEGORY_LABEL, formatCents, formatCivilDate, planVersionText, revenueDenialText, revenueReadFailureText } from './revenueLabels.ts'

interface Props {
  context: AuthorizationContext
  /** Parceria JÁ confirmada na relação financeira autorizada (Entrega 2). */
  partnershipId: string
  revenueId: string
  onBack(): void
}

/**
 * DEV-REC-E3 (DEC-REC-UI-004/B) — detalhe da receita em duas seções: informações financeiras e vinculação ao Plano.
 * Busca SEMPRE no servidor (acesso direto por URL), sem depender da listagem. Receita histórica (schema 1) tem
 * `planReference: null`: a ausência é informada, e nenhuma versão do Plano é inferida ou reconstruída.
 */
export function RevenueDetail({ context, partnershipId, revenueId, onBack }: Props) {
  const api = useRevenuesApi()
  const decision = decideRevenueConsultation(context)
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ key: string; result: RevenueGetResult } | null>(null)
  const key = `${context.uid ?? ''}#${context.oscId}#${partnershipId}#${revenueId}#${attempt}`
  const result = decision.allowed && loaded?.key === key ? loaded.result : null

  useEffect(() => {
    if (!decision.allowed) return
    let alive = true
    void api.get(context.oscId, partnershipId, revenueId).then((r) => {
      if (alive) setLoaded({ key, result: r })
    })
    return () => {
      alive = false
    }
  }, [decision.allowed, api, context.oscId, partnershipId, revenueId, key])

  const back = (
    <span>
      <button type="button" className={ds.secondary} onClick={onBack}>
        Voltar às receitas da parceria
      </button>
    </span>
  )
  if (!decision.allowed) {
    return (
      <div className={ds.stack}>
        <p className={ds.readOnly} role="note">
          {revenueDenialText(decision.reason)}
        </p>
        {back}
      </div>
    )
  }
  if (result === null) {
    return (
      <p className={ds.muted} role="status">
        Carregando receita…
      </p>
    )
  }
  if (!result.ok) {
    return (
      <div className={ds.stack}>
        <div className={ds.error} role="alert">
          <p>{revenueReadFailureText(result, 'detail')}</p>
          {result.error !== 'not-found' && result.error !== 'forbidden' ? (
            <button type="button" className={ds.secondary} onClick={() => setAttempt((n) => n + 1)}>
              Tentar novamente
            </button>
          ) : null}
        </div>
        {back}
      </div>
    )
  }
  const r = result.revenue
  const plan = r.planReference
  return (
    <div className={ds.stack}>
      <section className={ds.card} aria-labelledby="rec-financeiras">
        <h3 id="rec-financeiras" className={ds.cardTitle}>
          Informações financeiras
        </h3>
        <dl className={partnershipStyles.dl}>
          <div>
            <dt>Identificador</dt>
            <dd className={styles.mono}>{r.id}</dd>
          </div>
          <div>
            <dt>Categoria</dt>
            <dd>{CATEGORY_LABEL[r.categoryId]}</dd>
          </div>
          <div>
            <dt>Descrição</dt>
            <dd>{r.description ?? 'Não informada'}</dd>
          </div>
          <div>
            <dt>Data de recebimento</dt>
            <dd>{formatCivilDate(r.receivedOn)}</dd>
          </div>
          <div>
            <dt>Valor bruto</dt>
            <dd>{formatCents(r.amountCents)}</dd>
          </div>
          <div>
            <dt>Valor líquido</dt>
            <dd>{formatCents(r.netAmountCents)}</dd>
          </div>
          <div>
            <dt>Rendimentos alocados</dt>
            <dd>{formatCents(r.allocatedReturnsCents)}</dd>
          </div>
          <div>
            <dt>Justificativa de excepcionalidade</dt>
            <dd>{r.exceptionJustification ?? 'Não registrada'}</dd>
          </div>
        </dl>
      </section>
      <section className={ds.card} aria-labelledby="rec-plano">
        <h3 id="rec-plano" className={ds.cardTitle}>
          Vinculação ao Plano de Trabalho
        </h3>
        {plan === null ? (
          <p className={ds.notice} role="note">
            Registro histórico sem referência ao Plano de Trabalho: a versão aplicável não foi registrada no cadastro desta receita e não é
            determinada retroativamente.
          </p>
        ) : (
          <dl className={partnershipStyles.dl}>
            <div>
              <dt>Versão do Plano de Trabalho</dt>
              <dd>
                {planVersionText(plan.workPlanId)} <span className={styles.mono}>({plan.workPlanId})</span>
              </dd>
            </div>
            <div>
              <dt>Base de determinação</dt>
              <dd>{BASIS_LABEL[plan.basis]}</dd>
            </div>
            <div>
              <dt>Conferências administrativas utilizadas</dt>
              <dd>
                {plan.conferenceIds.length === 0 ? (
                  'Nenhuma (versão determinada sem conferência)'
                ) : (
                  <ul>
                    {plan.conferenceIds.map((c) => (
                      <li key={c} className={styles.mono}>
                        {c}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          </dl>
        )}
      </section>
      {back}
    </div>
  )
}
