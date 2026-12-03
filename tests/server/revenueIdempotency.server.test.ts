import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalJson, sha256Hex, revenuePayloadDigest, revenueRequestKey, encodeRevenueCursor, decodeRevenueCursor, cursorFilterKey } from '../../api/_lib/revenueIdempotency.ts'
test('RFC 8785: ordem das propriedades e NFC normalizado preservam digest',()=>{
  const a = {receivedOn:'2026-02-01',amountCents:200,description:'Teste',categoryId:'other',
    exceptionJustification:null,planningLink:null,bankAccountId:null,receiptDocumentRef:null} as const
  const b = {bankAccountId:null,amountCents:200,categoryId:'other',description:'Teste',receiptDocumentRef:null,
    planningLink:null,receivedOn:'2026-02-01',exceptionJustification:null} as const
  assert.equal(canonicalJson(a),canonicalJson(b))
  assert.equal(revenuePayloadDigest(a),revenuePayloadDigest(b))
  assert.notEqual(revenuePayloadDigest({...a,amountCents:300}),revenuePayloadDigest(a))
  assert.equal(sha256Hex('abc'),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(revenueRequestKey('user','req-000001'),revenueRequestKey('user','req-000001'))
  assert.notEqual(revenueRequestKey('user','req-000001'),revenueRequestKey('user2','req-000001'))
})
test('cursor assinado: expiração, adulteração e filtro divergente são recusados',()=>{
  const secret='cursor-secret-value-32-bytes-minimum-test-only'
  const now=1780000000
  const cursor={v:1 as const,oscId:'osc1',partnershipId:'p1',filterKey:cursorFilterKey(null,null,null),
    receivedOn:'2026-02-01',revenueId:'rev1',expiresAt:now+900}
  const token=encodeRevenueCursor(cursor,secret)
  assert.deepEqual(decodeRevenueCursor(token,secret,now),cursor)
  assert.equal(decodeRevenueCursor(token,secret,now+901),null)
  assert.equal(decodeRevenueCursor(token+'x',secret,now),null)
  assert.equal(decodeRevenueCursor(token,'wrong-secret',now),null)
})

test('vetores SHA-256 fechados PREP-R02-05 (reprodução exata)',()=>{
  const sample={
    amountCents:25000000,bankAccountId:null,categoryId:'public-transfer' as const,
    description:'Repasse financeiro',exceptionJustification:null,planningLink:null,
    receiptDocumentRef:null,receivedOn:'2026-11-30',
  }
  assert.equal(revenuePayloadDigest(sample),'e32514bcc17db19326bacec9ed926e0f5a21e61812ac197310afa5bb6ea9d7da')
  assert.equal(revenuePayloadDigest({...sample,exceptionJustification:'Recebimento após encerramento do período de execução, conforme registro administrativo.'}),
    '3df23f4b3d85f80eb36e92f3a321ef0467a7a94de5fd101a32a8ac4fd5726201')
  assert.equal(revenueRequestKey('uid-001','req-000001'),
    'rr_ecdf23a2f5dfce3ee5be0367cdc640c7e23c81ae84267e4918803d997b7aa606')
})
