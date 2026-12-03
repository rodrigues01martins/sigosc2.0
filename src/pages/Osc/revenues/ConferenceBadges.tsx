import ds from '../../../components/ds/ds.module.css'
import type { ConferenceView } from '../../../services/revenuePlanConferences/types.ts'
import styles from './Conferences.module.css'
import { REVALIDATION_LABEL, STATUS_LABEL } from './conferenceLabels.ts'

const MARK = { applicable: '✓', 'not-applicable': '✕', indeterminate: '?', 'not-evaluated': '–' } as const
const CLASS = { applicable: styles.applicable, 'not-applicable': styles.notApplicable, indeterminate: styles.indeterminate, 'not-evaluated': styles.notEvaluated } as const

/** DEC-UI-CONF-003/B: situação administrativa e aplicabilidade em indicadores INDEPENDENTES e textuais. */
export function ConferenceBadges({ conference }: { conference: Pick<ConferenceView, 'status' | 'revalidation'> }) {
  const applicability = conference.revalidation ?? 'not-evaluated'
  return (
    <span className={styles.badges}>
      <span className={`${ds.badge} ${conference.status === 'draft' ? styles.stateDraft : styles.state}`}>
        <span className={ds.srOnly}>Situação administrativa: </span>
        {STATUS_LABEL[conference.status]}
      </span>
      <span className={`${ds.badge} ${CLASS[applicability]}`}>
        <span aria-hidden="true">{MARK[applicability]}</span>
        <span className={ds.srOnly}>Aplicabilidade: </span>
        {REVALIDATION_LABEL[applicability]}
      </span>
    </span>
  )
}
