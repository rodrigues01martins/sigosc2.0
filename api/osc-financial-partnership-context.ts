/** /api/osc-financial-partnership-context — DEV-REC-E1 (somente GET); API test/preview-only; serverDeps mantém produção bloqueada. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { prepareFirebaseAdminRuntime } from './_lib/esmInterop.ts'
type Request = IncomingMessage
let modules: Promise<{
  service: typeof import('./_lib/financialPartnershipContextService.ts').handleFinancialPartnershipContextRequest
  deps: typeof import('./_lib/serverDeps.ts').getServerDeps
}> | null = null
function load() {
  modules ??= prepareFirebaseAdminRuntime().then(async()=>{
    const [service, deps]=await Promise.all([import('./_lib/financialPartnershipContextService.ts'),import('./_lib/serverDeps.ts')])
    return {service:service.handleFinancialPartnershipContextRequest,deps:deps.getServerDeps}
  })
  return modules
}
export default async function handler(req:Request,res:ServerResponse):Promise<void>{
  let status=500;let payload:Record<string,unknown>={error:'internal'}
  try{
    const {service,deps}=await load()
    const query=new URL(req.url??'/','http://localhost').searchParams
    const result=await service({method:req.method,authorization:req.headers.authorization,query,rawBody:''},deps())
    status=result.status;payload=result.body
  }catch(e){
    const code=typeof e==='object'&&e!==null&&'code' in e?String(e.code):'unknown'
    console.error('[osc-financial-partnership-context] erro na entrada ('+code+')')
  }
  res.statusCode=status
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.end(JSON.stringify(payload))
}
