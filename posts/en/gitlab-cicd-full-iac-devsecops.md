---
title: "GitLab CI/CD Full IaC: Terraform + Ansible + DevSecOps integrated, complete architecture"
excerpt: "How we built a GitLab pipeline that deploys Terraform infrastructure, configures servers with Ansible, scans images with Trivy, and generates an SBOM/SLSA without sacrificing dev speed."
translatedAt: "2026-12-06T09:00:00.000Z"
---

The subject constantly comes up in DevOps discussions: "we want to do IaC, but the pipelines are too slow" or "we added security scans and now nobody pushes anything anymore". Here is how we solved both in production.

The central lesson fits in one sentence: **a security control that slows things down too much or blocks for nothing will be bypassed**. The rest of this article is engineering to keep controls fast, relevant and placed at the right spot.

## Overall pipeline architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    GitLab Pipeline                           │
├──────────┬──────────┬──────────┬──────────┬─────────────────┤
│  lint &  │ terraform│ security │  ansible │    deploy       │
│  validate│  plan    │  scan    │  staging │    prod         │
└──────────┴──────────┴──────────┴──────────┴─────────────────┘
     │           │          │          │            │
  <30s        <2min      <3min      <5min      manual (prod)
```

Absolute rule: **the pipeline must finish in under 12 minutes** on an ordinary MR, otherwise devs work around it. We measured, set pipeline SLOs (p90 duration, failure rate excluding legitimate errors) and alert on them like on any service.

## Stage 1: Lint & Validate (< 30 seconds)

The first stage must be blazing fast. If it fails here, the dev fixes it in 30 seconds and pushes again.

```yaml
# .gitlab-ci.yml
stages:
  - validate
  - plan
  - security
  - deploy-staging
  - deploy-prod

variables:
  TF_VERSION: "1.7.0"
  ANSIBLE_VERSION: "9.0.0"
  TF_ROOT: ${CI_PROJECT_DIR}/terraform
  ANSIBLE_ROOT: ${CI_PROJECT_DIR}/ansible

.terraform_base:
  image:
    name: hashicorp/terraform:${TF_VERSION}
    entrypoint: [""]          # the image uses terraform as entrypoint: without this, the job shell won't start
  before_script:
    - terraform -chdir=${TF_ROOT} init -backend=false

tf:validate:
  extends: .terraform_base
  stage: validate
  script:
    - terraform -chdir=${TF_ROOT} validate
    - terraform -chdir=${TF_ROOT} fmt -check -recursive
  rules:
    - changes:
        - terraform/**/*

ansible:lint:
  image: registry.example.com/ci/ansible-lint:24.2.0   # internal image, pinned version
  stage: validate
  script:
    - ansible-lint ${ANSIBLE_ROOT}/playbooks/
  rules:
    - changes:
        - ansible/**/*
```

`rules: changes:` is fundamental: we only validate what changed. On a monorepo with 20 teams, without this filter the pipeline runs for everyone on every commit.

> [!WARNING]
> `rules: changes:` has a trap: on a **branch without an MR** (or on the first push of a new branch), GitLab has nothing to compare against and considers everything changed. The job runs anyway. Anchor the comparison with `changes: { paths: [...], compare_to: 'refs/heads/main' }` and favor merge request pipelines. A wrongly skipped job is worse than an extra one: a `terraform validate` that does not run is an error discovered in prod.

> [!TIP]
> Do not leave `latest` in your pipelines. A tool image that changes under your feet produces failures you cannot reproduce. Pin the version, and update through an explicit MR (Renovate does this very well).

## Stage 2: Terraform Plan with automatic MR comment

The Terraform plan is exposed in the MR. Reviewers see exactly what is going to change without cloning and running the plan themselves.

```yaml
tf:plan:
  extends: .terraform_base
  stage: plan
  resource_group: terraform-staging     # only one plan/apply at a time per environment
  environment:
    name: staging
    action: prepare
  script:
    - terraform -chdir=${TF_ROOT} init
    - terraform -chdir=${TF_ROOT} plan
        -var-file="environments/${CI_ENVIRONMENT_NAME}.tfvars"
        -out=tfplan
        -no-color 2>&1 | tee /tmp/plan.txt
    - |
      # Post the end of the plan as an MR comment (jq builds a properly escaped JSON)
      if [ -n "$CI_MERGE_REQUEST_IID" ]; then
        BODY=$(printf '## Terraform plan: %s\n```\n%s\n```' "$CI_ENVIRONMENT_NAME" "$(tail -n 30 /tmp/plan.txt)")
        jq -n --arg body "$BODY" '{body: $body}' | curl -s --request POST \
          --header "PRIVATE-TOKEN: ${GITLAB_API_TOKEN}" \
          --header "Content-Type: application/json" \
          --data @- \
          "${CI_API_V4_URL}/projects/${CI_PROJECT_ID}/merge_requests/${CI_MERGE_REQUEST_IID}/notes"
      fi
  artifacts:
    paths:
      - ${TF_ROOT}/tfplan
    expire_in: 1 day
```

Three points that cost me time:

- **The plan is tied to its environment and its state.** A plan generated for staging does not apply to prod, and a plan that is too old is rejected if the state changed in the meantime (Terraform detects it and fails: that is intended). The artifact expiry must therefore cover the human approval delay, without greatly exceeding it.
- **The plan file contains sensitive values** in clear text. Treat this artifact like a secret: restricted access, short expiry.
- Use a **remote backend with locking** (GitLab-managed state, S3 + lock, etc.). Two concurrent `apply` runs on the same state are the best way to corrupt an infrastructure, hence the `resource_group` too.

> [!NOTE]
> GitLab can display a plan summary in the MR widget through `artifacts:reports:terraform`, from a `plan.json` produced with `terraform show -json`. It is cleaner than a comment, but the comment keeps the advantage of showing the human-readable detail.

## Stage 3: DevSecOps, several layers of control

"Adding security" does not mean dropping in a single scanner. Each category of defect is detected at a different place, and an uncovered defect ships to production. Here are the six layers I stack:

| Layer | What it finds | Typical tool | Typical duration |
|---|---|---|---|
| Secrets | Committed keys, tokens, passwords | gitleaks | a few seconds |
| SAST | Flaws in our own code (injection, etc.) | Semgrep, GitLab SAST | ~1 min |
| Dependencies | CVEs in libraries | Trivy fs, Dependency Scanning | < 1 min |
| Image | CVEs in the base OS and packages | Trivy image | 1 to 2 min |
| IaC | Bad Terraform/K8s configs (public bucket, root…) | Trivy config, Checkov | a few seconds |
| DAST | Exploitable flaws in the running app | OWASP ZAP | several minutes |

Play with the model: enable or cut each layer and watch the vulnerabilities that reach production, the time added to the pipeline, and what it costs to fix late instead of in the MR. The numbers are illustrative, but the mechanics are real: a flaw fixed in the MR costs a few minutes, the same flaw exploited in production costs an incident.

[[viz:devsecops-stages]]

### The fast checks, in every MR

```yaml
security:secrets:
  stage: validate
  image:
    name: zricethezav/gitleaks:v8.18.2
    entrypoint: [""]
  script:
    - gitleaks detect --source . --redact --verbose

security:sast:
  stage: security
  image: semgrep/semgrep:1.60.0
  script:
    - semgrep scan --config auto --error --severity ERROR
```

> [!WARNING]
> Roll out a new scanner in **audit mode first** (`allow_failure: true`, or `--exit-code 0`) for a week or two. You will discover the existing debt and the false positives without blocking anyone, you can triage, then switch to blocking only on what matters. A scanner that blocks from day one on 400 findings gets disabled the next day.

### Trivy with cache

```yaml
security:trivy:
  image:
    name: aquasec/trivy:0.50.1
    entrypoint: [""]
  stage: security
  variables:
    TRIVY_CACHE_DIR: ${CI_PROJECT_DIR}/.trivycache
  cache:
    key: trivy-db
    paths:
      - .trivycache/
  script:
    # Scan of the built Docker image, report in GitLab format
    - trivy image
        --exit-code 1
        --severity HIGH,CRITICAL
        --ignore-unfixed
        --format template --template "@/contrib/gitlab.tpl"
        --output gl-container-scanning-report.json
        ${CI_REGISTRY_IMAGE}:${CI_COMMIT_SHA}
    # Terraform IaC scan: informational first, blocking later
    - trivy config
        --exit-code 0
        --severity HIGH,CRITICAL
        ${TF_ROOT}/
  artifacts:
    reports:
      container_scanning: gl-container-scanning-report.json
    when: always
```

Why `--ignore-unfixed`: a CVE with no fix available cannot be resolved by the team, so blocking on it only stops deliveries without reducing risk. We track them separately, asynchronously (daily report), without blocking the pipeline. It is not dogma: on a critical, actively exploited CVE, we decide on a manual mitigation.

> [!NOTE]
> Caching the vulnerability database saves us about 90 seconds per job. Also be aware that downloading this database on every job from a public registry can hit rate limits on the provider side: a cache, or even an internal mirror, makes the pipeline more reliable as well as faster.

### Secrets with HashiCorp Vault

```yaml
.vault_secrets:
  id_tokens:
    VAULT_ID_TOKEN:
      aud: https://vault.example.internal
  secrets:
    DATABASE_PASSWORD:
      vault: prod/mongodb/password@secret     # path/field@secrets engine
      file: false
    ANSIBLE_VAULT_PASSWORD:
      vault: ci/ansible/vault_password@secret
      file: true                              # the variable holds the path of a temporary file
```

Authentication goes through JWT (GitLab OIDC to Vault): zero static secrets in CI variables. The token is issued per job and is short-lived. On the Vault side, the role must **restrict the claims** (project, protected branch, environment): without that, any GitLab project on the instance that knows the role could read your production secrets.

> [!IMPORTANT]
> Access control is decided on the Vault side, not the GitLab side. Bind the prod role to `ref_protected: true` and to the exact `project_path`. Without that, someone pushing an unprotected branch could run a job that reads the secret.

### SBOM generation

```yaml
security:sbom:
  image:
    name: anchore/syft:v1.0.1
    entrypoint: [""]
  stage: security
  script:
    - syft ${CI_REGISTRY_IMAGE}:${CI_COMMIT_SHA}
        -o cyclonedx-json=sbom.json
        -o spdx-json=sbom-spdx.json
  artifacts:
    paths:
      - sbom.json
      - sbom-spdx.json
    expire_in: 90 days
```

The SBOM is archived for 90 days: enough to answer audits and trace components when a CVE is discovered after the fact (the Log4Shell case). The day a library is declared vulnerable, we query the SBOMs instead of re-reading the `pom.xml` of 200 services.

## Stage 4: Ansible on Staging

```yaml
ansible:staging:
  image: registry.example.com/ci/ansible:${ANSIBLE_VERSION}
  stage: deploy-staging
  environment:
    name: staging
  extends: .vault_secrets
  resource_group: ansible-staging
  before_script:
    - eval $(ssh-agent -s)
    - echo "${SSH_PRIVATE_KEY}" | tr -d '\r' | ssh-add -
  script:
    - ansible-playbook
        --inventory ${ANSIBLE_ROOT}/inventories/staging/
        --vault-password-file ${ANSIBLE_VAULT_PASSWORD}
        --diff
        --check            # dry-run first
        ${ANSIBLE_ROOT}/playbooks/site.yml
    - ansible-playbook
        --inventory ${ANSIBLE_ROOT}/inventories/staging/
        --vault-password-file ${ANSIBLE_VAULT_PASSWORD}
        --diff
        ${ANSIBLE_ROOT}/playbooks/site.yml
```

The double pass (`--check` then real) avoids nasty surprises: if the check fails, the job fails without deploying anything. But `--check` is not a guarantee: `command` and `shell` modules are skipped in check mode, and a task that depends on the result of a previous task can fail in a dry run while it would pass for real. Write **idempotent** playbooks with real modules rather than `shell`, and the check becomes reliable.

Note also the Vault password file: with `file: true`, GitLab provides the path of a temporary file specific to the job, which avoids writing the secret yourself to `/tmp` and forgetting to clean it up.

## Prod deploy: GitLab environment protection

```yaml
terraform:apply:prod:
  extends: .terraform_base
  stage: deploy-prod
  resource_group: terraform-production
  environment:
    name: production
  rules:
    - if: $CI_COMMIT_BRANCH == "main"
      when: manual
  script:
    - terraform -chdir=${TF_ROOT} init
    - terraform -chdir=${TF_ROOT} apply tfplan
```

`when: manual` + GitLab environment protection (mandatory approvers) = double human validation before any infra change in prod. Approval happens in GitLab, with a full audit trail.

> [!WARNING]
> When you apply a **plan file**, Terraform rejects `-var-file` and `-var` (the plan already contains the variables) and does not need `-auto-approve`: approval happened when the plan was validated. Seeing `-auto-approve` next to a saved plan is often the sign of a copy-pasted pipeline nobody understood. Also check that the plan applied in prod is **the one generated for prod**, not the staging one.

## What really sped up the pipeline

| Optimization | Gain |
|---|---|
| Trivy DB cache | -90s per job |
| `rules: changes:` per folder | -40% of useless jobs |
| Parallel matrix for multi-env | -3min on plans |
| Dedicated runner (not shared) | -1min of scheduling |
| Pre-built Docker image with tools | -45s of setup |

The total went from 28 minutes to 11 minutes on the full pipeline. Devs stopped complaining.

## Best practices

1. **Explicit time budget**: set a pipeline duration SLO (here 12 minutes on an MR) and alert on it.
2. **Selective shift-left**: secrets, SAST, dependencies and IaC in every MR; DAST and heavy scans nightly or on staging.
3. **Introduce each scanner in audit mode**, triage the results, then switch to blocking on what truly matters.
4. **Block on the fixable**: `--ignore-unfixed` for CVEs, asynchronous tracking for the rest.
5. **Zero static secrets**: OIDC to Vault, roles restricted by project and protected branch.
6. **One plan per environment, one lock per state**: `resource_group` + remote backend with locking.
7. **Pin all tool images** and update them through MRs, never `latest`.
8. **Archive SBOMs and reports** long enough to answer a CVE discovered after the fact.
9. **Human validation in production**: protected environment, approvers, audit trail.

> [!IMPORTANT]
> Measure each control's impact on pipeline duration and on the bypass rate. A control that costs five minutes on every MR and never finds anything should go asynchronous, not stay there on principle.

---

The full template of this pipeline is available in the GitLab CI/CD Full IaC course.
