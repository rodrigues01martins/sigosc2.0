/**
 * INV-PREP-02C-C04 — Testes OFFLINE do script de pré-verificação da autenticação federada
 * (`node --test tests/inventory-preflight/auth-preflight.test.mjs`).
 *
 * Somente módulos nativos, credenciais e clientes FICTÍCIOS: nenhuma rede, nenhum token real, nenhum
 * Google, nenhum Firestore. Também roda no job `auth-preflight`, antes da autenticação.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCOPES, STS_TOKEN_URL, assertSafeReport, buildReport, classifyFailure, main, renderMarkdown, validatePreflightConfig, verifyFederatedAuthentication } from '../../scripts/inventory/auth-preflight.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'inventory', 'auth-preflight.mjs')
const NOW = new Date('2026-11-29T12:00:00Z')
const PROVIDER = 'projects/111111111111/locations/global/workloadIdentityPools/pool-ficticio/providers/provedor-ficticio'
const SA = 'leitor-ficticio@sigorsc-testes.iam.gserviceaccount.com'
const REQUEST_TOKEN = 'TOKENdeSOLICITACAOficticioGITHUB-0123456789'
const ACCESS_TOKEN = 'ya29.TOKENdeACESSOficticio-NAOREAL-0123456789abcdef'
const FEDERATED = {
  type: 'external_account',
  audience: `//iam.googleapis.com/${PROVIDER}`,
  subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
  token_url: STS_TOKEN_URL,
  credential_source: { url: 'https://pipelines-ficticio.actions.githubusercontent.com/token?api-version=2.0', headers: { Authorization: `Bearer ${REQUEST_TOKEN}` }, format: { type: 'json', subject_token_field_name: 'value' } },
  service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:generateAccessToken`,
}
const ENV = { INV_UXPT_PROJECT: 'sigorsc-testes', INV_UXPT_SERVICE_ACCOUNT: SA, INV_UXPT_WIF_PROVIDER: PROVIDER, GOOGLE_APPLICATION_CREDENTIALS: '/ficticio/gha-creds.json', GOOGLE_CLOUD_PROJECT: 'sigorsc-testes' }
const reader = (obj) => () => JSON.stringify(obj)

/** Cliente fictício: registra TODO acesso a propriedades; só `getAccessToken` e `credentials` são esperados. */
function fakeClient(behavior) {
  const accessed = []
  const target = {
    credentials: behavior.credentials ?? { expiry_date: NOW.getTime() + 3600_000 },
    async getAccessToken() {
      if (behavior.error) throw behavior.error
      return 'result' in behavior ? behavior.result : { token: ACCESS_TOKEN }
    },
  }
  const proxy = new Proxy(target, { get(t, k) { accessed.push(String(k)); return t[k] } })
  return { client: proxy, accessed }
}
const gaxiosError = (url, status, message = `Error code invalid_grant: detalhe com ${REQUEST_TOKEN} e ${ACCESS_TOKEN}`) => Object.assign(new Error(message), { config: { url, headers: { Authorization: `Bearer ${REQUEST_TOKEN}` } }, response: { status, data: { error_description: message } } })

async function runMain(env, behavior, credentials = FEDERATED) {
  const out = join(mkdtempSync(join(tmpdir(), 'preflight-')), 'out')
  const logs = []
  let created = 0
  const fake = fakeClient(behavior)
  const code = await main(['--out', out], env, { readFile: reader(credentials), now: NOW, log: (l) => logs.push(String(l)), createClient: async () => (created++, fake.client) })
  const files = existsSync(out) ? Object.fromEntries(readdirSync(out).map((f) => [f, readFileSync(join(out, f), 'utf8')])) : {}
  return { code, logs, files, created, accessed: fake.accessed }
}

test('C04-T09 — credencial federada fictícia válida: STS e impersonação PASS, autenticação comprovada', async () => {
  const { code, files, accessed } = await runMain(ENV, {})
  assert.equal(code, 0)
  const r = JSON.parse(files['auth-preflight.json'])
  assert.deepEqual(r.steps, { stsExchange: 'PASS', serviceAccountImpersonation: 'PASS' })
  assert.equal(r.authenticationProven, true)
  assert.equal(r.firestoreAccessed, false)
  assert.ok(accessed.includes('getAccessToken'), 'o token é efetivamente solicitado')
  assert.deepEqual(SCOPES, ['https://www.googleapis.com/auth/datastore'])
})

test('C04-T10 — falha fictícia no STS: stsExchange FAIL, impersonação não verificável, código 1', async () => {
  const { code, files } = await runMain(ENV, { error: gaxiosError(STS_TOKEN_URL, 400) })
  assert.equal(code, 1)
  const r = JSON.parse(files['auth-preflight.json'])
  assert.deepEqual([r.steps.stsExchange, r.steps.serviceAccountImpersonation, r.error, r.authenticationProven], ['FAIL', 'NOT_VERIFIABLE', 'sts-rejected-400', false])
})

test('C04-T11 — falha fictícia na impersonação: STS PASS, impersonação FAIL, código 1', async () => {
  const { code, files } = await runMain(ENV, { error: gaxiosError(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:generateAccessToken`, 403) })
  assert.equal(code, 1)
  const r = JSON.parse(files['auth-preflight.json'])
  assert.deepEqual([r.steps.stsExchange, r.steps.serviceAccountImpersonation, r.error], ['PASS', 'FAIL', 'impersonation-rejected-403'])
  // Falha ao obter o token OIDC do GitHub e erro desconhecido: indeterminado (código 2), nunca aprovado.
  for (const [error, code2] of [[gaxiosError('https://pipelines-ficticio.actions.githubusercontent.com/token', 500), 'github-oidc-unavailable-500'], [new Error('qualquer'), 'unknown']]) {
    const res = await runMain(ENV, { error })
    assert.equal(res.code, 2)
    assert.equal(JSON.parse(res.files['auth-preflight.json']).error, code2)
  }
})

test('C04-T12 — somente arquivo de credencial, sem token emitido: nunca aprovado', async () => {
  for (const result of [{ token: null }, { token: '' }, { token: 'curto' }, {}, null, { token: 123 }]) {
    const { code, files } = await runMain(ENV, { result })
    assert.equal(code, 1, JSON.stringify(result))
    const r = JSON.parse(files['auth-preflight.json'])
    assert.equal(r.authenticationProven, false)
    assert.equal(r.error, 'token-not-issued')
  }
  const expired = await runMain(ENV, { credentials: { expiry_date: NOW.getTime() - 1 } })
  assert.equal(expired.code, 1)
  assert.equal(JSON.parse(expired.files['auth-preflight.json']).error, 'token-expired')
  // Falha ao criar o cliente: indeterminado, sem aprovação.
  const out = join(mkdtempSync(join(tmpdir(), 'preflight-')), 'out')
  assert.equal(await main(['--out', out], ENV, { readFile: reader(FEDERATED), now: NOW, log: () => {}, createClient: async () => { throw new Error('x') } }), 2)
})

test('C04-T13 — credencial permanente, inesperada ou fora do escopo: recusada antes de qualquer chamada', async () => {
  const cases = [
    [ENV, { type: 'service_account', private_key: '-----BEGIN PRIVATE KEY-----FICTICIA' }, 'credential-not-federated'],
    [ENV, { type: 'authorized_user', refresh_token: 'x' }, 'credential-not-federated'],
    [ENV, { ...FEDERATED, private_key: 'x' }, 'credential-not-federated'],
    [ENV, { ...FEDERATED, audience: '//iam.googleapis.com/projects/2/locations/global/workloadIdentityPools/outro/providers/outro' }, 'audience-mismatch'],
    [ENV, { ...FEDERATED, token_url: 'https://sts.exemplo.invalid/v1/token' }, 'sts-endpoint-unexpected'],
    [ENV, { ...FEDERATED, service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/outra@sigorsc-testes.iam.gserviceaccount.com:generateAccessToken' }, 'impersonation-mismatch'],
    [ENV, { ...FEDERATED, credential_source: { file: '/tmp/token' } }, 'subject-source-unexpected'],
    [ENV, { ...FEDERATED, credential_source: { url: 'https://atacante.exemplo.invalid/token' } }, 'subject-source-unexpected'],
    [{ ...ENV, INV_UXPT_PROJECT: 'sigosc-producao' }, FEDERATED, 'project-not-authorized'],
    [{ ...ENV, GCLOUD_PROJECT: 'outro' }, FEDERATED, 'conflicting-project-variable'],
    [{ ...ENV, CLOUDSDK_AUTH_ACCESS_TOKEN: 'x' }, FEDERATED, 'unexpected-token-variable'],
    [{ ...ENV, FIRESTORE_EMULATOR_HOST: 'localhost:8080' }, FEDERATED, 'emulator-configured'],
    [{ ...ENV, INV_UXPT_SERVICE_ACCOUNT: 'leitor@outro.iam.gserviceaccount.com' }, FEDERATED, 'service-account-not-configured'],
    [{ ...ENV, INV_UXPT_WIF_PROVIDER: undefined }, FEDERATED, 'provider-not-configured'],
    [{ ...ENV, GOOGLE_APPLICATION_CREDENTIALS: undefined }, FEDERATED, 'federated-credential-missing'],
  ]
  for (const [env, creds, reason] of cases) {
    assert.equal(validatePreflightConfig(env, reader(creds)).reason, reason)
    const r = await runMain(env, {}, creds)
    assert.equal(r.code, 3, reason)
    assert.equal(r.created, 0, `${reason}: nenhum cliente criado, nenhuma chamada`)
    assert.deepEqual(r.files, {})
  }
  assert.deepEqual(validatePreflightConfig(ENV, reader(FEDERATED)), { ok: true, credentialsPath: '/ficticio/gha-creds.json' })
})

test('C04-T14 — ausência de vazamento: tokens, cabeçalhos, URLs e mensagens de erro nunca saem', async () => {
  const secrets = [ACCESS_TOKEN, REQUEST_TOKEN, 'Bearer', 'Authorization', 'invalid_grant', 'detalhe com', FEDERATED.credential_source.url, SA, PROVIDER]
  for (const behavior of [{}, { error: gaxiosError(STS_TOKEN_URL, 400) }, { error: gaxiosError('https://iamcredentials.googleapis.com/v1/x', 403) }, { error: new Error(`falha com ${ACCESS_TOKEN}`) }]) {
    const { logs, files } = await runMain(ENV, behavior)
    const everything = [...logs, ...Object.values(files)].join('\n')
    for (const s of secrets) assert.ok(!everything.includes(s), 'nenhum segredo ou valor sensível na saída')
  }
  const report = buildReport({ stsExchange: 'PASS', serviceAccountImpersonation: 'PASS', error: 'none' }, NOW)
  const md = renderMarkdown(report)
  assert.ok(assertSafeReport(report, md, [ACCESS_TOKEN]))
  assert.throws(() => assertSafeReport({ ...report, error: ACCESS_TOKEN }, md, []), /report-unexpected-text/)
  assert.throws(() => assertSafeReport({ ...report, firestoreAccessed: true }, renderMarkdown({ ...report, firestoreAccessed: true }), []), /report-unexpected-value/)
  assert.throws(() => assertSafeReport(report, `${md}\n${ACCESS_TOKEN}`, []), /report-markdown-mismatch/)
  // Classificação apenas por host e status numérico.
  assert.deepEqual(classifyFailure({ config: { url: 'nao-e-url' }, message: ACCESS_TOKEN }), { stsExchange: 'NOT_VERIFIABLE', serviceAccountImpersonation: 'NOT_VERIFIABLE', error: 'unknown' })
})

test('C04-T15 — nenhuma chamada ao Firestore ou a outro recurso: só getAccessToken, só google-auth-library', async () => {
  const { accessed } = await runMain(ENV, {})
  // `then` é a sonda do protocolo de Promises (await sobre o cliente devolvido), não uma chamada do script.
  assert.deepEqual([...new Set(accessed)].filter((k) => k !== 'then').sort(), ['credentials', 'getAccessToken'])
  const res = await verifyFederatedAuthentication(fakeClient({}).client, NOW)
  assert.equal(res.error, 'none')
  const code = readFileSync(SCRIPT, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
  // Padrões de ACESSO (módulos, endpoints e métodos); nomes de variáveis recusadas, como FIRESTORE_EMULATOR_HOST, não são acesso.
  assert.ok(!/firestore\.googleapis|firebase[a-z]*\.googleapis|firebase-admin|@google-cloud\/|getFirestore|\.collection\(|\.doc\(|resourcemanager|storage\.googleapis|datastore\.googleapis|reader\.mjs|uxpt-legacy-readonly|runInventory/i.test(code), 'sem Firestore, Firebase ou inventário')
  const imports = [...code.matchAll(/import\(?\s*['"]([^'"]+)['"]/g), ...code.matchAll(/from ['"]([^'"]+)['"]/g)].map((m) => m[1])
  assert.ok(imports.every((m) => m.startsWith('node:') || m === 'google-auth-library'), `importações permitidas: ${imports.join(', ')}`)
  assert.ok(!/\bfetch\(|getRequestHeaders|\.request\(|getIdTokenClient|fetchIdToken/.test(code), 'nenhuma requisição além da obtenção do token')
  assert.equal((code.match(/getAccessToken\(\)/g) ?? []).length, 1)
  assert.ok(!/log\([^)]*\b(token|result|error|c\b|credentials)\b/.test(code), 'token, resposta, erro e credencial nunca vão para o registro')
})
