import { useCallback, useRef } from 'react'
import type { ConferenceFailure } from '../../../services/revenuePlanConferences/types.ts'

/** Falhas sem resposta conclusiva do servidor: a MESMA operação pode ser reenviada com o mesmo `requestId`. */
const INCONCLUSIVE = new Set<ConferenceFailure['error']>(['network', 'unavailable', 'internal', 'conflict'])

const newRequestId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64).padEnd(8, '0')

/**
 * Identidade de operação lógica (DEV-R02-M01-P03 §10): a repetição da MESMA tentativa (mesma impressão do
 * conteúdo) após falha inconclusiva reutiliza o `requestId`; qualquer outra operação recebe nova identidade.
 * Nunca há reenvio automático: cada tentativa é um gesto do usuário.
 */
export function useOperationIdentity() {
  const pending = useRef<{ fingerprint: string; requestId: string } | null>(null)
  const idFor = useCallback((fingerprint: string) => {
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, requestId: newRequestId() }
    return pending.current.requestId
  }, [])
  const settle = useCallback((result: { ok: boolean } | ConferenceFailure) => {
    if (result.ok || !INCONCLUSIVE.has((result as ConferenceFailure).error)) pending.current = null
  }, [])
  return { idFor, settle }
}
