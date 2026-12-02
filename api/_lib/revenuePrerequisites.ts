/**
 * DEV-R01-P01-IMP — releitura autoritativa e transacional das pré-condições.
 * O chamador futuro (P03) deverá usar ESTE resultado dentro da mesma transação
 * em que produzir receita, marcador de idempotência e auditoria.
 * Não cria documentos nem disponibiliza endpoint de operações financeiras.
 */
import type { Firestore, Transaction, DocumentSnapshot } from 'firebase-admin/firestore'
import {
  decideRevenueCreation,
  REVENUE_ORIGINAL_WORK_PLAN_ID,
  type RevenueOriginalPlanFacts,
  type RevenuePrerequisiteDecision,
} from '../../src/domain/revenuePrerequisites.ts'
import type { AuthorizationContext } from '../../src/domain/authorization.ts'
import { membershipFacts, organizationFacts } from './permissionsService.ts'
import { partnershipFacts } from './workPlansService.ts'

/** Leitura defensiva. Ausência não equivale a finalização. */
export function originalRevenuePlanFacts(snap: DocumentSnapshot | undefined): RevenueOriginalPlanFacts | null {
  if (!snap?.exists) return null
  const oscId: unknown = snap.get('oscId')
  const partnershipId: unknown = snap.get('partnershipId')
  const registrationStatus: unknown = snap.get('registrationStatus')
  if (typeof oscId !== 'string' || typeof partnershipId !== 'string' || typeof registrationStatus !== 'string') return null
  return { oscId, partnershipId, registrationStatus }
}

/**
 * Deve ser chamada ANTES de qualquer escrita da transação do cadastro.
 * Retorna a decisão sem expor existência de parceria antes da autorização.
 * Autenticação do token/UID e validação estrita dos IDs cabem ao endpoint P03.
 */
export async function readRevenueCreationPrerequisites(
  tx: Transaction,
  db: Firestore,
  uid: string,
  oscId: string,
  partnershipId: string,
): Promise<RevenuePrerequisiteDecision> {
  const oscRef = db.doc(`oscs/${oscId}`)
  const actorRef = db.doc(`oscs/${oscId}/members/${uid}`)
  const partnershipRef = db.doc(`oscs/${oscId}/partnerships/${partnershipId}`)
  const originalRef = partnershipRef.collection('workPlans').doc(REVENUE_ORIGINAL_WORK_PLAN_ID)
  const [oscSnap, actorSnap, partnershipSnap, originalSnap] = await tx.getAll(
    oscRef, actorRef, partnershipRef, originalRef,
  )
  const context: AuthorizationContext = {
    uid,
    oscId,
    organization: organizationFacts(oscSnap, oscId),
    membership: membershipFacts(actorSnap, oscId, uid),
  }
  // A decisão de financial.edit é aplicada pelo domínio antes de revelar a parceria.
  const partnership = partnershipFacts(partnershipSnap, oscId)
  return decideRevenueCreation(
    context,
    partnership ? { instrument: partnership.instrument, administrativeStatus: partnership.administrativeStatus } : null,
    originalRevenuePlanFacts(originalSnap),
    partnershipId,
  )
}
