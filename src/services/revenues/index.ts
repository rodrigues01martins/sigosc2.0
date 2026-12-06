/** Ponto único do cliente de receitas (DEV-REC-E3). */
import { getFirebaseServices } from '../firebase/index.ts'
import { createRevenuesApi } from './revenuesApi.ts'
import type { RevenuesApi } from './types.ts'

let api: RevenuesApi | null = null

export function getRevenuesApi(): RevenuesApi {
  api ??= createRevenuesApi({
    fetch: (...args) => globalThis.fetch(...args),
    getIdToken: async () => (await getFirebaseServices().auth?.currentUser?.getIdToken()) ?? null,
  })
  return api
}

export type * from './types.ts'
