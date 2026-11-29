#!/usr/bin/env node
/**
 * INV-PREP-02C-C04 — PRÉ-VERIFICAÇÃO da autenticação federada GitHub → Google Cloud (sem dados).
 *
 * Executado SOMENTE pelo job `auth-preflight` de `.github/workflows/inv-uxpt-01.yml` (mesmo caminho do
 * inventário, para que o `workflow_ref` seja o aceito pelo provedor WIF), depois que
 * `google-github-actions/auth` (sem `token_format`) gera o arquivo de credencial federada.
 * Procedimento: `docs/uxpt/INV-PREP-02C-C04-preverificacao.md`.
 *
 * Comprova duas operações, com a biblioteca oficial `google-auth-library`:
 *   A. aceitação da identidade externa (troca do token OIDC do GitHub no Google STS);
 *   B. impersonação da conta de serviço (credencial temporária via IAM Credentials).
 * O sucesso exige um token de acesso EFETIVAMENTE obtido — nunca apenas o arquivo de credencial.
 *
 * NÃO faz: nenhuma chamada ao Firestore, Firebase, Resource Manager ou recurso de negócio; não imprime,
 * grava nem publica tokens, cabeçalhos, respostas ou mensagens de erro de bibliotecas (somente códigos
 * controlados). O token obtido é descartado imediatamente.
 *
 * Códigos de saída: 0 = autenticação comprovada (A e B PASS); 1 = alguma etapa FAIL;
 * 2 = indeterminado/não emitido; 3 = configuração recusada (nenhuma chamada feita).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const EXPECTED_PROJECT = 'sigorsc-testes'
/** Escopo mínimo coerente com o uso futuro (leitura do Firestore pelo inventário). Nenhuma chamada é feita com ele. */
export const SCOPES = Object.freeze(['https://www.googleapis.com/auth/datastore'])
export const STS_TOKEN_URL = 'https://sts.googleapis.com/v1/token'
const SERVICE_ACCOUNT_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@sigorsc-testes\.iam\.gserviceaccount\.com$/
const PROVIDER_PATTERN = /^projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/
const STEPS = Object.freeze(['stsExchange', 'serviceAccountImpersonation'])

// ------------------------------------------------------------------ configuração

/**
 * Valida o ambiente ANTES de qualquer chamada. Exige a credencial FEDERADA gerada pela action, para a
 * conta e o provedor configurados, com o emissor do próprio GitHub como fonte. Motivos sem valores.
 */
export function validatePreflightConfig(env, readFile = (p) => readFileSync(p, 'utf8')) {
  if (env.INV_UXPT_PROJECT !== EXPECTED_PROJECT) return { ok: false, reason: 'project-not-authorized' }
  for (const name of ['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'CLOUDSDK_CORE_PROJECT', 'CLOUDSDK_PROJECT', 'GCP_PROJECT']) {
    if (env[name] !== undefined && env[name] !== '' && env[name] !== EXPECTED_PROJECT) return { ok: false, reason: 'conflicting-project-variable' }
  }
  for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_EMULATOR_HUB']) if (env[name]) return { ok: false, reason: 'emulator-configured' }
  if (env.CLOUDSDK_AUTH_ACCESS_TOKEN || env.GOOGLE_OAUTH_ACCESS_TOKEN) return { ok: false, reason: 'unexpected-token-variable' }
  const serviceAccount = env.INV_UXPT_SERVICE_ACCOUNT
  if (!serviceAccount || !SERVICE_ACCOUNT_PATTERN.test(serviceAccount)) return { ok: false, reason: 'service-account-not-configured' }
  const provider = env.INV_UXPT_WIF_PROVIDER
  if (!provider || !PROVIDER_PATTERN.test(provider)) return { ok: false, reason: 'provider-not-configured' }
  const credentialsPath = env.GOOGLE_APPLICATION_CREDENTIALS
  if (!credentialsPath) return { ok: false, reason: 'federated-credential-missing' }
  let c
  try {
    c = JSON.parse(readFile(credentialsPath))
  } catch {
    return { ok: false, reason: 'federated-credential-unreadable' }
  }
  if (!c || typeof c !== 'object' || c.type !== 'external_account' || c.private_key || c.refresh_token || c.client_secret) return { ok: false, reason: 'credential-not-federated' }
  if (c.audience !== `//iam.googleapis.com/${provider}`) return { ok: false, reason: 'audience-mismatch' }
  if (c.token_url !== STS_TOKEN_URL) return { ok: false, reason: 'sts-endpoint-unexpected' }
  if (typeof c.service_account_impersonation_url !== 'string' || !c.service_account_impersonation_url.endsWith(`/serviceAccounts/${serviceAccount}:generateAccessToken`)) return { ok: false, reason: 'impersonation-mismatch' }
  let source
  try {
    source = new URL(c.credential_source?.url)
  } catch {
    return { ok: false, reason: 'subject-source-unexpected' }
  }
  if (source.protocol !== 'https:' || !source.hostname.endsWith('.actions.githubusercontent.com')) return { ok: false, reason: 'subject-source-unexpected' }
  return { ok: true, credentialsPath }
}

// ------------------------------------------------------------------ verificação

/** Classifica uma falha da biblioteca SOMENTE por host e status HTTP numérico (nunca pela mensagem). */
export function classifyFailure(error) {
  let host = ''
  try {
    host = new URL(error?.config?.url).hostname
  } catch {
    host = ''
  }
  const status = Number.isInteger(error?.response?.status) ? error.response.status : null
  const suffix = status === null ? '' : `-${status}`
  if (host === 'sts.googleapis.com') return { stsExchange: 'FAIL', serviceAccountImpersonation: 'NOT_VERIFIABLE', error: `sts-rejected${suffix}` }
  if (host === 'iamcredentials.googleapis.com') return { stsExchange: 'PASS', serviceAccountImpersonation: 'FAIL', error: `impersonation-rejected${suffix}` }
  if (host.endsWith('.actions.githubusercontent.com')) return { stsExchange: 'NOT_VERIFIABLE', serviceAccountImpersonation: 'NOT_VERIFIABLE', error: `github-oidc-unavailable${suffix}` }
  return { stsExchange: 'NOT_VERIFIABLE', serviceAccountImpersonation: 'NOT_VERIFIABLE', error: 'unknown' }
}

/**
 * Obtém efetivamente uma credencial temporária (STS + impersonação) e a descarta. `client` deve expor
 * apenas `getAccessToken()`; nenhum outro método é chamado. Devolve somente situações e código.
 */
export async function verifyFederatedAuthentication(client, now = new Date()) {
  let result
  try {
    result = await client.getAccessToken()
  } catch (error) {
    return classifyFailure(error)
  }
  const token = result && typeof result === 'object' ? result.token : null
  if (typeof token !== 'string' || token.length < 16) {
    // Arquivo de credencial sem token efetivamente emitido: nunca aprovado.
    return { stsExchange: 'NOT_VERIFIABLE', serviceAccountImpersonation: 'FAIL', error: 'token-not-issued' }
  }
  const expiry = client.credentials?.expiry_date
  if (expiry !== undefined && expiry !== null && !(Number.isFinite(expiry) && expiry > now.getTime())) {
    return { stsExchange: 'PASS', serviceAccountImpersonation: 'FAIL', error: 'token-expired' }
  }
  return { stsExchange: 'PASS', serviceAccountImpersonation: 'PASS', error: 'none' }
}

// ------------------------------------------------------------------ relatório

export function buildReport(outcome, now) {
  const steps = Object.fromEntries(STEPS.map((s) => [s, outcome ? outcome[s] : 'NOT_VERIFIABLE']))
  const proven = steps.stsExchange === 'PASS' && steps.serviceAccountImpersonation === 'PASS'
  const values = Object.values(steps)
  return {
    preflight: 'INV-PREP-02C-C04',
    generatedAt: now.toISOString(),
    result: proven ? 'PASS' : values.includes('FAIL') ? 'FAIL' : 'NOT_VERIFIABLE',
    authenticationProven: proven,
    firestoreAccessed: false,
    error: outcome ? outcome.error : 'unknown',
    steps,
  }
}

const ERROR_CODE = /^(none|unknown|token-not-issued|token-expired|(sts-rejected|impersonation-rejected|github-oidc-unavailable)(-[1-5][0-9]{2})?)$/
const VOCAB = new Set(['INV-PREP-02C-C04', 'PASS', 'FAIL', 'NOT_VERIFIABLE', 'preflight', 'generatedAt', 'result', 'authenticationProven', 'firestoreAccessed', 'error', 'steps', ...STEPS])

/** Lista de permissões do relatório + Markdown derivado + ausência de segredos (falha fechada). */
export function assertSafeReport(report, markdown, secrets) {
  const walk = (v, key) => {
    if (key !== null && !VOCAB.has(key)) throw new Error('report-unexpected-key')
    if (typeof v === 'boolean') return
    if (typeof v === 'string') {
      if (VOCAB.has(v) || (key === 'error' && ERROR_CODE.test(v)) || (key === 'generatedAt' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v))) return
      throw new Error('report-unexpected-text')
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) return Object.entries(v).forEach(([k, x]) => walk(x, k))
    throw new Error('report-unexpected-value')
  }
  walk(report, null)
  if (report.firestoreAccessed !== false) throw new Error('report-unexpected-value')
  if (markdown !== renderMarkdown(report)) throw new Error('report-markdown-mismatch')
  const text = `${JSON.stringify(report)}\n${markdown}`
  for (const s of secrets) if (typeof s === 'string' && s.length >= 8 && text.includes(s)) throw new Error('report-contains-secret')
  return true
}

export function renderMarkdown(r) {
  return [
    '# INV-PREP-02C-C04 — Pré-verificação da autenticação federada',
    '',
    `- Gerado em (UTC): ${r.generatedAt}`,
    `- Resultado: ${r.result}`,
    `- Autenticação comprovada: ${r.authenticationProven ? 'sim' : 'não'}`,
    `- Código: ${r.error}`,
    '- Firestore acessado: não',
    '',
    '| Etapa | Situação |',
    '| --- | --- |',
    `| Aceitação da identidade externa (STS) | ${r.steps.stsExchange} |`,
    `| Impersonação da conta de serviço | ${r.steps.serviceAccountImpersonation} |`,
  ].join('\n')
}

// ------------------------------------------------------------------ execução

/** Cliente real: somente `google-auth-library` com o arquivo federado validado e o escopo mínimo. */
async function createGoogleClient(credentialsPath) {
  const { GoogleAuth } = await import('google-auth-library')
  const auth = new GoogleAuth({ keyFilename: credentialsPath, scopes: [...SCOPES] })
  return auth.getClient()
}

const argValue = (argv, name) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export async function main(argv = process.argv.slice(2), env = process.env, deps = {}) {
  const readFile = deps.readFile ?? ((p) => readFileSync(p, 'utf8'))
  const createClient = deps.createClient ?? createGoogleClient
  const now = deps.now ?? new Date()
  const log = deps.log ?? ((line) => process.stdout.write(`${line}\n`))
  const config = validatePreflightConfig(env, readFile)
  if (!config.ok) {
    log(`[INV-PREP-02C-C04] execução recusada: ${config.reason}`)
    return 3
  }
  const out = argValue(argv, '--out')
  if (!out) {
    log('[INV-PREP-02C-C04] execução recusada: out-directory-missing')
    return 3
  }
  let outcome
  try {
    const client = await createClient(config.credentialsPath)
    outcome = await verifyFederatedAuthentication(client, now)
  } catch {
    outcome = { stsExchange: 'NOT_VERIFIABLE', serviceAccountImpersonation: 'NOT_VERIFIABLE', error: 'unknown' }
  }
  const report = buildReport(outcome, now)
  const markdown = renderMarkdown(report)
  assertSafeReport(report, markdown, [])
  const dir = resolve(out)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'auth-preflight.md'), `${markdown}\n`, { flag: 'wx' })
  writeFileSync(join(dir, 'auth-preflight.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' })
  log(markdown)
  return report.result === 'PASS' ? 0 : report.result === 'FAIL' ? 1 : 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    () => {
      process.stderr.write('[INV-PREP-02C-C04] falha: unknown\n')
      process.exit(2)
    },
  )
}
