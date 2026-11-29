# INV-PREP-02C-C04 — Pré-verificação da autenticação federada GitHub → Google Cloud

| Item | Valor |
| --- | --- |
| Decisão | DEC-INV-PREP-02C-C04 — alternativa A |
| Situação | **Preparado e testado offline. O TESTE REAL AINDA NÃO OCORREU.** Nenhum disparo, nenhum token, nenhuma chamada ao Google |
| Workflow | `.github/workflows/inv-uxpt-01.yml` (mesmo arquivo do inventário) |
| Script | `scripts/inventory/auth-preflight.mjs` |
| Testes | `tests/inventory-preflight/auth-preflight.test.mjs` e `tests/inventory-preflight/auth-preflight-workflow.test.mjs` |
| Projeto / conta | `sigorsc-testes` / `inv-uxpt-01-reader@sigorsc-testes.iam.gserviceaccount.com` |
| Provedor WIF | `projects/16535835051/locations/global/workloadIdentityPools/github-inv-uxpt/providers/sigosc-develop` |

## 1. Objetivo

Comprovar, sem ler nenhum dado, as duas operações de que o inventário depende:
- **A. Aceitação da identidade externa:** o Google STS troca o token OIDC do GitHub pelo provedor WIF existente.
- **B. Impersonação da conta de serviço:** a identidade federada obtém uma credencial temporária de `inv-uxpt-01-reader`.

O diagnóstico OIDC já mostrou 13 PASS nas declarações (execução 46198870418, tentativa 3), e o principal IAM foi trocado pelo de identidade imutável. Ainda falta provar a **aceitação efetiva** pelo Google, e é isso que esta pré-verificação fará quando autorizada.

## 2. Por que o mesmo arquivo de workflow

A condição do provedor WIF exige:

`workflow_ref == rodrigues01martins/sigosc2.0/.github/workflows/inv-uxpt-01.yml@refs/heads/develop`

Um workflow com outro nome produziria outro `workflow_ref` e seria recusado. Testá-lo exigiria **ampliar** a condição WIF, o que está proibido. Por isso a pré-verificação está no mesmo arquivo, com o mesmo ambiente (`inv-uxpt-01`), o mesmo evento (`push`) e o mesmo branch (`develop`): o token terá exatamente a identidade que o inventário usará.

## 3. Separação entre pré-verificação e inventário

```
push em develop → job "mode" (sem credenciais) classifica o commit de disparo:
  somente ops/inventory/trigger.txt               → mode=inventory  → guard → inventory          (inalterados)
  somente ops/inventory/auth-preflight-trigger.txt → mode=preflight  → preflight-guard → auth-preflight
  qualquer outra combinação                        → falha, nenhum job seguinte
```

Travas que impedem o inventário de rodar num disparo de pré-verificação; todas são independentes:

| # | Trava |
| --- | --- |
| 1 | `guard` só roda com `needs.mode.outputs.mode == 'inventory'`, e `inventory` depende de `guard` sem `always()`: com `guard` ignorado, `inventory` é ignorado |
| 2 | A validação do commit no `guard` exige que o disparo altere **somente** `ops/inventory/trigger.txt` |
| 3 | A revalidação dentro do job `inventory` exige o mesmo arquivo |
| 4 | O inventário continua bloqueado por `INV_UXPT_ENABLED=false` |

A recíproca é simétrica: `preflight-guard` só roda com `mode == 'preflight'`, exige somente o disparo da pré-verificação, e `auth-preflight` depende dele.

Não há caminho de fallback: uma falha na pré-verificação nunca leva ao inventário. Os passos de `guard` e de `inventory` são idênticos aos revisados em `2770034`, **salvo** a correção `--no-renames` da seção 15, conferido por impressão SHA-256 no teste C04-T17. No `guard`, além disso, entram só a dependência `needs: mode` e a condição de modo.

## 4. Controles de segurança

- **Permissões:** `contents: read` em tudo; `id-token: write` só em `inventory` e `auth-preflight`, ambos no ambiente protegido `inv-uxpt-01`, que exige aprovação humana.
- **`preflight-guard`:**
  - repositório, `refs/heads/develop`, `push` não forçado;
  - `INV_UXPT_AUTH_PREFLIGHT_ENABLED=true`;
  - **`INV_UXPT_ENABLED` diferente de `true`**, para que inventário e pré-verificação nunca estejam habilitados ao mesmo tempo;
  - projeto `sigorsc-testes`, formato do provedor e da conta;
  - base própria `INV_UXPT_AUTH_PREFLIGHT_APPROVED_BASE_SHA`;
  - commit com um pai, igual à base, alterando somente o disparo, que precisa ser arquivo comum de até 1 KB.
- **`auth-preflight`:**
  - revalida o commit;
  - `npm ci --ignore-scripts`;
  - testes offline **antes** da autenticação;
  - `google-github-actions/auth` (mesmo SHA e mesmas entradas do inventário, **sem `token_format`**: a action só gera o arquivo de credencial e não chama o Google);
  - executa o script e, em seguida, só o resumo e o resultado. Não publica artefato.
- **Script:** recusa antes de qualquer chamada se a credencial não for `external_account` ou se:
  - o público não for o do provedor configurado;
  - `token_url` não for `https://sts.googleapis.com/v1/token`;
  - a impersonação não for da conta configurada;
  - a fonte do token não for um host `*.actions.githubusercontent.com`;
  - houver chave ou `refresh_token`, variáveis de token, emulador ou projeto divergente.
- **Saída:** somente situações (PASS/FAIL/NOT_VERIFIABLE), código controlado e `authenticationProven`, sob lista de permissões. As falhas são classificadas só por host e status HTTP numérico; nunca há mensagens de biblioteca, URLs com parâmetros, tokens ou cabeçalhos.

## 5. Variáveis administrativas propostas

| Variável | Valor na preparação | Uso |
| --- | --- | --- |
| `INV_UXPT_AUTH_PREFLIGHT_ENABLED` | Ausente ou `false` | Habilitação **exclusiva** da pré-verificação |
| `INV_UXPT_AUTH_PREFLIGHT_APPROVED_BASE_SHA` | Ausente | Commit revisado da pré-verificação (variável própria; **não** usa `INV_UXPT_APPROVED_BASE_SHA`) |
| `INV_UXPT_PROJECT`, `INV_UXPT_WIF_PROVIDER`, `INV_UXPT_SERVICE_ACCOUNT` | Existentes | Configuração da identidade, compartilhada: são dados, não autorização |
| `INV_UXPT_ENABLED` | **`false`** | Deve permanecer `false`; a pré-verificação recusa executar se estiver `true` |

## 6. Arquivo exclusivo de disparo

`ops/inventory/auth-preflight-trigger.txt`. **Não existe** e não foi criado nesta preparação. É distinto de `ops/inventory/trigger.txt`, do inventário, e de `ops/inventory/oidc-diagnostic-trigger.txt`, do diagnóstico.

## 7. Operações Google autorizáveis na execução futura

| Operação | Mecanismo |
| --- | --- |
| Obtenção do token OIDC do GitHub, com o público do provedor | Pela biblioteca, a partir do arquivo gerado pela action |
| Troca no Google STS | `sts.googleapis.com/v1/token` |
| `generateAccessToken` da conta `inv-uxpt-01-reader` | IAM Credentials, com o escopo mínimo `https://www.googleapis.com/auth/datastore` |

Tudo isso ocorre por meio de **uma** chamada a `getAccessToken()` da `google-auth-library`. O token resultante é verificado (texto não vazio e validade futura) e **descartado** sem uso.

## 8. Operações proibidas

- Qualquer leitura ou escrita no Firestore ou no Firebase.
- Cloud Resource Manager, Storage e demais APIs de negócio.
- `tokeninfo` ou envio do token a qualquer serviço.
- `token_format` na action.
- Chaves JSON e alterações de IAM, WIF ou variáveis pelo workflow.
- Publicar artefatos e imprimir credenciais.

## 9. Critérios para aprovar o teste

| Resultado | Condição |
| --- | --- |
| **PASS** (código 0) | `stsExchange = PASS` **e** `serviceAccountImpersonation = PASS`, ou seja, `authenticationProven = true` |
| **FAIL** (código 1) | STS recusado (`sts-rejected-<status>`), impersonação recusada (`impersonation-rejected-<status>`), token não emitido (`token-not-issued`) ou expirado |
| **NOT_VERIFIABLE** (código 2) | Falha ao obter o token OIDC do GitHub (`github-oidc-unavailable-<status>`) ou falha não classificada (`unknown`) |

Configuração recusada dá código 3, sem nenhuma chamada. **Um arquivo de credencial sem token emitido nunca é aprovado.**

## 10. Testes offline

```bash
node --test tests/inventory-preflight/auth-preflight.test.mjs
```

```bash
node --test tests/inventory-preflight/auth-preflight-workflow.test.mjs
```

```bash
node --test scripts/inventory/*.test.mjs
```

Os testes C04-T01..T18 e C04-W cobrem: guard válido, variável desabilitada, branch, repositório, evento, base, arquivos adicionais, isolamento nos dois sentidos, sucesso, falhas de STS e de impersonação, arquivo sem token, credenciais permanentes ou inesperadas, ausência de vazamento, ausência de Firestore, ausência de alteração de regras WIF, preservação do inventário e eventos não autorizados.

Os testes de workflow executam os scripts reais dos jobs `mode`, `guard` e `preflight-guard` em repositórios Git temporários. Uma revisão adversarial por mutação confirmou que cada uma destas quebras é detectada:
- retirar a condição de modo do `guard`;
- desligar `auth-preflight` do `preflight-guard`;
- remover a checagem do arquivo de disparo;
- trocar a base pela do inventário.

## 11. Procedimento futuro de execução (somente com autorização expressa)

1. Homologar este incremento e autorizar o commit dos arquivos, que gera o SHA revisado `B`.
2. Confirmar `INV_UXPT_ENABLED=false` e `INV_UXPT_OIDC_DIAG_ENABLED=false`.
3. Criar as variáveis `INV_UXPT_AUTH_PREFLIGHT_APPROVED_BASE_SHA = B` e, por último, `INV_UXPT_AUTH_PREFLIGHT_ENABLED = true`.
4. Fazer **um único** commit sobre `B`, contendo **somente** `ops/inventory/auth-preflight-trigger.txt` (texto curto, sem dados pessoais), e enviá-lo ao `develop` sem `--force`.
5. Acompanhar os jobs `mode` (deve indicar `preflight`; `guard` e `inventory` devem aparecer como **ignorados**) e `preflight-guard`.
6. O revisor confere que o job que pede aprovação é **"Pre-verificacao da autenticacao federada (sem dados)"** e aprova.
7. Ler o resumo, que traz só situações e código.

## 12. Desabilitação

Logo após a execução, mesmo em caso de falha ou cancelamento:
- `INV_UXPT_AUTH_PREFLIGHT_ENABLED = false`;
- manter `INV_UXPT_ENABLED = false`.

O arquivo de disparo e o modo de pré-verificação podem ser removidos depois, em commit próprio e autorizado.

## 13. Riscos residuais

- **Mesma identidade do inventário:** o job autenticado poderia, em tese, ler o Firestore. A garantia de que não lê vem do código revisado e travado pela base, dos testes estáticos, da ausência de qualquer importação de Firestore e da aprovação humana. O IAM **não** distingue os dois modos.
- **Ambiente compartilhado:** o revisor precisa conferir **qual** job está aprovando.
- **Dependência transitiva:** `google-auth-library` 9.15.1 não é dependência direta do `package.json`; vem fixada pelo lockfile. Uma mudança no lockfile exige nova revisão.
- **Host da fonte OIDC:** o script exige `*.actions.githubusercontent.com`. Se o GitHub usar outro domínio, a execução será **recusada** (falha segura, sem aprovação indevida) e o critério terá de ser revisto.
- **Repositório público:** os registros são públicos; por isso o relatório contém só situações.
- O registro de depuração do Actions, se ativado manualmente, deve ficar **desligado** na execução.

## 14. Condições para autorizar depois o inventário

1. Pré-verificação real com **PASS** (STS e impersonação), registrada como evidência.
2. `INV_UXPT_AUTH_PREFLIGHT_ENABLED` de volta a `false`.
3. Decisão sobre a publicação do artefato agregado do inventário num repositório público.
4. Nova base revisada para o inventário (`INV_UXPT_APPROVED_BASE_SHA`) e autorização expressa do INV-UXPT-01.

## 15. Correção: disparo por renomeação (Opção A, INV-PREP-02C-C04-COMMIT)

**Achado da revisão adversarial.** `git diff --name-only HEAD^ HEAD`, com a detecção de renomeação ligada por padrão no Git, lista **só o destino** de uma renomeação. Um commit `git mv <arquivo> ops/inventory/<disparo>.txt` aparecia como "somente o disparo", embora **apagasse** o arquivo original, limitado a arquivos de até 1 KB pela checagem de tamanho. Com os scripts reais, o commit era aceito em sete pontos:

| Workflow | Pontos |
| --- | --- |
| `inv-uxpt-01.yml` | `mode`, `guard`, revalidação do `inventory`, `preflight-guard`, revalidação do `auth-preflight` |
| `inv-uxpt-oidc-diagnostic.yml` | `guard`, revalidação do `oidc-claims` |

**Correção.** Nos sete pontos, a comparação passou a ser `git diff --name-only --no-renames HEAD^ HEAD`: a renomeação aparece como "disparo + arquivo apagado" e é recusada. Nenhuma outra linha dos jobs já revisados mudou; o teste C04-T17 confere as impressões de `2770034` desconsiderando apenas `--no-renames`.

**Testes acrescentados:** C04-T19 (todos os pontos de `inv-uxpt-01.yml` e o job `mode`), INV-T30 (`guard` do inventário) e OIDC-W06 (`guard` e revalidação do diagnóstico), além do INV-T13, que passou a exigir a forma corrigida. A verificação por mutação confirmou que, sem `--no-renames`, falham INV-T13, INV-T30, OIDC-W06, C04-T17 e C04-T19.
