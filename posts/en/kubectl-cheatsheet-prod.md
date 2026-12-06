---
title: "My production kubectl cheatsheet (updated 2025)"
excerpt: "The kubectl commands I actually use in production, sorted by emergency, with the reflex that prevents the incident: context, dry-run, drain, rollback, forced deletion."
translatedAt: "2026-12-06T09:00:00.000Z"
---

This is not yet another kubectl tutorial. These are the commands I keep in my snippets because they saved my production, and, just as important, the **reflexes** that go with them. A correct command run against the wrong cluster is a dangerous command.

A real case to set the scene: one Thursday at 5:50 p.m., a `kubectl scale deployment/api --replicas=0` meant for staging went to the `production-eu-west-1` context that was still active in my terminal. Thirty seconds of full outage, caught by the external probe, fixed with `--replicas=6`. Nothing dramatic, but ever since I apply the rules in the next section without exception.

## Before any command: where am I?

```bash
# Current context and namespace: read them BEFORE any action that changes something
kubectl config current-context
kubectl config view --minify --output 'jsonpath={..namespace}{"\n"}'

# Better: be explicit, never depend on the state of the shell
kubectl --context production-eu-west-1 -n payments get pods
```

> [!IMPORTANT]
> For any command that **changes** state (scale, delete, drain, rollout, apply), pass `--context` and `-n` explicitly on the command line. The "current" context is global state shared by all your terminal tabs: a `use-context` in one changes the behavior of the other.

Two free safety nets before applying a manifest:

```bash
# What will change, exactly? (compares cluster state with the file)
kubectl diff -f deployment.yaml

# Server-side validation (admission webhooks, schemas, quotas), nothing persisted
kubectl apply -f deployment.yaml --dry-run=server
```

`--dry-run=client` only validates the format; only `--dry-run=server` goes through the API server and its admission webhooks, so it sees the real errors.

## Quick diagnosis

```bash
# Immediate overview
kubectl get pods,svc,deploy,ingress -n <ns> -o wide

# Only what is not running
kubectl get pods -A --field-selector=status.phase!=Running

# What's wrong? Latest events at the bottom
kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -30

# Pod that refuses to start: the Events section is at the bottom of describe
kubectl describe pod <pod> -n <ns> | tail -40

# Restarting pod: logs of the PREVIOUS instance (the one that crashed)
kubectl logs <pod> -n <ns> --previous

# Real-time logs across several pods
kubectl logs -n <ns> -l app=<name> -f --max-log-requests=10
```

The order matters. `get` answers "what?", `describe` answers "why?" (events, last termination reason, probes), `logs --previous` answers "what did the application say before dying?". Without `--previous` you read the brand-new instance's logs, which usually have nothing to say.

| Status in `get pods` | What it means | First command |
|---|---|---|
| `Pending` | not scheduled (resources, taints, PVC) | `describe pod`, Events section |
| `ImagePullBackOff` | image not found or registry secret missing | `describe pod` |
| `CrashLoopBackOff` | the container starts then crashes | `logs --previous` |
| `OOMKilled` (in `describe`) | memory limit exceeded | see my OOMKill article |
| `Terminating` stuck | finalizer or unreachable node | `get pod -o yaml`, `finalizers` field |

## The cluster in 3D: the real effect of each command

Reading a cheatsheet doesn't tell you what a command *does* to the cluster. The model below replays Thursday evening's scenario: a faulty v2 release is deployed, two pods are in `CrashLoopBackOff`, and you need to free a node for maintenance.

[[viz:k8s-cluster]]

Play it in this order: `get`, `describe`, then try `drain` with the PodDisruptionBudget enabled. The drain fails as long as the release isn't fixed. That is not a bug: it's the PDB doing its job, and it's why `rollout undo` comes before `drain`.

## Access and debug

```bash
# Shell in a pod
kubectl exec -it <pod> -n <ns> -- /bin/sh

# No shell in the image (distroless)? Ephemeral container (stable since K8s 1.25)
kubectl debug -it <pod> -n <ns> --image=nicolaka/netshoot --target=<container>

# Debug on a COPY of the pod: the production original is left untouched
kubectl debug <pod> -n <ns> -it --copy-to=<pod>-debug --image=busybox --share-processes

# Copy a file from/to a pod
kubectl cp <ns>/<pod>:/app/logs/error.log ./error.log
kubectl cp ./config.yaml <ns>/<pod>:/tmp/config.yaml

# Port-forward to test locally
kubectl port-forward -n <ns> svc/<service> 8080:80
```

> [!NOTE]
> `kubectl cp` relies on `tar` inside the container: it fails on distroless images. In that case use an ephemeral container with `--target` (it shares the process namespace, so you can read files through `/proc/<pid>/root/...`).

> [!WARNING]
> `kubectl exec` in production leaves a trace in audit logs, and an interactive shell on a pod serving traffic is an open door to non-reproducible changes. If you fix something by hand in a pod, it disappears at the next restart: put it back in the manifest.

## Manipulations: cordon, drain, rollout

This is where a mistake is expensive. The three commands below do not do the same thing, and mixing them up is the most common cause of incidents I have seen.

```bash
# cordon: marks the node "unschedulable". Existing pods do NOT move.
kubectl cordon <node>

# drain: cordon + gradual eviction of pods (honors PodDisruptionBudgets)
kubectl drain <node> --ignore-daemonsets --delete-emptydir-data --timeout=300s

# Put the node back in service after maintenance
kubectl uncordon <node>
```

`drain` always starts with a cordon, then evicts pods through the eviction API, which **honors PodDisruptionBudgets**. That is the difference with a brutal `kubectl delete pod`. `--ignore-daemonsets` is mandatory as soon as a DaemonSet runs on the node (log agents, CNI), and `--delete-emptydir-data` accepts losing the content of `emptyDir` volumes, which is intentional but worth knowing.

A minimal PodDisruptionBudget, to have on every multi-replica service:

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: api
  namespace: payments
spec:
  minAvailable: 4        # or maxUnavailable: 1
  selector:
    matchLabels:
      app: api
```

> [!WARNING]
> An overly strict PDB (`minAvailable` equal to the replica count) blocks every drain, hence every node update. A PDB on a 1-replica deployment does the same. The symptom: `Cannot evict pod as it would violate the pod's disruption budget`, in a loop. The right answer is not to delete the PDB in a hurry but to understand why you don't have enough healthy pods, as in the model.

### Rollout and rollback

```bash
# Restart a deployment (rolling: no downtime IF replicas > 1 and a correct readinessProbe)
kubectl rollout restart deployment/<name> -n <ns>

# Follow progress, with a timeout: non-zero exit code on failure (useful in CI)
kubectl rollout status deployment/<name> -n <ns> --timeout=120s

# See the history and inspect a specific revision
kubectl rollout history deployment/<name> -n <ns>
kubectl rollout history deployment/<name> -n <ns> --revision=3

# Roll back to the previous deployment, or to a chosen revision
kubectl rollout undo deployment/<name> -n <ns>
kubectl rollout undo deployment/<name> -n <ns> --to-revision=3
```

Why `rollout undo` is the right first reflex when a release breaks: it switches back to the old ReplicaSet, already known, already tested, without depending on your CI pipeline. Old ReplicaSets are kept up to `spec.revisionHistoryLimit` (10 by default); do not set it to 0, you would delete your own escape route.

> [!TIP]
> Annotate each deployment with the reason for the change: `kubectl annotate deployment/<name> kubernetes.io/change-cause="v2.3.1: fix payment timeout"`. The `CHANGE-CAUSE` column of `rollout history` becomes readable, which is precious at 3 a.m.

```bash
# Quick scale (careful: if an HPA manages this deployment, it takes over again)
kubectl scale deployment/<name> -n <ns> --replicas=3
```

> [!WARNING]
> `--replicas=0` shuts the service down entirely. On an HPA-managed deployment, the HPA suspends autoscaling while the target is 0, and you must remember to re-enable it by going back to a positive value; conversely, a `--replicas=3` will be readjusted by the HPA within its min/max bounds. If the goal is to "pause" a workload, do it explicitly and tell people.

## Labels and selectors

```bash
# Add / remove a label
kubectl label pod <pod> -n <ns> debug=true
kubectl label pod <pod> -n <ns> debug-

# Find all pods with a label
kubectl get pods -A -l env=production,tier=frontend

# All pods on a given node
kubectl get pods -A -o wide --field-selector spec.nodeName=<node>
```

A useful troubleshooting trick: if you remove, on a pod, the label used by the Service (or ReplicaSet) selector, it leaves the traffic (or the ReplicaSet creates another one) but **stays alive**. It is the clean way to put a suspect pod in "quarantine" and examine it without it serving customers.

## Resources and quotas

```bash
# CPU/RAM consumption (requires metrics-server)
kubectl top pods -n <ns> --sort-by=cpu
kubectl top nodes

# Quotas and default limits of a namespace
kubectl describe resourcequota -n <ns>
kubectl describe limitrange -n <ns>

# What the node has really allocated (cumulated requests/limits)
kubectl describe node <node> | grep -A8 "Allocated resources"
```

`kubectl top` gives measured instantaneous consumption, not requests. A node can be "full" on the scheduler side (cumulated requests) while at 20% real CPU: `describe node` is what to read when a pod stays `Pending` with `Insufficient cpu`.

## Secrets and ConfigMaps

```bash
# See a decoded secret
kubectl get secret <name> -n <ns> -o json | jq '.data | map_values(@base64d)'

# Create a secret from files
kubectl create secret generic <name> \
  --from-file=tls.crt=./cert.pem \
  --from-file=tls.key=./key.pem \
  -n <ns>

# Make a modified ConfigMap take effect
kubectl rollout restart deployment/<name> -n <ns>
```

Why the `rollout restart` after a ConfigMap change: mounted as a **volume**, the file eventually gets updated in the pod (with the kubelet's sync delay), but the application has to re-read it. Exposed as an **environment variable**, it is never refreshed: only a pod restart picks it up.

> [!WARNING]
> Base64 is not encryption: anyone who can `get secret` reads the secret. Restrict that right through RBAC (`kubectl auth can-i get secrets -n <ns> --as=<user>` to check) and never paste decoded output into a ticket or chat.

## Network debug

```bash
# Test connectivity from a temporary pod (deleted on exit)
kubectl run netcheck --rm -it --image=nicolaka/netshoot -- \
  curl -v http://my-service.namespace.svc.cluster.local:8080/health

# A Service without endpoints = selector matching no ready pod
kubectl get endpoints <svc> -n <ns>

# DNS resolution
kubectl run dnscheck --rm -it --image=busybox -- \
  nslookup my-service.namespace.svc.cluster.local
```

When a Service "does not answer", an empty `endpoints` list is cause number one: either the Service labels don't match the pods' labels, or no pod is `Ready` (failing readinessProbe). Test that before suspecting the network.

## Cleaning

```bash
# Delete failed or completed pods
kubectl delete pods -A --field-selector=status.phase=Failed
kubectl delete pods -A --field-selector=status.phase=Succeeded

# Force deletion of a pod stuck in Terminating
kubectl delete pod <pod> -n <ns> --grace-period=0 --force
```

> [!WARNING]
> `--force --grace-period=0` removes the object from the API **without waiting for confirmation that the container has stopped**. On a StatefulSet pod (database, message queue), you risk having two instances with the same identity and the same volume at the same time. Look for the cause first (`finalizers`, `NotReady` node); only use `--force` when you know the process is really dead.

## Aliases to put in your .bashrc

```bash
alias k='kubectl'
alias kgp='kubectl get pods'
alias kgpa='kubectl get pods -A'
alias kdp='kubectl describe pod'
alias klf='kubectl logs -f'
alias kex='kubectl exec -it'
alias kns='kubectl config set-context --current --namespace'
```

Avoid aliases that **modify** (`kdel`, `kscale`): an alias shortens typing, not thinking.

## My multi-cluster kubeconfig setup

```bash
# List / switch / read the context
kubectl config get-contexts
kubectl config use-context production-eu-west-1
kubectl config current-context

# Merge two kubeconfigs
KUBECONFIG=~/.kube/config-prod:~/.kube/config-staging \
  kubectl config view --flatten > ~/.kube/config.new && mv ~/.kube/config.new ~/.kube/config
```

> [!TIP]
> I use [kubectx + kubens](https://github.com/ahmetb/kubectx) to switch context/namespace in one command, and I show the current context in my prompt (in red for prod). Essential when you manage 10+ clusters.

## Best practices, summarized

1. **Read the context before writing.** Explicit `--context` and `-n` on any command that changes anything.
2. **Read before write.** `get`, then `describe`, then `logs --previous` before touching the cluster.
3. **`diff` and `--dry-run=server` before `apply`.** See the change, have the API server validate it.
4. **`rollout undo` before long diagnosis.** If the latest release is suspect, roll back first, investigate afterwards.
5. **`drain` rather than `delete pod`**, with a PodDisruptionBudget on every multi-replica service.
6. **Fix causes, not symptoms.** No `--force` or corrective `exec` without putting the change back in the manifest (GitOps).
7. **A suspect pod gets quarantined** (label removal) rather than deleted: you keep the evidence.
8. **Document the `change-cause`** of every deployment: your future self, at 3 a.m., will thank you.
