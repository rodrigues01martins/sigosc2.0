import { useEffect, useRef } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { LockIcon } from '../../../components/ds/icons.tsx'
import { ContextBar } from '../../../components/osc/ContextBar.tsx'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { administrativeStatusLabel, allowsNewOperationalRecords } from '../../../domain/partnerships.ts'
import type { FinancialContextPartnership } from '../../../services/financialPartnershipContext/types.ts'
import styles from './Conferences.module.css'
import { financialDenialText, financialFailureText, omittedText, useFinancialRelation } from './financialPartnershipContextShared.ts'

interface Props {
  context: AuthorizationContext
  oscName: string
  /** Parceria do contexto financeiro já escolhida nesta OSC (somente destaque; nunca reaproveita dados). */
  selectedId?: string | null
  onSelect(partnership: FinancialContextPartnership): void
}

/**
 * DEV-REC-E2 (DEC-REC-TEC-001/B) — seletor financeiro CONTEXTUAL de parceria. Visível para quem tem
 * `financial.view` ou `financial.edit` (decisão do domínio); não exige nem concede `partnerships.view`.
 * Exibe somente a identificação legível e a situação administrativa, na ordem devolvida pelo servidor.
 * Selecionar NÃO habilita consulta nem cadastro de receitas (Entregas 3 e 4).
 */
export function FinancialPartnershipPicker({ context, oscName, selectedId = null, onSelect }: Props) {
  const { decision, result, retry } = useFinancialRelation(context, 'selecao')
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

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
        Carregando parcerias…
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
  } else {
    body = (
      <section className={ds.card} aria-labelledby="fin-parcerias">
        <div className={ds.stack}>
          <h3 id="fin-parcerias" className={ds.cardTitle}>
            Parcerias com transferência de recursos
          </h3>
          <p className={ds.muted}>
            Selecione a parceria para definir o contexto financeiro. Acordos de Cooperação não envolvem recursos financeiros e não aparecem. Parcerias
            arquivadas permanecem disponíveis para consulta histórica.
          </p>
        </div>
        {result.omitted > 0 ? (
          <p className={ds.warning} role="note">
            {omittedText(result.omitted)}
          </p>
        ) : null}
        {result.items.length === 0 ? (
          <div className={ds.empty} role="status">
            <p>Nenhuma parceria com transferência de recursos registrada nesta OSC.</p>
          </div>
        ) : (
          <ul className={styles.picker} aria-label="Parcerias para o contexto financeiro">
            {result.items.map((p) => (
              <li key={p.id} className={styles.pickerItem} aria-current={p.id === selectedId ? 'true' : undefined}>
                <span>
                  <strong>{p.label}</strong>
                  <span className={ds.muted}>
                    {' '}
                    · {administrativeStatusLabel(p.administrativeStatus)}
                    {allowsNewOperationalRecords(p.administrativeStatus) ? '' : ' · consulta histórica'}
                  </span>
                </span>
                <button type="button" className={ds.secondary} onClick={() => onSelect(p)} aria-label={`Selecionar ${p.label}`}>
                  Selecionar
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  return (
    <div className={ds.stack}>
      <ContextBar oscName={oscName} />
      <nav className={styles.breadcrumb} aria-label="Localização">
        <ol>
          <li>Execução Financeira</li>
          <li aria-current="page">Receitas</li>
        </ol>
      </nav>
      <h2 ref={headingRef} tabIndex={-1} className={`${ds.sectionTitle} ${styles.screenTitle}`}>
        Selecione a parceria
      </h2>
      {body}
    </div>
  )
}
