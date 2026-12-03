/** /api/osc-revenue-plan-conferences — C01; API test/preview-only; serverDeps mantém produção bloqueada. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { prepareFirebaseAdminRuntime } from './_lib/esmInterop.ts'
import { MAX_BODY_BYTES } from './_lib/limits.ts'
type Request = IncomingMessage & { body?: unknown }
let modules: Promise<{
  service: typeof import('./_lib/revenuePlanConferencesService.ts').handleRevenuePlanConferencesRequest
  deps: typeof import('./_lib/serverDeps.ts').getServerDeps
}> | null = null
function load() {
  modules ??= prepareFirebaseAdminRuntime().then(async()=>{
    const [service, deps]=await Promise.all([import('./_lib/revenuePlanConferencesService.ts'),import('./_lib/serverDeps.ts')])
    return {service:service.handleRevenuePlanConferencesRequest,deps:deps.getServerDeps}
  })
  return modules
}
async function body(req: Request):Promise<string>{
  if(req.method!=='POST') return ''
  if(req.body!==undefined) {
    const raw=typeof req.body==='string'?req.body:Buffer.isBuffer(req.body)?req.body.toString('utf8'):JSON.stringify(req.body)
    return Buffer.byteLength(raw)>MAX_BODY_BYTES?'':raw
  }
  let size=0;const chunks:Buffer[]=[]
  for await(const part of req){
    const chunk=Buffer.isBuffer(part)?part:Buffer.from(part as string)
    size+=chunk.length
    if(size>MAX_BODY_BYTES) return ''
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}
export default async function handler(req:Request,res:ServerResponse):Promise<void>{
  let status=500;let payload:Record<string,unknown>={error:'internal'}
  try{
    const {service,deps}=await load()
    const query=new URL(req.url??'/','http://localhost').searchParams
    const result=await service({method:req.method,authorization:req.headers.authorization,query,rawBody:await body(req)},deps())
    status=result.status;payload=result.body
  }catch(e){
    const code=typeof e==='object'&&e!==null&&'code' in e?String(e.code):'unknown'
    console.error('[osc-revenue-plan-conferences] erro na entrada ('+code+')')
  }
  res.statusCode=status
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.end(JSON.stringify(payload))
}
