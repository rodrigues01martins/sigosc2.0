import { useId, useState, type FormEvent } from 'react'
import ds from '../../../components/ds/ds.module.css'
import { REVENUE_CATEGORIES } from '../../../domain/revenues.ts'
import partnershipStyles from '../partnerships/Partnerships.module.css'
import { validateFilters, type RevenueFilters as Filters } from './revenuePagination.ts'
import { CATEGORY_LABEL } from './revenueLabels.ts'

interface Props {
  /** Filtros aplicados (o formulário mantém separadamente os valores em edição). */
  applied: Filters
  onApply(filters: Filters): void
  onClear(): void
}

/**
 * DEV-REC-E3 — filtros OPCIONAIS da consulta (categoria e intervalo de datas civis, extremidades inclusivas).
 * Nada é presumido (nem o período de execução da parceria); intervalo inválido não é enviado.
 */
export function RevenueFilters({ applied, onApply, onClear }: Props) {
  const id = useId()
  const [edited, setEdited] = useState({
    categoryId: applied.categoryId ?? '',
    receivedFrom: applied.receivedFrom ?? '',
    receivedTo: applied.receivedTo ?? '',
  })
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof edited, v: string) => {
    setEdited((e) => ({ ...e, [k]: v }))
    setError(null)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    const result = validateFilters(edited)
    if (!result.ok) return setError(result.error)
    onApply(result.filters)
  }
  function clear() {
    setEdited({ categoryId: '', receivedFrom: '', receivedTo: '' })
    setError(null)
    onClear()
  }
  return (
    <form className={partnershipStyles.form} noValidate onSubmit={submit} aria-label="Filtros da consulta de receitas">
      <fieldset className={partnershipStyles.fieldset}>
        <legend className={ds.cardTitle}>Filtros</legend>
        <div className={partnershipStyles.formGrid}>
          <div className={partnershipStyles.formField}>
            <label className={partnershipStyles.label} htmlFor={`${id}-categoria`}>
              Categoria
            </label>
            <select id={`${id}-categoria`} className={partnershipStyles.select} value={edited.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">Todas as categorias</option>
              {REVENUE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className={partnershipStyles.formField}>
            <label className={partnershipStyles.label} htmlFor={`${id}-de`}>
              Recebidas a partir de
            </label>
            <input id={`${id}-de`} type="date" className={partnershipStyles.input} value={edited.receivedFrom} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-erro` : undefined} onChange={(e) => set('receivedFrom', e.target.value)} />
          </div>
          <div className={partnershipStyles.formField}>
            <label className={partnershipStyles.label} htmlFor={`${id}-ate`}>
              Recebidas até
            </label>
            <input id={`${id}-ate`} type="date" className={partnershipStyles.input} value={edited.receivedTo} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-erro` : undefined} onChange={(e) => set('receivedTo', e.target.value)} />
          </div>
        </div>
        {error ? (
          <p id={`${id}-erro`} className={partnershipStyles.fieldError} role="alert">
            {error}
          </p>
        ) : null}
        <p className={ds.muted}>As datas incluem o dia inicial e o dia final informados.</p>
        <div className={ds.stack}>
          <span>
            <button type="submit" className={ds.secondary}>
              Aplicar filtros
            </button>{' '}
            <button type="button" className={ds.linkButton} onClick={clear}>
              Limpar filtros
            </button>
          </span>
        </div>
      </fieldset>
    </form>
  )
}
