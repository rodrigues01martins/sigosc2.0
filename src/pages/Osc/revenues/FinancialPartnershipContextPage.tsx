import { useEffect, useRef } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { LockIcon } from '../../../components/ds/icons.tsx'
import { ContextBar } from '../../../components/osc/ContextBar.tsx'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { administrativeStatusLabel, allowsNewOperationalRecords } from '../../../domain/partnerships.ts'
import type { FinancialContextPartnership } from '../../../services/financialPartnershipContext/types.ts'
import styles from './Conferences.module.css'
import { financialDenialText, financialFailureText, useFinancialRelation } from './financialPartnershipContextShared.ts'

interface Props {
  context: AuthorizationContext
  oscName: string
  /** Identificador bruto da URL: só é exibido algo depois de confirmado na relação autorizada. */
  partnershipId: string
  /** `receitas-reservada`: funcionalidade futura indicada pela URL (nunca consultada nem simulada). */
  reserved?: 'nova' | 'detalhe'
  onResolved?(partnership: FinancialContextPartnership): void
  onBack(): void
}

/**
 * DEV-REC-E2 — página contextual TRANSITÓRIA da parceria (Execução Financeira › Receitas).
 * Acesso direto por URL: competência financeira → consulta da relação autorizada (Entrega 1) → confirmação
 * de que a parceria pertence a ela → só então a identificação. Não apresenta receitas, saldos, valores,
 * dados bancários nem dados do Plano, e não concede competências: consulta (E3) e cadastro (E4) ainda não existem.
 */
export function FinancialPartnershipContextPage({ context, oscName, partnershipId, reserved, onResolved, onBack }: Props) {
  const { decision, result, retry } = useFinancialRelation(context, `contexto:${partnershipId}`)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const found = result?.ok ? (result.items.find((p) => p.id === partnershipId) ?? null) : null

  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  useEffect(() => {
    if (found) onResolved?.(found)
  }, [found, onResolved])

  const back = (
    <span>
      <button type="button" className={ds.secondary} onClick={onBack}>
        Voltar à seleção de parcerias
      </button>
    </span>
  )
  let body
  if (!decision.allowed) {
    body = (
      <section className={ds.empty}>
        <span className={ds.emptyIcon}>
          <LockIcon size={28} />
        </span>
        <p>{financialDenialText(decision.reason)}</p>
      </section>
    )
  } else if (result === null) {
    body = (
      <p className={ds.muted} role="status">
        Verificando a parceria no contexto financeiro…
      </p>
    )
  } else if (!result.ok) {
    body = (
      <div className={ds.error} role="alert">
        <p>{financialFailureText(result)}</p>
        <button type="button" className={ds.secondary} onClick={retry}>
          Tentar novamente
        </button>
      </div>
    )
  } else if (!found) {
    // Inexistente, de outra OSC, Acordo de Cooperação ou omitida por inconsistência: resposta neutra.
    body = (
      <div className={ds.stack}>
        <p className={ds.error} role="alert">
          Parceria não disponível no contexto financeiro desta OSC.
        </p>
        {back}
      </div>
    )
  } else {
    body = (
      <div className={ds.stack}>
        <section className={ds.card} aria-labelledby="fin-contexto">
          <h3 id="fin-contexto" className={ds.cardTitle}>
            {found.label}
          </h3>
          <dl className={ds.stack}>
            <div>
              <dt className={ds.muted}>Situação administrativa</dt>
              <dd>
                {administrativeStatusLabel(found.administrativeStatus)}
                {allowsNewOperationalRecords(found.administrativeStatus) ? '' : ' · consulta histórica'}
              </dd>
            </div>
          </dl>
        </section>
        <section className={ds.card} aria-labelledby="fin-disponibilidade">
          <h3 id="fin-disponibilidade" className={ds.cardTitle}>
            Disponibilidade
          </h3>
          {reserved ? (
            <p className={ds.warning} role="note">
              {reserved === 'nova' ? 'O cadastro de receitas' : 'O detalhamento de receitas'} ainda não está disponível nesta versão. Nenhuma informação
              foi consultada.
            </p>
          ) : null}
          <ul>
            {decision.viaConsult ? <li>Consulta de receitas desta parceria: será disponibilizada em etapa futura.</li> : null}
            {decision.viaOperate ? <li>Cadastro de receitas desta parceria: será disponibilizado em etapa futura.</li> : null}
          </ul>
          <p className={ds.muted}>A seleção da parceria define apenas o contexto financeiro: não concede outras competências.</p>
        </section>
        {back}
      </div>
    )
  }

  const partnership = found ? `Parceria: ${found.label} · ${administrativeStatusLabel(found.administrativeStatus)}` : 'Parceria: não selecionada'
  return (
    <div className={ds.stack}>
      <ContextBar oscName={oscName} partnership={partnership} />
      <nav className={styles.breadcrumb} aria-label="Localização">
        <ol>
          <li>Execução Financeira</li>
          <li>
            <button type="button" onClick={onBack}>
              Receitas
            </button>
          </li>
          <li aria-current="page">Contexto da parceria</li>
        </ol>
      </nav>
      <h2 ref={headingRef} tabIndex={-1} className={`${ds.sectionTitle} ${styles.screenTitle}`}>
        Contexto financeiro da parceria
      </h2>
      {body}
    </div>
  )
}
