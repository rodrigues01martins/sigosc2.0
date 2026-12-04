import { useEffect, useRef, useState } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { LockIcon } from '../../../components/ds/icons.tsx'
import { ContextBar } from '../../../components/osc/ContextBar.tsx'
import type { AuthorizationContext } from '../../../domain/authorization.ts'
import { administrativeStatusLabel, allowsNewOperationalRecords } from '../../../domain/partnerships.ts'
import { decideConferenceContextAccess } from '../../../domain/revenuePlanContext.ts'
import { useRevenuePlanContextApi } from '../../../hooks/revenuePlanContextContext.ts'
import type { ContextFailure, ContextPartnership } from '../../../services/revenuePlanContext/types.ts'
import styles from './Conferences.module.css'
import { contextFailureText, denialText } from './conferenceLabels.ts'

interface Props {
  context: AuthorizationContext
  oscName: string
  onSelect(partnership: ContextPartnership): void
}

type Loaded = { key: string; result: { ok: true; items: readonly ContextPartnership[]; omitted: number } | ContextFailure }

/**
 * DEC-UI-CONF-007/B — ponto de seleção CONTEXTUAL da parceria para as Conferências Administrativas.
 * Somente o administrador da OSC; não exige nem concede `partnerships.view`. A relação traz apenas a
 * identificação legível e a situação administrativa (consulta mínima do servidor); a seleção abre a rota
 * existente `#/parcerias/{id}/receitas/conferencias` e não habilita a página geral da parceria.
 */
export function ConferencePartnershipPicker({ context, oscName, onSelect }: Props) {
  const api = useRevenuePlanContextApi()
  const decision = decideConferenceContextAccess(context)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  // Resultado associado à OSC e à tentativa que o pediram: troca de OSC nunca exibe dados anteriores.
  const key = `${context.oscId}#${attempt}`
  const result = loaded?.key === key ? loaded.result : null

  useEffect(() => {
    if (!decision.allowed) return
    let alive = true
    void api.partnerships(context.oscId).then((r) => {
      if (alive) setLoaded({ key, result: r })
    })
    return () => {
      alive = false
    }
  }, [decision.allowed, api, context.oscId, key])

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  const breadcrumb = (
    <nav className={styles.breadcrumb} aria-label="Localização">
      <ol>
        <li>Execução Financeira</li>
        <li>Receitas</li>
        <li aria-current="page">Conferências Administrativas</li>
      </ol>
    </nav>
  )
  let body
  if (!decision.allowed) {
    body = (
      <section className={ds.empty}>
        <span className={ds.emptyIcon}>
          <LockIcon size={28} />
        </span>
        <p>{decision.reason === 'not-administrator' ? 'A seleção de parceria para conferências é exclusiva do administrador da OSC. Selecione a parceria em Parcerias, se tiver essa consulta.' : denialText(decision.reason)}</p>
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
        <p>{contextFailureText(result, 'partnerships')}</p>
        <button type="button" className={ds.secondary} onClick={() => setAttempt((n) => n + 1)}>
          Tentar novamente
        </button>
      </div>
    )
  } else {
    body = (
      <section className={ds.card} aria-labelledby="conf-parcerias">
        <div className={ds.stack}>
          <h3 id="conf-parcerias" className={ds.cardTitle}>
            Parcerias com transferência de recursos
          </h3>
          <p className={ds.muted}>
            Selecione a parceria cujas conferências deseja consultar ou registrar. Acordos de Cooperação não envolvem recursos financeiros e não aparecem.
            Parcerias arquivadas ficam disponíveis apenas para consulta.
          </p>
        </div>
        {result.omitted > 0 ? (
          <p className={ds.warning} role="note">
            {result.omitted === 1 ? '1 parceria com cadastro inconsistente não pôde ser oferecida.' : `${result.omitted} parcerias com cadastro inconsistente não puderam ser oferecidas.`} Nada foi
            corrigido automaticamente.
          </p>
        ) : null}
        {result.items.length === 0 ? (
          <div className={ds.empty} role="status">
            <p>Nenhuma parceria com transferência de recursos registrada nesta OSC.</p>
          </div>
        ) : (
          <ul className={styles.picker}>
            {result.items.map((p) => (
              <li key={p.id} className={styles.pickerItem}>
                <span>
                  <strong>{p.label}</strong>
                  <span className={ds.muted}>
                    {' '}
                    · {administrativeStatusLabel(p.administrativeStatus)}
                    {allowsNewOperationalRecords(p.administrativeStatus) ? '' : ' · somente consulta'}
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
      {breadcrumb}
      <h2 ref={headingRef} tabIndex={-1} className={`${ds.sectionTitle} ${styles.screenTitle}`}>
        Selecione a parceria
      </h2>
      {body}
    </div>
  )
}
