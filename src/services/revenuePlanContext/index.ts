/** Ponto único do cliente das consultas contextuais (DEV-R02-M01-P03-C01). */
import { getFirebaseServices } from '../firebase/index.ts'
import { createRevenuePlanContextApi } from './revenuePlanContextApi.ts'
import type { RevenuePlanContextApi } from './types.ts'

let api: RevenuePlanContextApi | null = null

export function getRevenuePlanContextApi(): RevenuePlanContextApi {
  api ??= createRevenuePlanContextApi({
    fetch: (...args) => globalThis.fetch(...args),
    getIdToken: async () => (await getFirebaseServices().auth?.currentUser?.getIdToken()) ?? null,
  })
  return api
}

export type * from './types.ts'
