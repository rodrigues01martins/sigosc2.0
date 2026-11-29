/**
 * INV-PREP-02C-C04 — Testes OFFLINE do modo de pré-verificação em `.github/workflows/inv-uxpt-01.yml`
 * (`node --test tests/inventory-preflight/auth-preflight-workflow.test.mjs`; requer as dependências do
 * projeto para ler YAML). Executa os scripts reais dos jobs `mode`, `guard` e `preflight-guard` com bash,
 * em repositórios Git temporários — sem GitHub, sem token, sem Google, sem Firestore.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const RAW = readFileSync(join(ROOT, '.github', 'workflows', 'inv-uxpt-01.yml'), 'utf8')
const WF = parseYaml(RAW)
const INVENTORY_TRIGGER = 'ops/inventory/trigger.txt'
const PREFLIGHT_TRIGGER = 'ops/inventory/auth-preflight-trigger.txt'
/**
 * Impressões dos jobs do inventário revisados em 2770034 (INV-PREP-02A); `guard` sem `needs`/`if`.
 * Desde a Opção A (correção de renomeação), a ÚNICA diferença permitida é `--no-renames` no `git diff`.
 */
const GUARD_FINGERPRINT = 'c273959c88ee1cc2579fb33896d6cadd0870cdf293464c19301e782c1d9e8230'
const INVENTORY_FINGERPRINT = '871ad735e232cc0be0481d7e2bfad29279b7b7d58e20c12a4edb424d287afc34'

const runs = (job) => WF.jobs[job].steps.filter((s) => s.run).map((s) => s.run)
const bash = (script, env, cwd) => spawnSync('bash', ['-c', script], { cwd, env: { PATH: process.env.PATH, HOME: tmpdir(), ...env }, encoding: 'utf8' })
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Teste Ficticio', '-c', 'user.email=teste@exemplo.invalid', ...args], { cwd, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}
/** Repositório fictício com uma base e um commit de disparo alterando `files`. */
function repoWith(files, { merge = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-git-'))
  git(dir, 'init', '-q', '-b', 'develop')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'base revisada')
  const base = git(dir, 'rev-parse', 'HEAD')
  if (merge) {
    git(dir, 'checkout', '-q', '-b', 'lateral')
    writeFileSync(join(dir, 'lateral.txt'), 'x\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'lateral')
    git(dir, 'checkout', '-q', 'develop')
  }
  for (const f of files) {
    mkdirSync(join(dir, dirname(f)), { recursive: true })
    writeFileSync(join(dir, f), 'disparo ficticio\n')
  }
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'disparo')
  if (merge) git(dir, 'merge', '-q', '--no-ff', '-m', 'merge', 'lateral')
  return { dir, base, sha: git(dir, 'rev-parse', 'HEAD') }
}
function modeOf(r) {
  const out = join(mkdtempSync(join(tmpdir(), 'preflight-out-')), 'output')
  writeFileSync(out, '')
  const res = bash(runs('mode')[0], { GITHUB_OUTPUT: out }, r.dir)
  return { status: res.status, mode: (readFileSync(out, 'utf8').match(/^mode=(\w+)$/m) ?? [])[1] ?? null }
}
const PREFLIGHT_CONTEXT_OK = {
  REPOSITORY: 'rodrigues01martins/sigosc2.0',
  REF: 'refs/heads/develop',
  EVENT: 'push',
  FORCED: 'false',
  PREFLIGHT_ENABLED: 'true',
  INVENTORY_ENABLED: 'false',
  PROJECT: 'sigorsc-testes',
  WIF_PROVIDER: 'projects/111111111111/locations/global/workloadIdentityPools/pool-ficticio/providers/provedor-ficticio',
  SERVICE_ACCOUNT: 'leitor-ficticio@sigorsc-testes.iam.gserviceaccount.com',
  APPROVED_BASE: 'a'.repeat(40),
}
const preflightContext = (change = {}) => bash(runs('preflight-guard')[0], { ...PREFLIGHT_CONTEXT_OK, ...change })
const preflightCommit = (r, approved = r.base) => bash(runs('preflight-guard')[1], { SHA: r.sha, APPROVED_BASE: approved }, r.dir)
const inventoryCommit = (r, approved = r.base) => bash(runs('guard')[1], { SHA: r.sha, APPROVED_BASE: approved }, r.dir)

test('C04-T01 — contexto e commit válidos de pré-verificação: guard aprovado', () => {
  assert.equal(preflightContext().status, 0)
  const r = repoWith([PREFLIGHT_TRIGGER])
  assert.deepEqual(modeOf(r), { status: 0, mode: 'preflight' })
  assert.equal(preflightCommit(r).status, 0)
})

test('C04-T02 — variável exclusiva desabilitada (ou inventário habilitado): bloqueada', () => {
  for (const change of [{ PREFLIGHT_ENABLED: '' }, { PREFLIGHT_ENABLED: 'false' }, { PREFLIGHT_ENABLED: 'TRUE' }, { INVENTORY_ENABLED: 'true' }]) {
    const r = preflightContext(change)
    assert.notEqual(r.status, 0, JSON.stringify(change))
    assert.match(r.stdout, /::error::/)
  }
})

test('C04-T03 — branch diferente de develop: bloqueada', () => {
  for (const REF of ['refs/heads/main', 'refs/heads/claude/outro', 'refs/tags/v1']) assert.notEqual(preflightContext({ REF }).status, 0, REF)
  assert.deepEqual(WF.on.push.branches, ['develop'])
})

test('C04-T04 — repositório, evento, projeto, provedor ou conta divergentes: bloqueada', () => {
  for (const change of [
    { REPOSITORY: 'terceiro/sigosc2.0' },
    { EVENT: 'pull_request' },
    { FORCED: 'true' },
    { PROJECT: 'sigosc-producao' },
    { WIF_PROVIDER: '' },
    { SERVICE_ACCOUNT: 'leitor@outro-projeto.iam.gserviceaccount.com' },
  ]) assert.notEqual(preflightContext(change).status, 0, JSON.stringify(change))
})

test('C04-T05 — commit-base divergente ou ausente: bloqueada (variável própria, não a do inventário)', () => {
  assert.notEqual(preflightContext({ APPROVED_BASE: '' }).status, 0)
  const r = repoWith([PREFLIGHT_TRIGGER])
  assert.notEqual(preflightCommit(r, 'b'.repeat(40)).status, 0)
  const guardRuns = JSON.stringify(WF.jobs['preflight-guard']) + JSON.stringify(WF.jobs['auth-preflight'])
  assert.ok(guardRuns.includes('INV_UXPT_AUTH_PREFLIGHT_APPROVED_BASE_SHA'))
  assert.ok(!guardRuns.includes('INV_UXPT_APPROVED_BASE_SHA'), 'a pré-verificação não usa a base do inventário')
  // Merge sobre a base: bloqueado.
  const m = repoWith([PREFLIGHT_TRIGGER], { merge: true })
  assert.notEqual(preflightCommit(m, git(m.dir, 'rev-parse', 'HEAD^1')).status, 0)
})

test('C04-T06 — commit com arquivos adicionais: nenhum modo e guard bloqueado', () => {
  for (const files of [[PREFLIGHT_TRIGGER, 'scripts/inventory/auth-preflight.mjs'], [PREFLIGHT_TRIGGER, '.github/workflows/inv-uxpt-01.yml'], [PREFLIGHT_TRIGGER, INVENTORY_TRIGGER]]) {
    const r = repoWith(files)
    const m = modeOf(r)
    assert.notEqual(m.status, 0, files.join(','))
    assert.equal(m.mode, null)
    assert.notEqual(preflightCommit(r).status, 0)
    assert.notEqual(inventoryCommit(r).status, 0)
  }
})

test('C04-T07 — disparo de pré-verificação nunca executa o inventário', () => {
  const r = repoWith([PREFLIGHT_TRIGGER])
  assert.equal(modeOf(r).mode, 'preflight')
  assert.equal(WF.jobs.guard.if, "needs.mode.outputs.mode == 'inventory'")
  assert.equal(WF.jobs.inventory.needs, 'guard')
  assert.equal(WF.jobs.inventory.if, undefined, 'sem always(): guard ignorado => inventário ignorado')
  // Segunda trava: mesmo que o guard rodasse, a validação do commit do inventário recusa este disparo.
  assert.notEqual(inventoryCommit(r).status, 0)
  // Terceira trava: a revalidação dentro do job de inventário exige trigger.txt.
  assert.ok(WF.jobs.inventory.steps.some((s) => (s.run ?? '').includes(`= "${INVENTORY_TRIGGER}" ]`)))
  // O job de pré-verificação não referencia o script nem o artefato do inventário.
  const preflightText = JSON.stringify(WF.jobs['auth-preflight']) + JSON.stringify(WF.jobs['preflight-guard'])
  assert.ok(!/uxpt-legacy-readonly|upload-artifact|scripts\/inventory\/\*\.test/.test(preflightText))
})

test('C04-T08 — disparo do inventário nunca executa a pré-verificação', () => {
  const r = repoWith([INVENTORY_TRIGGER])
  assert.equal(modeOf(r).mode, 'inventory')
  assert.equal(WF.jobs['preflight-guard'].if, "needs.mode.outputs.mode == 'preflight'")
  assert.equal(WF.jobs['auth-preflight'].needs, 'preflight-guard')
  assert.equal(WF.jobs['auth-preflight'].if, undefined)
  assert.notEqual(preflightCommit(r).status, 0)
  assert.ok(WF.jobs['auth-preflight'].steps.some((s) => (s.run ?? '').includes(`= "${PREFLIGHT_TRIGGER}" ]`)))
})

test('C04-T16 — nenhuma alteração de regras WIF/IAM: mesma action, mesmas entradas, sem token_format nem gcloud', () => {
  const code = RAW.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
  assert.ok(!/gcloud|workload-identity-pools|add-iam-policy-binding|set-iam-policy|attribute[-_]condition|credentials_json|token_format|secrets\./i.test(code))
  const authOf = (job) => WF.jobs[job].steps.find((s) => s.uses?.startsWith('google-github-actions/auth'))
  assert.equal(authOf('auth-preflight').uses, authOf('inventory').uses)
  assert.deepEqual(authOf('auth-preflight').with, authOf('inventory').with)
  assert.equal(authOf('auth-preflight').with.project_id, 'sigorsc-testes')
  // Mesmo arquivo de workflow: o workflow_ref aceito pelo provedor é preservado.
  assert.ok(existsWorkflow('inv-uxpt-01.yml'))
})
const existsWorkflow = (name) => readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8').length > 0

test('C04-T17 — regras do inventário preservadas: guard e inventory idênticos aos revisados', () => {
  const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex')
  const { needs, if: cond, ...guard } = WF.jobs.guard
  assert.equal(needs, 'mode')
  assert.equal(cond, "needs.mode.outputs.mode == 'inventory'")
  const withoutFix = (o) => JSON.parse(JSON.stringify(o).replaceAll('--no-renames ', ''))
  assert.equal(hash(withoutFix(guard)), GUARD_FINGERPRINT, 'passos do guard inalterados, salvo --no-renames')
  assert.equal(hash(withoutFix(WF.jobs.inventory)), INVENTORY_FINGERPRINT, 'job de inventário inalterado, salvo --no-renames')
  // A correção está presente em todas as comparações de arquivos do commit de disparo.
  for (const job of ['mode', 'guard', 'inventory', 'preflight-guard', 'auth-preflight']) {
    const text = JSON.stringify(WF.jobs[job])
    assert.ok(text.includes('git diff --name-only --no-renames HEAD^ HEAD'), job)
    assert.ok(!/git diff --name-only HEAD/.test(text), `${job}: sem comparação sujeita a renomeação`)
  }
  assert.deepEqual(WF.permissions, { contents: 'read' })
  assert.deepEqual(WF.concurrency, { group: 'inv-uxpt-01', 'cancel-in-progress': false })
})

test('C04-T18 — evento não autorizado ou disparo manual: bloqueado', () => {
  assert.deepEqual(Object.keys(WF.on), ['push'])
  assert.deepEqual(WF.on.push.paths, [INVENTORY_TRIGGER, PREFLIGHT_TRIGGER])
  assert.ok(!/workflow_dispatch|repository_dispatch|schedule|pull_request|workflow_call/.test(RAW.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')))
  for (const EVENT of ['workflow_dispatch', 'repository_dispatch', 'schedule']) assert.notEqual(preflightContext({ EVENT }).status, 0, EVENT)
  // Commit sem nenhum dos disparos (ex.: só código): modo inválido.
  assert.notEqual(modeOf(repoWith(['README2.md'])).status, 0)
})

test('C04-W — permissões: id-token somente nos jobs com ambiente protegido; pós-autenticação mínima', () => {
  for (const [name, job] of Object.entries(WF.jobs)) {
    const idToken = job.permissions?.['id-token'] === 'write'
    assert.equal(idToken, ['inventory', 'auth-preflight'].includes(name), name)
    if (idToken) assert.equal(job.environment, 'inv-uxpt-01', name)
    for (const s of job.steps) {
      if (s.uses) assert.match(s.uses, /@[0-9a-f]{40}$/)
      if (s.uses?.startsWith('actions/checkout')) assert.equal(s.with['persist-credentials'], false)
    }
  }
  const steps = WF.jobs['auth-preflight'].steps
  const authIndex = steps.findIndex((s) => s.uses?.startsWith('google-github-actions/auth'))
  const testIndex = steps.findIndex((s) => s.run === 'node --test tests/inventory-preflight/auth-preflight.test.mjs')
  assert.ok(testIndex >= 0 && testIndex < authIndex, 'testes offline antes da autenticação')
  const after = steps.slice(authIndex + 1).map((s) => s.run ?? '').join('\n')
  assert.equal((after.match(/\bnode\b/g) ?? []).length, 1)
  assert.ok(after.includes('node scripts/inventory/auth-preflight.mjs --out'))
  assert.ok(!/\b(npm|npx|curl|wget|gcloud|eval|source|bash -c)\b/.test(after))
  assert.ok(!steps.some((s) => s.uses?.startsWith('actions/upload-artifact')), 'sem artefato na pré-verificação')
})

/** Commit de disparo que RENOMEIA outro arquivo (pequeno) para o arquivo de disparo — apagando o original. */
function renameRepo(trigger) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-rename-'))
  git(dir, 'init', '-q', '-b', 'develop')
  mkdirSync(join(dir, 'scripts'), { recursive: true })
  writeFileSync(join(dir, 'scripts', 'pequeno-critico.json'), '{"protecao": true}\n')
  writeFileSync(join(dir, 'README.md'), 'base\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'base revisada')
  const base = git(dir, 'rev-parse', 'HEAD')
  mkdirSync(join(dir, 'ops', 'inventory'), { recursive: true })
  git(dir, 'mv', 'scripts/pequeno-critico.json', trigger)
  git(dir, 'commit', '-q', '-m', 'disparo por renomeacao')
  return { dir, base, sha: git(dir, 'rev-parse', 'HEAD') }
}

test('C04-T19 — disparo por RENOMEAÇÃO (apaga outro arquivo): recusado em todos os pontos e sem modo', () => {
  const p = renameRepo(PREFLIGHT_TRIGGER)
  assert.notEqual(modeOf(p).status, 0, 'mode: renomeação não é disparo válido')
  assert.notEqual(preflightCommit(p).status, 0, 'preflight-guard')
  assert.notEqual(bash(runs('auth-preflight')[0], { SHA: p.sha, APPROVED_BASE: p.base }, p.dir).status, 0, 'revalidação do auth-preflight')
  const i = renameRepo(INVENTORY_TRIGGER)
  assert.notEqual(modeOf(i).status, 0, 'mode (inventário)')
  assert.notEqual(inventoryCommit(i).status, 0, 'guard do inventário')
  assert.notEqual(bash(runs('inventory')[0], { SHA: i.sha, APPROVED_BASE: i.base }, i.dir).status, 0, 'revalidação do inventário')
  // Controle positivo: o mesmo repositório com o disparo criado normalmente continua aceito.
  const ok = repoWith([PREFLIGHT_TRIGGER])
  assert.equal(bash(runs('auth-preflight')[0], { SHA: ok.sha, APPROVED_BASE: ok.base }, ok.dir).status, 0)
})
