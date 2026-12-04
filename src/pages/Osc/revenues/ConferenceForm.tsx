import { useId, useRef, useState, type FormEvent } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { MAX_CONFERENCE_TEXT, MAX_SUPERSEDED_CONFERENCES } from '../../../domain/revenuePlanConferences.ts'
import { useRevenuePlanConferencesApi } from '../../../hooks/revenuePlanConferencesContext.ts'
import type { ConferenceFailure, ConferenceInput, ConferenceView } from '../../../services/revenuePlanConferences/types.ts'
import type { ContextVersion } from '../../../services/revenuePlanContext/types.ts'
import partnershipStyles from '../partnerships/Partnerships.module.css'
import { ConferenceBadges } from './ConferenceBadges.tsx'
import styles from './Conferences.module.css'
import { FIELD_LABEL, contextVersionText, failureText, fieldErrorText, intervalText, shortId, versionText } from './conferenceLabels.ts'
import { useOperationIdentity } from './useOperationIdentity.ts'

/**
 * DEC-UI-CONF-008/B: versões finalizadas da consulta contextual do administrador. Falha NUNCA vira lista
 * vazia nem identificação manual não verificada.
 */
export type VersionSource =
  | { readonly kind: 'loading' }
  | { readonly kind: 'list'; readonly versions: readonly ContextVersion[] }
  | { readonly kind: 'failed'; readonly text: string }

interface Props {
  oscId: string
  partnershipId: string
  /** Rascunho existente (edição) ou `null` (nova conferência). */
  initial: ConferenceView | null
  /** DEC-UI-CONF-005/A: substituição iniciada nos detalhes de conferência concluída. */
  prefillSupersedes: string | null
  /** Conferências concluídas desta parceria, candidatas à substituição. */
  candidates: readonly ConferenceView[]
  versionSource: VersionSource
  /** Recarrega o rascunho do servidor (ação explícita após revisão desatualizada). */
  onReload(): void
  /** Nova consulta das versões (lista vazia ou falha). */
  onRetryVersions(): void
  onSavedNew(id: string): void
  onFinalized(id: string): void
  onCancel(): void
  onOpen(id: string): void
}

type Values = { workPlanId: string; periodStart: string; periodEnd: string; documentaryStatus: string; justification: string; documentReference: string; supersedes: string[] }
const fromView = (c: ConferenceView | null, prefill: string | null): Values => ({
  workPlanId: c?.workPlanId ?? '',
  periodStart: c?.periodStart ?? '',
  periodEnd: c?.periodEnd ?? '',
  documentaryStatus: c?.documentaryStatus ?? '',
  // DEC-UI-CONF-005/A: a fundamentação NUNCA é copiada da conferência anterior.
  justification: c?.justification ?? '',
  documentReference: c?.documentReference ?? '',
  supersedes: c ? [...c.supersedes] : prefill ? [prefill] : [],
})
const toInput = (v: Values): ConferenceInput => ({
  workPlanId: v.workPlanId.trim() === '' ? null : v.workPlanId.trim(),
  periodStart: v.periodStart || null,
  periodEnd: v.periodEnd || null,
  documentaryStatus: v.documentaryStatus === '' ? null : v.documentaryStatus,
  justification: v.justification === '' ? null : v.justification,
  documentReference: v.documentReference === '' ? null : v.documentReference,
  supersedes: [...v.supersedes].sort(),
})
type Notice = { kind: 'success' | 'warning' | 'error'; text: string } | null

/**
 * Formulário ÚNICO em três seções (DEC-UI-CONF-002/A): versão e intervalo, fundamentação documental e
 * substituições. "Salvar rascunho" admite conteúdo incompleto; "Concluir conferência" é DIRETA
 * (DEC-UI-CONF-004/A: sem modal, revisão extra ou declaração adicional). Nada é dado como gravado antes
 * da confirmação do servidor; dados locais nunca são descartados em silêncio.
 */
export function ConferenceForm({ oscId, partnershipId, initial, prefillSupersedes, candidates, versionSource, onReload, onRetryVersions, onSavedNew, onFinalized, onCancel, onOpen }: Props) {
  const api = useRevenuePlanConferencesApi()
  const { idFor, settle } = useOperationIdentity()
  const id = useId()
  const [values, setValues] = useState<Values>(() => fromView(initial, prefillSupersedes))
  const [saved, setSaved] = useState<string>(() => JSON.stringify(toInput(fromView(initial, prefillSupersedes))))
  const [conferenceId, setConferenceId] = useState<string | null>(initial?.id ?? null)
  const [revision, setRevision] = useState<number | null>(initial?.revision ?? null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<Notice>(null)
  const [stale, setStale] = useState(false)
  const [conflicting, setConflicting] = useState<readonly string[]>([])
  const [busy, setBusy] = useState<null | 'saving' | 'finalizing'>(null)
  const inflight = useRef(false)
  const alertRef = useRef<HTMLDivElement>(null)
  const input = toInput(values)
  const dirty = conferenceId === null || JSON.stringify(input) !== saved
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }))

  function fail(f: ConferenceFailure) {
    setErrors(f.fields ? { ...f.fields } : f.error === 'version-not-finalized' ? { workPlanId: 'version-not-finalized' } : {})
    setStale(f.error === 'stale')
    setConflicting(f.conflictingIds ?? [])
    setNotice({ kind: f.error === 'stale' ? 'warning' : 'error', text: failureText(f) })
    queueMicrotask(() => alertRef.current?.focus())
  }

  /** Grava o conteúdo atual (cria ou atualiza). Devolve id e revisão confirmados pelo servidor. */
  async function persist(): Promise<{ id: string; revision: number } | null> {
    const body = JSON.stringify(input)
    if (conferenceId === null) {
      const r = await api.create(oscId, partnershipId, idFor(`create:${body}`), input)
      settle(r)
      if (!r.ok) return fail(r), null
      let rev = r.conference.revision
      if (rev === null) {
        // Reenvio idempotente da criação: a revisão é obtida do próprio servidor.
        const fresh = await api.get(oscId, partnershipId, r.conference.id)
        if (!fresh.ok || fresh.conference.revision === null) return fail(fresh.ok ? { ok: false, error: 'invalid-response', status: null } : fresh), null
        rev = fresh.conference.revision
      }
      setConferenceId(r.conference.id)
      setRevision(rev)
      setSaved(body)
      return { id: r.conference.id, revision: rev }
    }
    if (revision === null) return fail({ ok: false, error: 'invalid-state', status: null }), null
    const r = await api.update(oscId, partnershipId, conferenceId, revision, idFor(`update:${conferenceId}:${revision}:${body}`), input)
    settle(r)
    if (!r.ok) return fail(r), null
    const rev = r.conference.revision ?? revision
    setRevision(rev)
    setSaved(body)
    return { id: conferenceId, revision: rev }
  }

  async function run(kind: 'saving' | 'finalizing') {
    if (inflight.current) return
    inflight.current = true
    setBusy(kind)
    setNotice(null)
    setErrors({})
    setConflicting([])
    try {
      const wasNew = conferenceId === null
      const current = dirty || conferenceId === null || revision === null ? await persist() : { id: conferenceId, revision }
      if (!current) return
      if (kind === 'saving') {
        if (wasNew) return onSavedNew(current.id)
        setNotice({ kind: 'success', text: 'Rascunho salvo. Ele não produz efeito sobre receitas até a conclusão.' })
        return
      }
      const r = await api.finalize(oscId, partnershipId, current.id, current.revision, idFor(`finalize:${current.id}:${current.revision}`))
      settle(r)
      if (!r.ok) {
        fail(r)
        if (wasNew) setNotice((n) => n && { ...n, text: `${n.text} O rascunho foi salvo e permanece disponível para edição.` })
        return
      }
      onFinalized(current.id)
    } finally {
      inflight.current = false
      setBusy(null)
    }
  }

  const describe = (key: string) => (errors[key] ? `${id}-${key}-error` : undefined)
  const errorText = (key: string) =>
    errors[key] ? (
      <p id={`${id}-${key}-error`} className={partnershipStyles.fieldError}>
        {errors[key] === 'version-not-finalized' ? 'A versão indicada não existe ou não está finalizada.' : fieldErrorText(key, errors[key] as string)}
      </p>
    ) : null
  const textField = (key: 'documentaryStatus' | 'justification' | 'documentReference', hint: string) => (
    <div className={partnershipStyles.formField}>
      <label className={partnershipStyles.label} htmlFor={`${id}-${key}`}>
        {FIELD_LABEL[key]}
      </label>
      <textarea
        id={`${id}-${key}`}
        className={partnershipStyles.textarea}
        value={values[key]}
        maxLength={MAX_CONFERENCE_TEXT}
        rows={3}
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={[`${id}-${key}-hint`, describe(key)].filter(Boolean).join(' ')}
        onChange={(e) => set(key, e.target.value.replace(/[\r\n]+/g, ' '))}
      />
      <p id={`${id}-${key}-hint`} className={partnershipStyles.hint}>
        {hint}
      </p>
      {errorText(key)}
    </div>
  )
  const known = new Set(candidates.map((c) => c.id))
  const orphans = values.supersedes.filter((x) => !known.has(x))
  const limit = values.supersedes.length >= MAX_SUPERSEDED_CONFERENCES
  const versionOptions = versionSource.kind === 'list' ? versionSource.versions : []

  return (
    <section className={ds.card} aria-labelledby={`${id}-title`} aria-busy={busy !== null}>
      <div className={ds.stack}>
        <h3 id={`${id}-title`} className={ds.cardTitle}>
          {conferenceId === null ? 'Conteúdo da conferência (ainda não salvo)' : 'Conteúdo do rascunho'}
        </h3>
        <p className={ds.muted}>
          O rascunho pode ser salvo incompleto e não produz efeito. A conclusão exige versão, intervalo, situação documental, fundamentação e
          referência documental, é validada pelo servidor e torna o registro imutável. Não é aprovação jurídica nem alteração formal do Plano.
        </p>
      </div>
      <div ref={alertRef} tabIndex={-1}>
        {notice ? (
          <div className={notice.kind === 'success' ? ds.success : notice.kind === 'warning' ? ds.warning : ds.error} role={notice.kind === 'success' ? 'status' : 'alert'}>
            <p>{notice.text}</p>
            {stale ? (
              <button type="button" className={ds.secondary} onClick={onReload}>
                Recarregar do servidor (descarta as alterações locais)
              </button>
            ) : null}
            {conflicting.length ? (
              <ul className={styles.related}>
                {conflicting.map((c) => (
                  <li key={c}>
                    <button type="button" className={ds.linkButton} onClick={() => onOpen(c)}>
                      Ver conferência conflitante <span className={styles.mono}>{shortId(c)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      <div role="status" aria-live="polite" className={ds.srOnly}>
        {busy === 'saving' ? 'Salvando rascunho…' : busy === 'finalizing' ? 'Concluindo conferência…' : ''}
      </div>
      <form className={partnershipStyles.form} noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); void run('saving') }}>
        <fieldset className={partnershipStyles.fieldset}>
          <legend className={ds.cardTitle}>1. Versão e intervalo</legend>
          <div className={partnershipStyles.formGrid}>
            <div className={`${partnershipStyles.formField} ${styles.wideField}`}>
              <label className={partnershipStyles.label} htmlFor={`${id}-workPlanId`}>
                {FIELD_LABEL.workPlanId}
              </label>
              <select
                id={`${id}-workPlanId`}
                className={partnershipStyles.select}
                value={values.workPlanId}
                aria-invalid={errors.workPlanId ? true : undefined}
                aria-describedby={[`${id}-workPlanId-hint`, describe('workPlanId')].filter(Boolean).join(' ')}
                onChange={(e) => set('workPlanId', e.target.value)}
              >
                {/* DEC-UI-CONF-008/B: nenhuma versão é escolhida automaticamente. */}
                <option value="">Não informada</option>
                {versionOptions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {contextVersionText(v)}
                  </option>
                ))}
                {values.workPlanId && !versionOptions.some((v) => v.id === values.workPlanId) ? (
                  <option value={values.workPlanId}>{versionText(values.workPlanId)} (não localizada entre as versões finalizadas)</option>
                ) : null}
              </select>
              <p id={`${id}-workPlanId-hint`} className={partnershipStyles.hint}>
                Versões FINALIZADAS do Plano, inclusive substituídas. A lista não indica qual se aplica ao intervalo: o servidor verifica na conclusão.
              </p>
              {versionSource.kind === 'loading' ? (
                <p className={ds.muted} role="status">
                  Consultando versões do Plano de Trabalho…
                </p>
              ) : versionSource.kind === 'failed' ? (
                <div className={ds.error} role="alert">
                  <p>{versionSource.text}</p>
                  <button type="button" className={ds.secondary} onClick={onRetryVersions}>
                    Consultar versões novamente
                  </button>
                </div>
              ) : versionOptions.length === 0 ? (
                <div className={ds.notice} role="status">
                  <p>Nenhuma versão finalizada do Plano de Trabalho foi encontrada para esta parceria. Sem versão, a conferência não pode ser concluída.</p>
                  <button type="button" className={ds.secondary} onClick={onRetryVersions}>
                    Consultar versões novamente
                  </button>
                </div>
              ) : null}
              {errorText('workPlanId')}
            </div>
            <div className={partnershipStyles.formField}>
              <label className={partnershipStyles.label} htmlFor={`${id}-periodStart`}>
                {FIELD_LABEL.periodStart}
              </label>
              <input id={`${id}-periodStart`} type="date" className={partnershipStyles.input} value={values.periodStart} aria-invalid={errors.periodStart ? true : undefined} aria-describedby={describe('periodStart')} onChange={(e) => set('periodStart', e.target.value)} />
              {errorText('periodStart')}
            </div>
            <div className={partnershipStyles.formField}>
              <label className={partnershipStyles.label} htmlFor={`${id}-periodEnd`}>
                {FIELD_LABEL.periodEnd}
              </label>
              <input id={`${id}-periodEnd`} type="date" className={partnershipStyles.input} value={values.periodEnd} aria-invalid={errors.periodEnd ? true : undefined} aria-describedby={describe('periodEnd')} onChange={(e) => set('periodEnd', e.target.value)} />
              {errorText('periodEnd')}
            </div>
          </div>
        </fieldset>

        <fieldset className={partnershipStyles.fieldset}>
          <legend className={ds.cardTitle}>2. Fundamentação documental</legend>
          {textField('documentaryStatus', 'Descreva a situação dos documentos examinados (ex.: aditivo assinado sem data de efeitos).')}
          {textField('justification', 'Explique por que a versão indicada se aplica ao intervalo. Texto próprio desta conferência.')}
          {textField('documentReference', 'Referência textual verificável (processo, documento, folhas). Não há anexação de arquivos.')}
        </fieldset>

        <fieldset className={partnershipStyles.fieldset} aria-describedby={describe('supersedes')}>
          <legend className={ds.cardTitle}>3. Substituições</legend>
          <p className={partnershipStyles.hint}>
            Opcional. Marque conferências concluídas desta parceria que esta substituirá no intervalo informado (até {MAX_SUPERSEDED_CONFERENCES}). As anteriores
            são preservadas; a substituição vale apenas no recorte sobreposto.
          </p>
          {candidates.length === 0 && orphans.length === 0 ? <p className={ds.muted}>Não há conferências concluídas para substituir.</p> : null}
          <div className={partnershipStyles.choices}>
            {[...candidates.map((c) => ({ id: c.id, c })), ...orphans.map((o) => ({ id: o, c: null }))].map(({ id: cid, c }) => {
              const checked = values.supersedes.includes(cid)
              return (
                <label key={cid} className={partnershipStyles.choice}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && limit}
                    onChange={() => set('supersedes', checked ? values.supersedes.filter((x) => x !== cid) : [...values.supersedes, cid])}
                  />
                  <span>
                    <span className={styles.mono}>{shortId(cid)}</span>
                    {c ? (
                      <>
                        {' '}
                        · {versionText(c.workPlanId)} · {intervalText(c.periodStart, c.periodEnd)} <ConferenceBadges conference={c} />
                      </>
                    ) : (
                      ' · não localizada entre as concluídas desta parceria'
                    )}
                  </span>
                </label>
              )
            })}
          </div>
          {errorText('supersedes')}
        </fieldset>

        <div className={styles.actions}>
          <button type="submit" className={ds.secondary} disabled={busy !== null || (!dirty && conferenceId !== null)} aria-busy={busy === 'saving'}>
            {busy === 'saving' ? 'Salvando…' : 'Salvar rascunho'}
          </button>
          <button type="button" className={ds.primary} disabled={busy !== null} aria-busy={busy === 'finalizing'} onClick={() => void run('finalizing')}>
            {busy === 'finalizing' ? (dirty ? 'Salvando e concluindo…' : 'Concluindo…') : 'Concluir conferência'}
          </button>
          <button type="button" className={ds.linkButton} disabled={busy !== null} onClick={onCancel}>
            {dirty && (conferenceId === null ? JSON.stringify(input) !== JSON.stringify(toInput(fromView(null, prefillSupersedes))) : true) ? 'Voltar sem salvar as alterações' : 'Voltar'}
          </button>
        </div>
        {dirty && conferenceId !== null ? <p className={partnershipStyles.hint}>Há alterações locais ainda não salvas. “Concluir conferência” as salva antes de concluir.</p> : null}
      </form>
    </section>
  )
}
