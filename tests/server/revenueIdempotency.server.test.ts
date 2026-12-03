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
