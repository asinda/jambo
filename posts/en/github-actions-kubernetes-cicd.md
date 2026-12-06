---
title: "CI/CD to Kubernetes with GitHub Actions: the pipeline I wish I had from the start"
excerpt: "How to build a robust Kubernetes deployment pipeline with GitHub Actions: build, scan, progressive deployment, and automatic rollback. Zero compromise on security."
translatedAt: "2026-12-06T09:00:00.000Z"
---

After seeing a dozen "functional but fragile" pipelines in enterprise settings, I decided to write the version I wish I had had from the start. The same flaws come back almost every time: a `kubectl apply` run from an admin kubeconfig, an image tagged `latest`, a security scan that blocks nothing, and nobody who knows how to roll back without opening a ticket.

This pipeline is nothing exotic. Each stage answers a precise question: *does it build? does it work? is it safe? is the artifact I tested the one that ships to production? and if it breaks, who brings me back?*

## Pipeline architecture

```
PR opened         → lint + unit tests + dry-run build
PR merged (main)  → build image → CVE scan → push (digest) → deploy to staging
Tag v*            → production deploy with canary + automatic rollback
```

The guiding principle: **build the image once and promote the same digest** from staging to production. Rebuilding for prod means deploying an artifact nobody has tested.

The visual below lets you play with this pipeline: inject a failure at the stage of your choice, turn the cache on, switch to progressive deployment, and watch the total time and the blast radius change.

[[viz:cicd-pipeline]]

The durations are illustrative, but the order of magnitude is realistic: a cold Docker build easily takes 4 minutes, against 1 minute with cached layers. That is the stage where developers' patience is won or lost.

## Repo structure

```
.github/
  workflows/
    ci.yml             # Tests + lint (on PR)
    cd-staging.yml     # Build, scan, push, deploy staging (on main)
    cd-production.yml  # Deploy production (on tag v*)
k8s/
  base/                # Kustomize base
  overlays/
    staging/
    production/
```

## CI workflow: fast feedback on every PR

```yaml
# .github/workflows/ci.yml
name: CI

on:
  pull_request:
  push:
    branches: [main]

# A new push cancels the previous one on the same PR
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
      - name: Check the image builds (no push)
        uses: docker/build-push-action@v5
        with:
          context: .
          push: false
          cache-from: type=gha
```

Three details that save hours:

- `concurrency` with `cancel-in-progress`: without it, ten successive pushes on a PR start ten full pipelines in parallel and saturate your runners.
- `timeout-minutes`: the default is 360 minutes. A job stuck on a network that no longer answers can burn six hours of billed minutes.
- `permissions: contents: read` at workflow level: the `GITHUB_TOKEN` only has what each job really needs.

> [!TIP]
> Cache dependencies **and** Docker layers. `actions/setup-node` with `cache: 'npm'` handles the first, `cache-from: type=gha` the second. Keep in mind that the GitHub Actions cache is capped per repository (around 10 GB) and old entries get evicted: a cache is never a guarantee, only an accelerator.

## CD workflow to staging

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
  cancel-in-progress: false   # never interrupt a running deployment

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

      # Push first: the scan works on the exact digest that was pushed.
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

      - name: Trivy (blocking on fixable CRITICAL/HIGH)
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

### Why the digest and not the tag

A tag is a **mutable** pointer: `sha-1a2b3c4` can be overwritten, and `main` is on every merge. The digest (`sha256:…`) is the hash of the content: if I deploy `app@sha256:9f2c…`, it is exactly the image Trivy analyzed. Between the scan and the deployment, nobody can slip something else in.

> [!WARNING]
> I have seen pipelines use `${{ steps.meta.outputs.tags }}` directly in `kustomize edit set image`. That output contains **one line per tag** when you ask for several: the command then receives a multi-line argument and fails obscurely, or worse, deploys the wrong tag. Pass the digest, it is a single value.

> [!WARNING]
> Never reference a third-party action with `@master` or `@main`. In the example above, `trivy-action` is pinned to a version. For sensitive actions, pin to the **commit SHA**: a compromised action has access to your secrets and your `GITHUB_TOKEN`. That is exactly the scenario of the `tj-actions/changed-files` incident in 2025.

## Deploying without an admin kubeconfig

The deployment job must not have more rights than necessary. Here is the staging version:

```yaml
  deploy-staging:
    needs: build-and-push
    runs-on: ubuntu-latest
    timeout-minutes: 15
    environment: staging      # protections and secrets specific to the environment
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
          echo "::error::Smoke test failed"; exit 1

      - name: Rollback on failure
        if: failure()
        run: |
          kubectl rollout undo deployment/app -n staging
          kubectl rollout status deployment/app -n staging --timeout=3m
          echo "::error::Deployment failed, back to the previous version"
```

The ServiceAccount behind this kubeconfig must be restricted to a namespace:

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
> A kubeconfig stored as a secret is still a **long-lived static secret**. As soon as you can, prefer federated authentication (OIDC): the job gets a short-lived token bound to the repository and the environment, with nothing stored. On managed clouds (EKS, GKE, AKS) this is natively supported. If you keep a kubeconfig, rotate it regularly and restrict it to a namespace.

### `rollout undo` does not do everything

`kubectl rollout undo` restores the Deployment's previous ReplicaSet. It is perfect for an application regression, but:

- it does **not** undo a database migration;
- it does not undo a change to a ConfigMap referenced outside the Deployment;
- with `kubectl apply -k`, the next deployment will reapply the repository state, rollback or not.

So make your migrations backward-compatible (expand then contract), otherwise your automatic rollback is just an illusion.

## Production: canary and human approval

For production, I trigger on a `v*` tag and add a manual approval through the *required reviewers* of the `production` environment. Progressive deployment is not done with a plain `kubectl apply`: you need a controller able to split traffic and measure. Argo Rollouts or Flagger do this very well.

The principle of a canary:

```
10% of traffic → pause + analysis (error rate, p99 latency) → 50% → 100%
        └── if the analysis fails: automatic return to the stable version
```

On the model, compare a deployment failure with and without canary: without it, 100% of users get the bad version; with it, 10% for a few minutes. The canary adds three minutes of observation to the pipeline here, a price I gladly pay.

> [!NOTE]
> Canary analysis is only worth something if it looks at the right signals: 5xx rate, p99 latency, and ideally a business indicator (successful payments, orders). A canary that only checks "the pod is Ready" is hardly better than a direct deployment.

## What I would have added from day one

1. **Secret scanning** of the code and history (`gitleaks` or `trufflehog`), blocking on the PR.
2. **SBOM** generated on every build and attached to the image, so you know in minutes which services ship a vulnerable library.
3. **Image signing** (cosign) and verification at admission in the cluster.
4. **Notifications** on production deployment failure, with the link to the run and the digest involved.
5. **Realistic smoke tests**: not just `/health`, but a flow that touches the database and a dependency.
6. **Branch and environment protection**: *required reviewers* on `production`, deployable branches limited to `main` and tags.

## Best practices

1. **One artifact, one digest**: build once, promote the same digest from one environment to the next.
2. **Least privilege everywhere**: explicit `permissions:` per job, ServiceAccount limited to a namespace, no admin kubeconfig.
3. **Pin your pipeline dependencies**: precise versions, SHA for sensitive actions, never `@master`.
4. **Fail early and fast**: lint and unit tests first, scan and deploy after. A failure at minute 2 costs less than one at minute 12.
5. **Set `timeout-minutes` and `concurrency`** on every workflow, to limit costs and concurrent deployments.
6. **Deploy progressively** and measure: canary with automatic analysis, rollback with no human intervention.
7. **Make migrations reversible**: an application rollback is useless if the schema does not follow.
8. **Aim for under 10 minutes** end to end on a PR: beyond that, your teams will work around the pipeline.

> [!IMPORTANT]
> The best pipeline is the one your team can debug at 3 a.m. Keep it readable: few stages, clear names, and errors that say what to do.
