import type { ReactNode } from 'react'
import { RevenuesApiContext } from '../hooks/revenuesContext.ts'
import type { RevenuesApi } from '../services/revenues/types.ts'

/** Disponibiliza o cliente HTTP de receitas (DEV-REC-E3). */
export function RevenuesProvider({ api, children }: { api: RevenuesApi; children: ReactNode }) {
  return <RevenuesApiContext value={api}>{children}</RevenuesApiContext>
}
