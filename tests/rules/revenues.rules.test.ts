import { after, before, beforeEach, describe, test } from 'node:test'
import { assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { createTestEnvironment } from './setup.ts'
let env:RulesTestEnvironment
const base='oscs/oscA/partnerships/p1'
describe('R02-M01 — acesso financeiro somente pelo servidor',()=>{
  before(async()=>{env=await createTestEnvironment()})
  after(async()=>env.cleanup())
  beforeEach(async()=>{
    await env.clearFirestore()
    await env.withSecurityRulesDisabled(async admin=>{
      const db=admin.firestore()
      await db.doc('oscs/oscA').set({id:'oscA',registrationStatus:'active',commercialStatus:'active',administratorUid:'uid'})
      await db.doc('oscs/oscA/members/uid').set({uid:'uid',oscId:'oscA',status:'active',permissions:['financial.edit','financial.view']})
      await db.doc(base+'/revenues/rev1').set({schemaVersion:1,oscId:'oscA',partnershipId:'p1',amountCents:100})
      await db.doc(base+'/revenueRequests/rr1').set({operation:'revenue.create'})
      await db.doc('oscs/oscA/revenueEvents/event1').set({action:'revenue-created'})
      await db.doc(base+'/revenuePlanConferences/rpc1').set({schemaVersion:1,oscId:'oscA',partnershipId:'p1',status:'draft'})
    })
  })
  test('não libera leitura ou escrita diretas, inclusive com permissões financeiras',async()=>{
    const db=env.authenticatedContext('uid').firestore()
    await assertFails(db.doc(base+'/revenues/rev1').get())
    await assertFails(db.collection(base+'/revenues').get())
    await assertFails(db.doc(base+'/revenues/rev1').set({amountCents:999}))
    await assertFails(db.doc(base+'/revenues/rev1').update({amountCents:999}))
    await assertFails(db.doc(base+'/revenues/rev1').delete())
    await assertFails(db.doc(base+'/revenueRequests/rr1').get())
    await assertFails(db.doc('oscs/oscA/revenueEvents/event1').get())
  })
  test('sem acesso cruzado entre OSCs',async()=>{
    const db=env.authenticatedContext('uid').firestore()
    await assertFails(db.collection('oscs/oscB/partnerships/p2/revenues').get())
    await assertFails(db.collectionGroup('revenues').get())
  })
  test('C01: conferências administrativas somente pelo servidor, inclusive para o administrador',async()=>{
    // 'uid' é o administrador único da OSC A e possui permissões financeiras.
    const db=env.authenticatedContext('uid').firestore()
    await assertFails(db.doc(base+'/revenuePlanConferences/rpc1').get())
    await assertFails(db.collection(base+'/revenuePlanConferences').get())
    await assertFails(db.doc(base+'/revenuePlanConferences/rpc1').update({status:'finalized'}))
    await assertFails(db.doc(base+'/revenuePlanConferences/rpc2').set({status:'finalized'}))
    await assertFails(db.doc(base+'/revenuePlanConferences/rpc1').delete())
    await assertFails(db.collectionGroup('revenuePlanConferences').get())
    await assertFails(env.unauthenticatedContext().firestore().doc(base+'/revenuePlanConferences/rpc1').get())
    await assertFails(db.collection('oscs/oscB/partnerships/p2/revenuePlanConferences').get())
  })
})
