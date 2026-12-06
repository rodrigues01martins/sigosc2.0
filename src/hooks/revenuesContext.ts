import { createContext, useContext } from 'react'
import type { RevenuesApi } from '../services/revenues/types.ts'

/** DEV-REC-E3: cliente HTTP de receitas (substituível em testes). */
export const RevenuesApiContext = createContext<RevenuesApi | null>(null)

export function useRevenuesApi(): RevenuesApi {
  const value = useContext(RevenuesApiContext)
  if (value === null) throw new Error('useRevenuesApi deve ser usado dentro de <RevenuesProvider>.')
  return value
}
