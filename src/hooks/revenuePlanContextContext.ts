import { createContext, useContext } from 'react'
import type { RevenuePlanContextApi } from '../services/revenuePlanContext/types.ts'

/** DEV-R02-M01-P03-C01: cliente das consultas contextuais das Conferências (substituível em testes). */
export const RevenuePlanContextApiContext = createContext<RevenuePlanContextApi | null>(null)

export function useRevenuePlanContextApi(): RevenuePlanContextApi {
  const value = useContext(RevenuePlanContextApiContext)
  if (value === null) throw new Error('useRevenuePlanContextApi deve ser usado dentro de <RevenuePlanContextProvider>.')
  return value
}
