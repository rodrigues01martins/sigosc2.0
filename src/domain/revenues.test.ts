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
