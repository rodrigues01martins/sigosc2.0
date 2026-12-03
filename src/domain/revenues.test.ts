import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateRevenueInput } from './revenues.ts'
const base = { categoryId:'public-transfer',amountCents:100,receivedOn:'2026-02-05' }
const period = {start:'2026-02-01',end:'2026-12-31'}
test('valor e categorias: receita monetária positiva e limites de R02-M01',()=>{
  assert.equal(validateRevenueInput(base,'2026-12-03',period).ok,true)
  for(const value of [0,-1,100_000_000_001,1.2,NaN,Infinity])
    assert.equal(validateRevenueInput({...base,amountCents:value},'2026-12-03',period).ok,false)
  assert.deepEqual(validateRevenueInput({...base,categoryId:'other'},'2026-12-03',period),{ok:false,fields:{description:'required'}})
})
test('exceções temporais exigem justificativa, sem mudar data original',()=>{
  assert.deepEqual(validateRevenueInput({...base,receivedOn:'2025-12-30'},'2026-12-03',period),{ok:false,fields:{exceptionJustification:'required'}})
  const yes=validateRevenueInput({...base,receivedOn:'2025-12-30',exceptionJustification:'Pagamento retroativo documentado'},'2026-12-03',period)
  assert.equal(yes.ok,true)
  if(yes.ok) assert.equal(yes.data.receivedOn,'2025-12-30')
  assert.deepEqual(validateRevenueInput({...base,receivedOn:'2027-01-01'},'2026-12-03',period).ok,false)
})
test('vínculos opcionais aceitam null e recusam referência sem serviço autoritativo',()=>{
  assert.equal(validateRevenueInput({...base,bankAccountId:null},'2026-12-03',period).ok,true)
  const no=validateRevenueInput({...base,bankAccountId:'account-1'},'2026-12-03',period)
  assert.equal(no.ok,false)
  if(!no.ok)assert.equal(no.fields.bankAccountId,'reference-unavailable')
})

// DEV-R02-M01-P01-C01
import { normalizedRevenueText, legacyRevenueTextV1, normalizeRevenuePayload, normalizeRevenuePayloadV1, validateRevenueSyntax } from './revenues.ts'
test('C01 AUD-M01-002: texto vazio ou só espaços → null após NFC+trim; other continua exigindo descrição',()=>{
  for(const raw of ['', '   ', '  ', '　']) assert.equal(normalizedRevenueText(raw),null)
  assert.equal(normalizedRevenueText('  Café '),'Café')
  const ok=validateRevenueInput({...base,description:'   '},'2026-12-03',period)
  assert.equal(ok.ok,true)
  if(ok.ok) assert.equal(ok.data.description,null)
  assert.deepEqual(validateRevenueInput({...base,categoryId:'other',description:'   '},'2026-12-03',period),{ok:false,fields:{description:'required'}})
  // Justificativa só com espaços dentro do período não é “não aplicável”: é ausente.
  assert.equal(validateRevenueInput({...base,exceptionJustification:'  '},'2026-12-03',period).ok,true)
  // Fora do período, justificativa só com espaços continua exigida.
  assert.deepEqual(validateRevenueInput({...base,receivedOn:'2025-12-30',exceptionJustification:'   '},'2026-12-03',period),{ok:false,fields:{exceptionJustification:'required'}})
})
test('C01 protocolo v1 congelado: reenvios legados continuam reproduzindo a normalização anterior',()=>{
  assert.equal(legacyRevenueTextV1('   '),'')
  assert.equal(normalizeRevenuePayloadV1({...base,description:'   '})?.description,'')
  assert.equal(normalizeRevenuePayload({...base,description:'   '})?.description,null)
  assert.equal(normalizeRevenuePayloadV1({...base,categoryId:'other',description:'  '}),null)
})
test('C01 AUD-M01-008: validação sintática independe do Plano (datas inválidas, futuras e históricas)',()=>{
  for(const d of ['2026-02-30','2026-13-01','26-01-01',20260101,null,'2026-1-1'])
    assert.deepEqual(validateRevenueSyntax({...base,receivedOn:d},'2026-12-03'),{ok:false,fields:{receivedOn:'invalid-date'}})
  assert.deepEqual(validateRevenueSyntax({...base,receivedOn:'2026-12-04'},'2026-12-03'),{ok:false,fields:{receivedOn:'in-future'}})
  assert.equal(validateRevenueSyntax({...base,receivedOn:'2026-12-03'},'2026-12-03').ok,true)
  assert.equal(validateRevenueSyntax({...base,receivedOn:'1990-01-01'},'2026-12-03').ok,true)
  assert.deepEqual(validateRevenueSyntax({...base,description:'linha\nquebrada'},'2026-12-03'),{ok:false,fields:{description:'invalid'}})
})
