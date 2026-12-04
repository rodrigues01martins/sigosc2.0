import type { ReactNode } from 'react'
import { RevenuePlanContextApiContext } from '../hooks/revenuePlanContextContext.ts'
import type { RevenuePlanContextApi } from '../services/revenuePlanContext/types.ts'

/** Disponibiliza o cliente das consultas contextuais de parcerias e versões (DEV-R02-M01-P03-C01). */
export function RevenuePlanContextProvider({ api, children }: { api: RevenuePlanContextApi; children: ReactNode }) {
  return <RevenuePlanContextApiContext value={api}>{children}</RevenuePlanContextApiContext>
}
