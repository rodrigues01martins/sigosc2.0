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

// DEV-R02-M01-P01-C01 — protocolo v2 (AUD-M01-002). Os vetores v1 acima permanecem inalterados.
import { createHash } from 'node:crypto'
import { revenuePayloadDigestV2, conferenceIdFor, REVENUE_PAYLOAD_PROTOCOL } from '../../api/_lib/revenueIdempotency.ts'
test('C01 vetores v2 fechados, domínio distinto do v1 e reprodução independente',()=>{
  const sample={
    amountCents:25000000,bankAccountId:null,categoryId:'public-transfer' as const,
    description:'Repasse financeiro',exceptionJustification:null,planningLink:null,
    receiptDocumentRef:null,receivedOn:'2026-11-30',
  }
  assert.equal(REVENUE_PAYLOAD_PROTOCOL,2)
  assert.equal(revenuePayloadDigest(sample),'e32514bcc17db19326bacec9ed926e0f5a21e61812ac197310afa5bb6ea9d7da')
  assert.equal(revenuePayloadDigestV2(sample),'6e36c09ceeb15de5071752e8074db7b5e6c13d2e7cb7c44a87c1a03c93941b49')
  assert.equal(revenuePayloadDigestV2({...sample,description:null}),'fa5feae511ef1e5e7fc5fe50bdf36aedb39df636d05f63d00227b54874d3e579')
  // Digest v1 de texto só com espaços (gravado antes do C01 como '') continua reprodutível.
  assert.equal(revenuePayloadDigest({...sample,description:''}),'5d5e4343c545f7d88d100043dbbde3bce92376dcf7313eb878d63ef7e1cd90b2')
  const independent=createHash('sha256').update('SIGOSC:R02-M01-C01:revenue-create:payload:v2\n'+
    '{"amountCents":25000000,"bankAccountId":null,"categoryId":"public-transfer","description":"Repasse financeiro","exceptionJustification":null,"planningLink":null,"receiptDocumentRef":null,"receivedOn":"2026-11-30"}','utf8').digest('hex')
  assert.equal(revenuePayloadDigestV2(sample),independent)
  assert.notEqual(revenuePayloadDigestV2(sample),revenuePayloadDigest(sample))
  assert.equal(conferenceIdFor('uid-001','req-000001'),'rpc_57f3bda292f713f99b3c29fc8499269510a95a7b68041cbda0e797f7788046c2')
  assert.notEqual(conferenceIdFor('uid-001','req-000001'),conferenceIdFor('uid-002','req-000001'))
})
