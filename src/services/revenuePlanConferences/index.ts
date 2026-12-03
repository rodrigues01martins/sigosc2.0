/** Ponto único do cliente de conferências administrativas (DEV-R02-M01-P03). */
import { getFirebaseServices } from '../firebase/index.ts'
import { createRevenuePlanConferencesApi } from './revenuePlanConferencesApi.ts'
import type { RevenuePlanConferencesApi } from './types.ts'

let api: RevenuePlanConferencesApi | null = null

export function getRevenuePlanConferencesApi(): RevenuePlanConferencesApi {
  api ??= createRevenuePlanConferencesApi({
    fetch: (...args) => globalThis.fetch(...args),
    getIdToken: async () => (await getFirebaseServices().auth?.currentUser?.getIdToken()) ?? null,
  })
  return api
}

export type * from './types.ts'
