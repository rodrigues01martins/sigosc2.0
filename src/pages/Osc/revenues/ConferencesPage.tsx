import { useEffect, useRef, useState, type ReactNode } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { LockIcon } from '../../../components/ds/icons.tsx'
import { ContextBar } from '../../../components/osc/ContextBar.tsx'
import { evaluate, type AuthorizationContext } from '../../../domain/authorization.ts'
import { CONSULT_PERMISSION, administrativeStatusLabel, allowsNewOperationalRecords } from '../../../domain/partnerships.ts'
import type { ConferenceLocation } from '../../../hooks/useOscRoute.ts'
import { usePartnershipDependencies } from '../../../hooks/partnershipsContext.ts'
import { useRevenuePlanConferencesApi } from '../../../hooks/revenuePlanConferencesContext.ts'
import { useRevenuePlanContextApi } from '../../../hooks/revenuePlanContextContext.ts'
import type { Partnership } from '../../../services/partnerships/types.ts'
import type { ConferenceFailure, ConferenceView } from '../../../services/revenuePlanConferences/types.ts'
import type { ContextPartnership } from '../../../services/revenuePlanContext/types.ts'
import { ConferenceDetail } from './ConferenceDetail.tsx'
import { ConferenceForm, type VersionSource } from './ConferenceForm.tsx'
import { ConferenceList } from './ConferenceList.tsx'
import styles from './Conferences.module.css'
import { conferenceUiAccess } from './conferenceAccess.ts'
import { contextFailureText, denialText, failureText } from './conferenceLabels.ts'

const PARTNERSHIP_ID = /^[A-Za-z0-9_-]{1,128}$/

interface Props {
  context: AuthorizationContext
  currentUid: string | null
  oscName: string
  partnershipId: string
  partnershipLabel: string
  location: ConferenceLocation
  onNavigate(location: ConferenceLocation): void
  onResolved(partnership: Partnership): void
  /** Administrador: volta à seleção contextual de parceria (DEC-UI-CONF-007/B). */
  onChoosePartnership?: () => void
}

type Data =
  | { status: 'loading' }
  | { status: 'failed'; failure: ConferenceFailure }
  | { status: 'ready'; items: readonly ConferenceView[]; current: ConferenceView | null }
/** Resultado associado à tela que o pediu: outra tela (ou nova tentativa) volta a "carregando" sem estado extra. */
type Loaded = { key: string; data: Data }


/**
 * PAG — Execução Financeira › Receitas › Conferências Administrativas (DEC-UI-CONF-001/A).
 * Lista, detalhes, formulário único, conclusão direta e substituição. Toda leitura e gravação passa pela
 * API do servidor (`/api/osc-revenue-plan-conferences`); o navegador apenas decide o que exibir.
 */
export function ConferencesPage({ context, currentUid, oscName, partnershipId, partnershipLabel, location, onNavigate, onResolved, onChoosePartnership }: Props) {
  const api = useRevenuePlanConferencesApi()
  const partnerships = usePartnershipDependencies()
  const contextApi = useRevenuePlanContextApi()
  const access = conferenceUiAccess(context)
  const partnershipsAllowed = evaluate(context, { kind: 'consult', permission: CONSULT_PERMISSION }).allowed
  // Administrador: referência da parceria e versões pela consulta CONTEXTUAL (DEC-UI-CONF-007/B e 008/B).
  const administrator = access.consult && access.visibility === 'all'
  const valid = PARTNERSHIP_ID.test(partnershipId) && location.kind !== 'invalid'
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [listed, setListed] = useState<{ key: string; source: VersionSource } | null>(null)
  const [versionAttempt, setVersionAttempt] = useState(0)
  const [contextual, setContextual] = useState<{ key: string; partnership: ContextPartnership | null } | null>(null)
  const [reload, setReload] = useState(0)
  const [flash, setFlash] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const resolved = useRef(onResolved)
  useEffect(() => {
    resolved.current = onResolved
  })
  const consult = access.consult
  const targetId = location.kind === 'detail' || location.kind === 'edit' ? location.id : null
  const locationKey = JSON.stringify(location)
  const loadKey = `${locationKey}#${reload}`
  const data: Data = loaded?.key === loadKey ? loaded.data : { status: 'loading' }

  // Dados contextuais sempre associados à OSC e à parceria que os pediram (respostas tardias são ignoradas).
  const scopeKey = `${context.oscId}/${partnershipId}`
  const contextPartnership = contextual?.key === scopeKey ? contextual.partnership : null
  useEffect(() => {
    if (!administrator || !valid) return
    let alive = true
    void contextApi.partnerships(context.oscId).then((r) => {
      if (alive) setContextual({ key: scopeKey, partnership: r.ok ? (r.items.find((p) => p.id === partnershipId) ?? null) : null })
    })
    return () => {
      alive = false
    }
  }, [administrator, valid, contextApi, context.oscId, partnershipId, scopeKey])
  // Parceria arquivada: somente consulta (o servidor também recusa a gestão).
  const archived = contextPartnership !== null && !allowsNewOperationalRecords(contextPartnership.administrativeStatus)
  const canManage = access.consult && access.canManage && !archived
  const contextLabel = contextPartnership ? `Parceria: ${contextPartnership.label} · ${administrativeStatusLabel(contextPartnership.administrativeStatus)}` : partnershipLabel

  // Demais usuários: rótulo somente com `partnerships.view` (nenhuma permissão é concedida implicitamente).
  useEffect(() => {
    if (!consult || !valid || administrator || !partnershipsAllowed) return
    let alive = true
    void partnerships.service.get(context.oscId, partnershipId).then((p) => {
      if (alive && p.ok && p.data) resolved.current(p.data)
    })
    return () => {
      alive = false
    }
  }, [consult, valid, administrator, partnershipsAllowed, partnerships.service, context.oscId, partnershipId])

  useEffect(() => {
    if (!consult || !valid) return
    let alive = true
    const setData = (d: Data) => setLoaded({ key: loadKey, data: d })
    void (async () => {
      const [list, one] = await Promise.all([api.list(context.oscId, partnershipId), targetId ? api.get(context.oscId, partnershipId, targetId) : Promise.resolve(null)])
      if (!alive) return
      if (one && !one.ok) return setData({ status: 'failed', failure: one })
      if (!list.ok) return setData({ status: 'failed', failure: list })
      setData({ status: 'ready', items: list.items, current: one?.ok ? one.conference : null })
    })()
    return () => {
      alive = false
    }
    // `loadKey`: cada tela relê o servidor (ex.: edição → detalhes da mesma conferência após concluir).
  }, [consult, valid, api, context.oscId, partnershipId, targetId, loadKey])

  // Versões FINALIZADAS do Plano pela consulta contextual; falha nunca vira lista vazia nem identificação manual.
  const needsVersions = valid && canManage && (location.kind === 'new' || location.kind === 'edit')
  const versionKey = `${scopeKey}#${versionAttempt}`
  useEffect(() => {
    if (!needsVersions) return
    let alive = true
    void contextApi.versions(context.oscId, partnershipId).then((r) => {
      if (alive) setListed({ key: versionKey, source: r.ok ? { kind: 'list', versions: r.items } : { kind: 'failed', text: contextFailureText(r, 'versions') } })
    })
    return () => {
      alive = false
    }
  }, [needsVersions, contextApi, context.oscId, partnershipId, versionKey])
  const versions: VersionSource = listed?.key === versionKey ? listed.source : { kind: 'loading' }

  // Foco no título a cada mudança de tela (navegação por teclado e leitor de tela).
  useEffect(() => {
    headingRef.current?.focus()
  }, [locationKey, data.status])

  const go = (next: ConferenceLocation, message: string | null = null) => {
    setFlash(message)
    onNavigate(next)
  }
  const toList = () => go({ kind: 'list' })

  const viewTitle =
    location.kind === 'list' ? null : location.kind === 'new' ? (location.supersedes ? 'Nova conferência substitutiva' : 'Nova conferência') : location.kind === 'edit' ? 'Editar rascunho' : location.kind === 'detail' ? 'Detalhes' : null
  const breadcrumb = (
    <nav className={styles.breadcrumb} aria-label="Localização">
      <ol>
        <li>Execução Financeira</li>
        <li>Receitas</li>
        {viewTitle ? (
          <>
            <li>
              <button type="button" className={ds.linkButton} onClick={toList}>
                Conferências Administrativas
              </button>
            </li>
            <li aria-current="page">{viewTitle}</li>
          </>
        ) : (
          <li aria-current="page">Conferências Administrativas</li>
        )}
      </ol>
    </nav>
  )
  const frame = (heading: string, body: ReactNode) => (
    <div className={ds.stack}>
      <ContextBar oscName={oscName} partnership={contextLabel} />
      {breadcrumb}
      <h2 ref={headingRef} tabIndex={-1} className={`${ds.sectionTitle} ${styles.screenTitle}`}>
        {heading}
      </h2>
      {flash ? (
        <div className={ds.success} role="status">
          <p>{flash}</p>
        </div>
      ) : null}
      {body}
    </div>
  )
  const blocked = (heading: string, text: string) =>
    frame(
      heading,
      <section className={ds.empty}>
        <span className={ds.emptyIcon}>
          <LockIcon size={28} />
        </span>
        <p>{text}</p>
      </section>,
    )
  const backToList = (
    <button type="button" className={ds.secondary} onClick={toList}>
      Voltar à lista de conferências
    </button>
  )

  if (!access.consult) return blocked('Conferências Administrativas', denialText(access.reason))
  if (!valid) return blocked('Conferências Administrativas', 'Endereço não localizado.')
  if (data.status === 'loading')
    return frame(
      'Conferências Administrativas',
      <p className={ds.muted} role="status">
        Carregando conferências…
      </p>,
    )
  if (data.status === 'failed') {
    const f = data.failure
    const neutral = f.error === 'not-found'
    return frame(
      neutral ? 'Conferência não localizada' : 'Não foi possível carregar',
      <div className={neutral ? ds.info : f.error === 'forbidden' ? ds.warning : ds.error} role={neutral ? 'status' : 'alert'}>
        <p>{neutral ? (targetId ? 'Conferência não localizada.' : 'Parceria não localizada.') : f.error === 'invalid-state' ? 'O documento da conferência está inválido e não pode ser exibido. Nenhum dado foi presumido.' : failureText(f)}</p>
        <div className={styles.actions}>
          {f.error === 'network' || f.error === 'unavailable' || f.error === 'internal' || f.error === 'invalid-response' ? (
            <button type="button" className={ds.secondary} onClick={() => setReload((n) => n + 1)}>
              Tentar novamente
            </button>
          ) : null}
          {targetId ? backToList : null}
        </div>
      </div>,
    )
  }

  const { items, current } = data
  // Conferências concluídas são as únicas candidatas à substituição (exceto a própria).
  const finalized = items.filter((c) => c.status === 'finalized')
  const suspensionNote = access.suspended ? (
    <div className={ds.warning} role="status">
      <p>OSC em suspensão comercial: as conferências permanecem disponíveis para consulta; criação, edição, conclusão e substituição estão bloqueadas.</p>
    </div>
  ) : archived ? (
    <div className={ds.warning} role="status">
      <p>Parceria arquivada: as conferências permanecem disponíveis para consulta histórica; criação, edição, conclusão e substituição estão bloqueadas.</p>
    </div>
  ) : null

  if (location.kind === 'list') {
    return frame(
      'Conferências Administrativas',
      <>
        {suspensionNote}
        <p className={ds.muted}>
          Registros do administrador que indicam a versão do Plano de Trabalho aplicável a um intervalo quando a determinação automática não é possível.
          {access.visibility === 'finalized' ? ' Você consulta somente as conferências concluídas.' : ''}
        </p>
        {administrator && onChoosePartnership ? (
          <div className={styles.actions}>
            <button type="button" className={ds.linkButton} onClick={onChoosePartnership}>
              Selecionar outra parceria
            </button>
          </div>
        ) : null}
        <ConferenceList items={items} visibility={access.visibility} canManage={canManage} onOpen={(id) => go({ kind: 'detail', id })} onNew={() => go({ kind: 'new', supersedes: null })} />
      </>,
    )
  }

  const detail = (c: ConferenceView) => (
    <ConferenceDetail
      conference={c}
      related={items}
      currentUid={currentUid}
      canManage={canManage}
      suspended={access.suspended}
      onOpen={(id) => go({ kind: 'detail', id })}
      onEdit={() => go({ kind: 'edit', id: c.id })}
      onSupersede={() => go({ kind: 'new', supersedes: c.id })}
    />
  )

  if (location.kind === 'detail') {
    if (!current) return blocked('Conferência não localizada', 'Conferência não localizada.')
    return frame(
      current.status === 'draft' ? 'Rascunho de conferência' : 'Conferência concluída',
      <>
        {detail(current)}
        <div className={styles.actions}>{backToList}</div>
      </>,
    )
  }

  if (!canManage)
    return blocked(
      'Conferências Administrativas',
      access.suspended ? denialText('commercial-suspension') : archived ? denialText('partnership-archived') : 'Criar, editar, concluir e substituir conferências é competência exclusiva do administrador da OSC.',
    )

  const form = (initial: ConferenceView | null, supersedes: string | null) => (
    <ConferenceForm
      key={`${initial?.id ?? 'new'}:${initial?.revision ?? ''}:${reload}`}
      oscId={context.oscId}
      partnershipId={partnershipId}
      initial={initial}
      prefillSupersedes={supersedes}
      candidates={finalized.filter((c) => c.id !== initial?.id)}
      versionSource={versions}
      onRetryVersions={() => setVersionAttempt((n) => n + 1)}
      onReload={() => setReload((n) => n + 1)}
      onSavedNew={(id) => go({ kind: 'edit', id }, 'Rascunho criado. Ele não produz efeito sobre receitas até a conclusão.')}
      onFinalized={(id) => go({ kind: 'detail', id }, 'Conferência concluída. O registro agora é imutável e passa a ser considerado na determinação da versão das receitas.')}
      onCancel={() => (initial ? go({ kind: 'detail', id: initial.id }) : supersedes ? go({ kind: 'detail', id: supersedes }) : toList())}
      onOpen={(id) => go({ kind: 'detail', id })}
    />
  )

  if (location.kind === 'new') return frame(viewTitle ?? 'Nova conferência', form(null, location.supersedes))

  // Edição: somente rascunho. Conferência concluída é imutável e abre em leitura.
  if (!current) return blocked('Conferência não localizada', 'Conferência não localizada.')
  if (current.status !== 'draft')
    return frame(
      'Conferência concluída',
      <>
        <div className={ds.info} role="status">
          <p>Conferência concluída é imutável e não pode ser editada. Para corrigi-la, crie uma conferência substitutiva.</p>
        </div>
        {detail(current)}
      </>,
    )
  return frame('Editar rascunho', form(current, null))
}
