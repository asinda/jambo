---
title: "CI/CD vers Kubernetes avec GitHub Actions : le pipeline que j'aurais voulu avoir dès le départ"
date: "2025-03-20"
excerpt: "Comment construire un pipeline de déploiement Kubernetes robuste avec GitHub Actions : build, scan, déploiement progressif, et rollback automatique. Zéro compromis sur la sécurité."
tags: ["CI/CD", "kubernetes", "github-actions", "devops"]
level: "intermediaire"
---

Après avoir vu une douzaine de pipelines « fonctionnels mais fragiles » en entreprise, j'ai décidé d'écrire la version que j'aurais voulu avoir dès le départ. Les mêmes défauts reviennent presque toujours : un `kubectl apply` lancé depuis un kubeconfig d'admin, une image taguée `latest`, un scan de sécurité qui ne bloque rien, et personne ne sait revenir en arrière sans ouvrir un ticket.

Ce pipeline n'a rien d'exotique. Chaque étape répond à une question précise : *est-ce que ça compile ? est-ce que ça marche ? est-ce que c'est sûr ? est-ce que c'est bien l'artefact que j'ai testé qui part en production ? et si ça casse, qui me ramène en arrière ?*

## Architecture du pipeline

```
PR ouverte        → lint + tests unitaires + build à blanc
PR mergée (main)  → build image → scan CVE → push (digest) → déploiement staging
Tag v*            → déploiement production avec canary + rollback automatique
```

Le principe directeur : **on construit l'image une seule fois et on promeut le même digest** de staging vers la production. Reconstruire pour la prod, c'est déployer un artefact que personne n'a testé.

Le visuel ci-dessous permet de manipuler ce pipeline : injectez un échec à l'étape de votre choix, activez le cache, passez en déploiement progressif, et regardez le temps total et le rayon d'explosion changer.

[[viz:cicd-pipeline]]

Les durées sont illustratives, mais l'ordre de grandeur est réaliste : un build Docker à froid prend facilement 4 minutes, contre 1 minute avec des layers en cache. C'est sur cette étape que se gagne ou se perd la patience des développeurs.

## Structure du repo

```
.github/
  workflows/
    ci.yml             # Tests + lint (sur PR)
    cd-staging.yml     # Build, scan, push, deploy staging (sur main)
    cd-production.yml  # Deploy production (sur tag v*)
k8s/
  base/                # Kustomize base
  overlays/
    staging/
    production/
```

## Workflow CI : feedback rapide sur chaque PR

```yaml
# .github/workflows/ci.yml
name: CI

on:
  pull_request:
  push:
    branches: [main]

# Une nouvelle poussée annule la précédente sur la même PR
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node
        uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - run: npm ci
      - run: npm run lint
      - run: npm test -- --coverage

  build-check:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - name: Vérifier que l'image se construit (sans push)
        uses: docker/build-push-action@v5
        with:
          context: .
          push: false
          cache-from: type=gha
```

Trois détails qui évitent des heures perdues :

- `concurrency` avec `cancel-in-progress` : sans lui, dix poussées successives sur une PR lancent dix pipelines complets en parallèle et saturent vos runners.
- `timeout-minutes` : le défaut est de 360 minutes. Un job bloqué sur un réseau qui ne répond plus peut brûler six heures de minutes facturées.
- `permissions: contents: read` au niveau du workflow : le `GITHUB_TOKEN` n'a que ce dont chaque job a réellement besoin.

> [!TIP]
> Mettez en cache les dépendances **et** les layers Docker. `actions/setup-node` avec `cache: 'npm'` gère le premier, `cache-from: type=gha` le second. Gardez en tête que le cache GitHub Actions est plafonné par dépôt (de l'ordre de 10 Go) et que les anciennes entrées sont évincées : un cache n'est jamais une garantie, seulement un accélérateur.

## Workflow CD vers staging

```yaml
# .github/workflows/cd-staging.yml
name: Deploy to Staging

on:
  push:
    branches: [main]

env:
  REGISTRY: ghcr.io
  IMAGE_NAME: ${{ github.repository }}

concurrency:
  group: deploy-staging
  cancel-in-progress: false   # on ne coupe jamais un déploiement en cours

jobs:
  build-and-push:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    permissions:
      contents: read
      packages: write
      security-events: write

    outputs:
      digest: ${{ steps.build.outputs.digest }}

    steps:
      - uses: actions/checkout@v4

      - uses: docker/setup-buildx-action@v3

      - name: Log in to GHCR
        uses: docker/login-action@v3
        with:
          registry: ${{ env.REGISTRY }}
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}

      - name: Extract metadata
        id: meta
        uses: docker/metadata-action@v5
        with:
          images: ${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}
          tags: |
            type=sha,prefix=sha-

      # On pousse d'abord : le scan travaille sur le digest exact poussé.
      - name: Build and push
        id: build
        uses: docker/build-push-action@v5
        with:
          context: .
          push: true
          tags: ${{ steps.meta.outputs.tags }}
          labels: ${{ steps.meta.outputs.labels }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

      - name: Trivy (bloquant sur CRITICAL/HIGH corrigeables)
        uses: aquasecurity/trivy-action@0.28.0
        with:
          image-ref: ${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}@${{ steps.build.outputs.digest }}
          format: 'sarif'
          output: 'trivy-results.sarif'
          severity: 'CRITICAL,HIGH'
          ignore-unfixed: true
          exit-code: '1'

      - name: Upload Trivy results
        uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: 'trivy-results.sarif'
```

### Pourquoi le digest et pas le tag

Un tag est un pointeur **mutable** : `sha-1a2b3c4` peut être réécrit, `main` l'est à chaque merge. Le digest (`sha256:…`) est le hash du contenu : si je déploie `app@sha256:9f2c…`, c'est exactement l'image que Trivy a analysée. Entre le scan et le déploiement, personne ne peut glisser autre chose.

> [!WARNING]
> J'ai vu des pipelines utiliser `${{ steps.meta.outputs.tags }}` directement dans `kustomize edit set image`. Cette sortie contient **une ligne par tag** quand vous en demandez plusieurs : la commande reçoit alors un argument multi-lignes et échoue de façon obscure, ou pire, déploie le mauvais tag. Passez le digest, c'est une valeur unique.

> [!WARNING]
> Ne référencez jamais une action tierce par `@master` ou `@main`. Dans l'exemple ci-dessus, `trivy-action` est épinglé sur une version. Pour les actions sensibles, épinglez sur le **SHA du commit** : une action compromise a accès à vos secrets et à votre `GITHUB_TOKEN`. C'est exactement le scénario de l'incident `tj-actions/changed-files` en 2025.

## Déployer sans kubeconfig d'admin

Le job de déploiement ne doit pas avoir plus de droits que nécessaire. Voici la version staging :

```yaml
  deploy-staging:
    needs: build-and-push
    runs-on: ubuntu-latest
    timeout-minutes: 15
    environment: staging      # protections et secrets propres à l'environnement
    permissions:
      contents: read

    steps:
      - uses: actions/checkout@v4

      - uses: azure/setup-kubectl@v4

      - name: Configure kubeconfig
        run: |
          mkdir -p ~/.kube
          echo "${{ secrets.KUBECONFIG_STAGING }}" | base64 -d > ~/.kube/config
          chmod 600 ~/.kube/config

      - name: Deploy with Kustomize
        env:
          IMAGE: ${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}@${{ needs.build-and-push.outputs.digest }}
        run: |
          cd k8s/overlays/staging
          kustomize edit set image app="$IMAGE"
          kubectl apply -k .

      - name: Wait for rollout
        run: kubectl rollout status deployment/app -n staging --timeout=5m

      - name: Smoke test
        run: |
          for i in $(seq 1 10); do
            STATUS=$(curl -sf https://staging.example.com/health | jq -r '.status') && [ "$STATUS" = "ok" ] && exit 0
            sleep 6
          done
          echo "::error::Smoke test en échec"; exit 1

      - name: Rollback on failure
        if: failure()
        run: |
          kubectl rollout undo deployment/app -n staging
          kubectl rollout status deployment/app -n staging --timeout=3m
          echo "::error::Déploiement en échec, retour à la version précédente"
```

Le ServiceAccount derrière ce kubeconfig doit être limité à un namespace :

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: deployer
  namespace: staging
rules:
  - apiGroups: ["apps"]
    resources: ["deployments", "replicasets"]
    verbs: ["get", "list", "watch", "patch", "update"]
  - apiGroups: [""]
    resources: ["pods", "services", "configmaps"]
    verbs: ["get", "list", "watch", "create", "update", "patch"]
```

> [!IMPORTANT]
> Un kubeconfig stocké en secret reste un **secret statique de longue durée**. Dès que vous le pouvez, préférez une authentification fédérée (OIDC) : le job obtient un jeton éphémère lié au dépôt et à l'environnement, sans rien stocker. Sur les clouds managés (EKS, GKE, AKS), c'est supporté nativement. Si vous gardez un kubeconfig, faites-le tourner régulièrement et limitez-le à un namespace.

### Le `rollout undo` ne fait pas tout

`kubectl rollout undo` rétablit le ReplicaSet précédent du Deployment. C'est parfait pour une régression applicative, mais :

- il ne défait **pas** une migration de base de données ;
- il ne défait pas un changement de ConfigMap référencé hors du Deployment ;
- avec `kubectl apply -k`, le prochain déploiement réappliquera l'état du dépôt, rollback ou pas.

Rendez donc vos migrations rétro-compatibles (expand puis contract), sinon votre rollback automatique n'est qu'une illusion.

## Production : canary et validation humaine

Pour la production, je déclenche sur un tag `v*` et j'ajoute une approbation manuelle via les *required reviewers* de l'environnement `production`. Le déploiement progressif ne se fait pas avec un simple `kubectl apply` : il faut un contrôleur capable de répartir le trafic et de mesurer. Argo Rollouts ou Flagger font ça très bien.

Le principe d'un canary :

```
10 % du trafic → pause + analyse (taux d'erreur, latence p99) → 50 % → 100 %
        └── si l'analyse échoue : retour automatique à la version stable
```

Sur la maquette, comparez un échec au déploiement avec et sans canary : sans, 100 % des utilisateurs reçoivent la mauvaise version ; avec, 10 % pendant quelques minutes. Le canary ajoute ici trois minutes d'observation au pipeline, un prix que je paye volontiers.

> [!NOTE]
> L'analyse du canary n'a de valeur que si elle regarde les bons signaux : taux de 5xx, latence p99, et idéalement un indicateur métier (paiements réussis, commandes). Un canary qui ne vérifie que « le pod est Ready » ne vaut guère mieux qu'un déploiement direct.

## Ce que j'aurais ajouté dès le départ

1. **Scan de secrets** dans le code et l'historique (`gitleaks` ou `trufflehog`), bloquant sur la PR.
2. **SBOM** générée à chaque build et attachée à l'image, pour savoir en minutes quels services embarquent une bibliothèque vulnérable.
3. **Signature des images** (cosign) et vérification à l'admission dans le cluster.
4. **Notifications** sur échec de déploiement en production, avec le lien vers le run et le digest concerné.
5. **Smoke tests réalistes** : pas seulement `/health`, mais un parcours qui touche la base et une dépendance.
6. **Protection de branche et d'environnement** : *required reviewers* sur `production`, branches déploiables limitées à `main` et aux tags.

## Bonnes pratiques

1. **Un artefact, un digest** : construisez une fois, promouvez le même digest d'un environnement à l'autre.
2. **Moindre privilège partout** : `permissions:` explicites par job, ServiceAccount limité à un namespace, pas de kubeconfig d'admin.
3. **Épinglez vos dépendances de pipeline** : versions précises, SHA pour les actions sensibles, jamais `@master`.
4. **Échouez tôt et vite** : lint et tests unitaires d'abord, scan et déploiement ensuite. Un échec à la minute 2 coûte moins qu'un échec à la minute 12.
5. **Mettez `timeout-minutes` et `concurrency`** sur chaque workflow, pour limiter les coûts et les déploiements concurrents.
6. **Déployez progressivement** et mesurez : canary avec analyse automatique, rollback sans intervention humaine.
7. **Rendez les migrations réversibles** : un rollback d'application ne sert à rien si le schéma ne suit pas.
8. **Visez moins de 10 minutes** de bout en bout sur une PR : au-delà, vos équipes contourneront le pipeline.

> [!IMPORTANT]
> Le meilleur pipeline est celui que votre équipe peut débugger à 3h du matin. Gardez-le lisible : peu d'étapes, des noms clairs, et des erreurs qui disent quoi faire.
