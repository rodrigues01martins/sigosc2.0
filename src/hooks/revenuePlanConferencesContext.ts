import { createContext, useContext } from 'react'
import type { RevenuePlanConferencesApi } from '../services/revenuePlanConferences/types.ts'

/** DEV-R02-M01-P03: cliente de conferências administrativas (substituível em testes). */
export const RevenuePlanConferencesContext = createContext<RevenuePlanConferencesApi | null>(null)

export function useRevenuePlanConferencesApi(): RevenuePlanConferencesApi {
  const value = useContext(RevenuePlanConferencesContext)
  if (value === null) throw new Error('useRevenuePlanConferencesApi deve ser usado dentro de <RevenuePlanConferencesProvider>.')
  return value
}
