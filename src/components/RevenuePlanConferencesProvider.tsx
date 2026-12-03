import type { ReactNode } from 'react'
import { RevenuePlanConferencesContext } from '../hooks/revenuePlanConferencesContext.ts'
import type { RevenuePlanConferencesApi } from '../services/revenuePlanConferences/types.ts'

/** Disponibiliza o cliente de conferências administrativas (DEV-R02-M01-P03). */
export function RevenuePlanConferencesProvider({ api, children }: { api: RevenuePlanConferencesApi; children: ReactNode }) {
  return <RevenuePlanConferencesContext value={api}>{children}</RevenuePlanConferencesContext>
}
