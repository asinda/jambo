---
title: "GitLab CI/CD Full IaC : Terraform + Ansible + DevSecOps intégré   architecture complète"
date: "2026-03-20"
excerpt: "Comment on a construit un pipeline GitLab qui déploie de l'infra Terraform, configure les serveurs avec Ansible, scanne les images avec Trivy, et génère une SBOM/SLSA   sans sacrifier la vitesse des devs."
tags: ["CI_CD", "gitlab", "terraform", "ansible", "devops", "kubernetes"]
level: "avance"
---

Le sujet revient constamment dans les discussions DevOps : « on veut faire de l'IaC, mais les pipelines sont trop lents » ou « on a ajouté les scans de sécurité et maintenant personne ne pousse plus rien ». Voici comment on a résolu les deux en production.

La leçon centrale tient en une phrase : **un contrôle de sécurité qui ralentit trop ou qui bloque pour rien sera contourné**. Tout le reste de l'article, c'est de l'ingénierie pour que les contrôles restent rapides, pertinents et placés au bon endroit.

## Architecture globale du pipeline

```
┌─────────────────────────────────────────────────────────────┐
│                    GitLab Pipeline                           │
├──────────┬──────────┬──────────┬──────────┬─────────────────┤
│  lint &  │ terraform│ security │  ansible │    deploy       │
│  validate│  plan    │  scan    │  staging │    prod         │
└──────────┴──────────┴──────────┴──────────┴─────────────────┘
     │           │          │          │            │
  <30s        <2min      <3min      <5min      manuel (prod)
```

Règle absolue : **le pipeline doit finir en moins de 12 minutes** sur une MR ordinaire, sinon les devs contournent. On a mesuré, établi des SLO de pipeline (durée p90, taux d'échec hors erreurs légitimes) et alerté dessus comme sur n'importe quel service.

## Stage 1 : Lint & Validate (< 30 secondes)

Le premier stage doit être fulgurant. Si on échoue ici, le dev corrige en 30 secondes et repousse.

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
    entrypoint: [""]          # l'image a terraform comme entrypoint : sans ça, le shell du job ne démarre pas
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
  image: registry.example.com/ci/ansible-lint:24.2.0   # image interne, version épinglée
  stage: validate
  script:
    - ansible-lint ${ANSIBLE_ROOT}/playbooks/
  rules:
    - changes:
        - ansible/**/*
```

Le `rules: changes:` est fondamental : on ne valide que ce qui a changé. Sur un monorepo avec 20 équipes, sans ce filtre le pipeline tourne pour tout le monde à chaque commit.

> [!WARNING]
> `rules: changes:` a un piège : sur une **branche sans MR** (ou sur la première poussée d'une nouvelle branche), GitLab ne sait pas à quoi comparer et considère que tout a changé. Le job tourne donc quand même. Ancrez la comparaison avec `changes: { paths: [...], compare_to: 'refs/heads/main' }` et privilégiez les pipelines de merge request. Un job sauté à tort est pire qu'un job en trop : un `terraform validate` qui ne tourne pas, c'est une erreur découverte en prod.

> [!TIP]
> Ne laissez pas `latest` dans vos pipelines. Une image d'outil qui change sous vos pieds produit des échecs impossibles à reproduire. Épinglez la version, et mettez à jour via une MR explicite (Renovate fait ça très bien).

## Stage 2 : Terraform Plan avec commentaire MR automatique

Le plan Terraform est exposé dans la MR. Les reviewers voient exactement ce qui va changer sans avoir à cloner et lancer le plan eux-mêmes.

```yaml
tf:plan:
  extends: .terraform_base
  stage: plan
  resource_group: terraform-staging     # un seul plan/apply à la fois par environnement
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
      # Poste la fin du plan en commentaire de MR (jq construit un JSON correctement échappé)
      if [ -n "$CI_MERGE_REQUEST_IID" ]; then
        BODY=$(printf '## Terraform plan : %s\n```\n%s\n```' "$CI_ENVIRONMENT_NAME" "$(tail -n 30 /tmp/plan.txt)")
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

Trois points qui m'ont coûté du temps :

- **Le plan est lié à son environnement et à son état.** Un plan généré pour staging ne s'applique pas en prod, et un plan trop ancien est refusé si l'état a changé entre-temps (Terraform le détecte et échoue : c'est voulu). L'expiration de l'artefact doit donc couvrir le délai d'approbation humaine, sans le dépasser largement.
- **Le fichier de plan contient des valeurs sensibles** en clair. Traitez cet artefact comme un secret : accès restreint, expiration courte.
- Utilisez un **backend distant avec verrouillage** (état managé GitLab, S3 + verrou, etc.). Deux `apply` concurrents sur le même état sont la meilleure façon de corrompre une infra, d'où aussi le `resource_group`.

> [!NOTE]
> GitLab sait afficher le résumé d'un plan dans le widget de la MR via `artifacts:reports:terraform`, à partir d'un `plan.json` produit avec `terraform show -json`. C'est plus propre qu'un commentaire, mais le commentaire garde l'avantage de montrer le détail lisible par un humain.

## Stage 3 : DevSecOps, plusieurs couches de contrôle

« Ajouter la sécurité » ne veut pas dire poser un seul scanner. Chaque catégorie de défaut se détecte à un endroit différent, et un défaut non couvert part en production. Voici les six couches que j'empile :

| Couche | Ce qu'elle trouve | Outil type | Durée typique |
|---|---|---|---|
| Secrets | Clés, jetons, mots de passe commités | gitleaks | quelques secondes |
| SAST | Failles dans notre propre code (injection, etc.) | Semgrep, GitLab SAST | ~1 min |
| Dépendances | CVE dans les bibliothèques | Trivy fs, Dependency Scanning | < 1 min |
| Image | CVE de l'OS de base et des paquets | Trivy image | 1 à 2 min |
| IaC | Mauvaises configs Terraform/K8s (bucket public, root…) | Trivy config, Checkov | quelques secondes |
| DAST | Failles exploitables sur l'app qui tourne | OWASP ZAP | plusieurs minutes |

Manipulez la maquette : activez ou coupez chaque couche et regardez les vulnérabilités qui passent en production, le temps ajouté au pipeline, et ce que coûte de corriger tard plutôt que dans la MR. Les chiffres sont illustratifs, mais la mécanique est réelle : une faille corrigée dans la MR coûte quelques minutes, la même faille exploitée en production coûte un incident.

[[viz:devsecops-stages]]

### Les contrôles rapides, dans chaque MR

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
> Déployez un nouveau scanner en **mode audit d'abord** (`allow_failure: true`, ou `--exit-code 0`) pendant une à deux semaines. Vous découvrirez la dette existante et les faux positifs sans bloquer personne, vous pourrez trier, puis passer en bloquant seulement sur ce qui compte. Un scanner qui bloque dès le premier jour sur 400 résultats se fait désactiver le lendemain.

### Trivy avec cache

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
    # Scan de l'image Docker buildée, rapport au format GitLab
    - trivy image
        --exit-code 1
        --severity HIGH,CRITICAL
        --ignore-unfixed
        --format template --template "@/contrib/gitlab.tpl"
        --output gl-container-scanning-report.json
        ${CI_REGISTRY_IMAGE}:${CI_COMMIT_SHA}
    # Scan IaC Terraform : informatif d'abord, bloquant ensuite
    - trivy config
        --exit-code 0
        --severity HIGH,CRITICAL
        ${TF_ROOT}/
  artifacts:
    reports:
      container_scanning: gl-container-scanning-report.json
    when: always
```

Pourquoi `--ignore-unfixed` : une CVE sans correctif disponible ne peut pas être résolue par l'équipe, donc la bloquer ne fait qu'arrêter les livraisons sans réduire le risque. On les suit séparément, en asynchrone (rapport quotidien), sans bloquer le pipeline. Ce n'est pas un dogme : sur une CVE critique exploitée activement, on décide d'une mitigation manuelle.

> [!NOTE]
> Le cache de la base de vulnérabilités nous fait gagner environ 90 secondes par job. Sachez aussi que télécharger cette base à chaque job depuis un registre public peut se heurter à des limites de débit côté fournisseur : un cache, voire un miroir interne, rend le pipeline plus fiable en plus d'être plus rapide.

### Secrets avec HashiCorp Vault

```yaml
.vault_secrets:
  id_tokens:
    VAULT_ID_TOKEN:
      aud: https://vault.example.internal
  secrets:
    DATABASE_PASSWORD:
      vault: prod/mongodb/password@secret     # chemin/champ@moteur de secrets
      file: false
    ANSIBLE_VAULT_PASSWORD:
      vault: ci/ansible/vault_password@secret
      file: true                              # la variable contient le chemin d'un fichier temporaire
```

L'authentification se fait via JWT (GitLab OIDC vers Vault) : zéro secret statique dans les variables CI. Le jeton est émis par job et de courte durée. Côté Vault, le rôle doit **restreindre les claims** (projet, branche protégée, environnement) : sans ça, n'importe quel projet GitLab de l'instance qui connaît le rôle pourrait lire vos secrets de production.

> [!IMPORTANT]
> Le contrôle d'accès se joue côté Vault, pas côté GitLab. Liez le rôle de prod à `ref_protected: true` et au `project_path` exact. Sans cela, quelqu'un qui pousse une branche non protégée pourrait faire tourner un job qui lit le secret.

### Génération SBOM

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

La SBOM est archivée 90 jours : assez pour répondre aux audits et tracer les composants en cas de CVE découverte a posteriori (cas Log4Shell). Le jour où une bibliothèque est déclarée vulnérable, on interroge les SBOM au lieu de relire les `pom.xml` de 200 services.

## Stage 4 : Ansible sur Staging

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
        --check            # dry-run d'abord
        ${ANSIBLE_ROOT}/playbooks/site.yml
    - ansible-playbook
        --inventory ${ANSIBLE_ROOT}/inventories/staging/
        --vault-password-file ${ANSIBLE_VAULT_PASSWORD}
        --diff
        ${ANSIBLE_ROOT}/playbooks/site.yml
```

Le double passage (`--check` puis réel) évite les mauvaises surprises : si le check échoue, le job échoue sans rien déployer. Mais `--check` n'est pas une garantie : les modules `command` et `shell` sont sautés en mode check, et une tâche qui dépend du résultat d'une tâche précédente peut échouer en dry-run alors qu'elle passerait en réel. Écrivez des playbooks **idempotents** avec de vrais modules plutôt que des `shell`, et le check devient fiable.

Notez aussi le fichier de mot de passe Vault : avec `file: true`, GitLab fournit le chemin d'un fichier temporaire propre au job, ce qui évite d'écrire le secret soi-même dans `/tmp` et d'oublier de le nettoyer.

## Deploy Prod : protection par environnement GitLab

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

Le `when: manual` + protection de l'environnement GitLab (approbateurs obligatoires) = double validation humaine avant tout changement infra en prod. L'approbation se fait dans GitLab, avec audit trail complet.

> [!WARNING]
> Quand on applique un **fichier de plan**, Terraform refuse `-var-file` et `-var` (le plan contient déjà les variables) et n'a pas besoin de `-auto-approve` : l'approbation a eu lieu en validant le plan. Voir `-auto-approve` à côté d'un plan enregistré est souvent le signe d'un pipeline copié-collé sans être compris. Vérifiez aussi que le plan appliqué en prod est bien **celui généré pour la prod**, pas celui de staging.

## Ce qui a vraiment accéléré le pipeline

| Optimisation | Gain |
|---|---|
| Cache Trivy DB | -90s par job |
| `rules: changes:` par dossier | -40% de jobs inutiles |
| Parallel matrix pour multi-env | -3min sur les plans |
| Runner dédié (pas de shared) | -1min de scheduling |
| Image Docker pré-buildée avec outils | -45s de setup |

Le total est passé de 28 minutes à 11 minutes sur le pipeline complet. Les devs ont arrêté de se plaindre.

## Bonnes pratiques

1. **Budget de temps explicite** : fixez un SLO de durée de pipeline (ici 12 minutes sur MR) et alertez dessus.
2. **Shift-left sélectif** : secrets, SAST, dépendances et IaC dans chaque MR ; DAST et scans lourds en nocturne ou sur staging.
3. **Introduisez chaque scanner en mode audit**, triez les résultats, puis passez en bloquant sur ce qui compte vraiment.
4. **Bloquez sur le corrigeable** : `--ignore-unfixed` pour les CVE, suivi asynchrone pour le reste.
5. **Zéro secret statique** : OIDC vers Vault, rôles restreints par projet et branche protégée.
6. **Un plan par environnement, un verrou par état** : `resource_group` + backend distant avec lock.
7. **Épinglez toutes les images d'outils** et mettez-les à jour par MR, jamais `latest`.
8. **Archivez SBOM et rapports** assez longtemps pour répondre à une CVE découverte après coup.
9. **Validation humaine en production** : environnement protégé, approbateurs, audit trail.

> [!IMPORTANT]
> Mesurez l'impact de chaque contrôle sur la durée du pipeline et sur le taux de contournement. Un contrôle qui fait perdre cinq minutes à chaque MR pour ne jamais rien trouver doit passer en asynchrone, pas rester là par principe.

---

Le template complet de ce pipeline est disponible dans le cours GitLab CI/CD Full IaC.
