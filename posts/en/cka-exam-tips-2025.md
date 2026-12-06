---
title: "CKA 2025: what I would have liked to know before taking the exam"
excerpt: "I passed the CKA in March 2025 with a score of 91%. My real prep notes: time strategy, the traps that cost points, the procedures to know by heart (etcd, upgrade) and how to split your study hours according to domain weights."
translatedAt: "2026-12-06T09:00:00.000Z"
---

Final score: **91%**. Remaining time: 8 minutes out of 120. Here's what I wish I'd known before starting.

## Exam format

- **Around 17 hands-on tasks** in a real terminal environment (the number varies from session to session).
- **120 minutes**: it's short, about **7 minutes per task** on average.
- **Passing score: 66%.**
- **Allowed documentation**: the official Kubernetes documentation (kubernetes.io/docs) and a few sites listed by the Linux Foundation. Re-read the up-to-date list before exam day.
- Each task is **partially** scored: 3 steps out of 4 done is better than nothing.

Domain weights (2025 curriculum):

| Domain | Weight |
|---|---|
| Troubleshooting | 30% |
| Cluster Architecture, Installation & Configuration | 25% |
| Services & Networking | 20% |
| Workloads & Scheduling | 15% |
| Storage | 10% |

> [!NOTE]
> The curriculum evolves: the 2025 one added, to my knowledge, topics such as Gateway API, Helm/Kustomize, CNI and CRDs/operators. The percentages above are the ones I saw; always check the official Linux Foundation curriculum before planning.

The model below turns these weights into columns: the cage height is the domain's weight, the solid part is your estimated mastery. Split your study hours with the sliders. It's a teaching model (mastery follows a flattening curve: the first hours pay more than the last ones), not a score prediction.

[[viz:cka-domains]]

What it shows well: troubleshooting alone is worth almost a third of the grade and takes the most hours to master. Studying storage to perfection (10%) while networking and troubleshooting stay shaky is the most common mistake.

## Setting up your terminal

First minute of the exam. Some items (the `k` alias, autocompletion) are often already configured: **check** before redefining them. Otherwise:

```bash
alias k=kubectl
export do="--dry-run=client -o yaml"
export now="--grace-period=0 --force"

source <(kubectl completion bash)
complete -F __start_kubectl k
```

And a minimal `~/.vimrc`: YAML hates tabs.

```vim
set expandtab tabstop=2 shiftwidth=2
```

These few lines pay for themselves within a few tasks: typing `k` instead of `kubectl`, completing resource names, avoiding an indentation error that costs 3 minutes of debugging.

## Imperative commands: don't write YAML by hand

The reflex that saves the most time: generate the skeleton with `$do`, then only edit what's needed.

```bash
# Pod
k run nginx --image=nginx $do > pod.yaml

# Deployment
k create deployment app --image=nginx --replicas=3 $do > deploy.yaml

# Service exposing a deployment
k expose deployment app --port=80 --target-port=8080 --type=ClusterIP $do > svc.yaml

# ConfigMap and Secret
k create configmap myconfig --from-literal=key=value $do
k create secret generic mysecret --from-literal=password=s3cr3t $do

# ServiceAccount, Role and RoleBinding
k create serviceaccount mysa -n mynamespace $do
k create role pod-reader --verb=get,list,watch --resource=pods $do
k create rolebinding pod-reader-binding --role=pod-reader --user=alice $do

# Change things without editing the YAML
k scale deployment app --replicas=5
k set image deployment/app nginx=nginx:1.27
k rollout undo deployment/app
k label node worker1 disktype=ssd
k taint nodes worker1 dedicated=gpu:NoSchedule

# Look up a field without leaving the terminal
k explain pod.spec.containers.resources
```

> [!TIP]
> `k explain <resource>.<field>` is faster than searching the web docs, and reflects the cluster's exact version. Use it whenever a YAML field escapes you.

## Troubleshooting (30%): where the exam is won

A method beats a hundred tricks: **observe first, hypothesize next, fix last**.

### Pod that won't start

```bash
k get pod <name> -o wide        # status, node
k describe pod <name>           # read the Events section at the bottom
k logs <pod>                    # container logs
k logs <pod> --previous         # previous container's logs (CrashLoopBackOff)
```

Quick status reading:

| Status | Frequent cause |
|---|---|
| `Pending` | insufficient resources, taint without toleration, unmatched `nodeSelector`, unbound PVC |
| `ImagePullBackOff` | wrong image name or tag, private registry without `imagePullSecrets` |
| `CrashLoopBackOff` | the application crashes (see `--previous`), wrong command, failing probe |
| `CreateContainerConfigError` | referenced ConfigMap or Secret doesn't exist |

### `NotReady` node

```bash
k describe node <name>          # Conditions section
ssh <node>
systemctl status kubelet
journalctl -u kubelet -n 50 --no-pager
```

Classic cause: the kubelet is stopped (`systemctl start kubelet` then `systemctl enable kubelet`) or its configuration is wrong (`/var/lib/kubelet/config.yaml`, or the service file). On the runtime side, `crictl ps -a` and `crictl logs` replace `docker` on current nodes.

### Control plane component down

Control plane components created by kubeadm are **static pods**: their manifests live in `/etc/kubernetes/manifests/`. A `kube-apiserver` that won't start almost always comes from a mistake in its manifest (a flag, a certificate path). The kubelet recreates the pod as soon as the file is fixed.

```bash
ls /etc/kubernetes/manifests/
crictl ps -a | grep kube-apiserver
crictl logs <id>
```

### Network problem, unreachable Service

```bash
k get svc,endpoints <service>     # empty endpoints = the selector matches no pod
k get pods --show-labels          # compare with the Service's selector
k run test --rm -it --image=busybox -- nslookup <service>.<namespace>
k -n kube-system get pods -l k8s-app=kube-dns
k get networkpolicies -A
```

> [!WARNING]
> A Service with no endpoints is almost always a **labels** problem: the Service's `selector` must match the **pod's** labels (not the Deployment's). Also check that `targetPort` matches the container's real listening port.

## Cluster Architecture (25%): procedures to know by heart

### etcd backup and restore

This task comes up very often. Certificate paths can be read from etcd's manifest, no need to memorize them:

```bash
grep -E "\-\-(cert-file|key-file|trusted-ca-file|data-dir|listen-client)" /etc/kubernetes/manifests/etcd.yaml
```

```bash
# Backup
ETCDCTL_API=3 etcdctl snapshot save /opt/backup/etcd.db \
  --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key

# Verification
ETCDCTL_API=3 etcdctl snapshot status /opt/backup/etcd.db --write-out=table

# Restore into a new data directory
# (with etcdutl on recent etcd versions, etcdctl on older ones)
etcdutl snapshot restore /opt/backup/etcd.db --data-dir=/var/lib/etcd-restore
```

The step people forget: after the restore, you must **point etcd at the new directory**, by editing, in `/etc/kubernetes/manifests/etcd.yaml`, the `hostPath` volume named `etcd-data` (`path: /var/lib/etcd-restore`). The kubelet then restarts etcd by itself; wait a minute before running `kubectl` again.

> [!IMPORTANT]
> Without changing the `hostPath`, the restore is done but **never used**: etcd keeps reading the old directory. It's the mistake that costs the most points on this task.

### Upgrading a cluster with kubeadm

A precise order, which many people reverse (**kubeadm first**, kubelet afterwards):

```bash
# On the control plane
apt-mark unhold kubeadm
apt-get update && apt-get install -y kubeadm=1.29.x-1.1
apt-mark hold kubeadm

kubeadm upgrade plan
kubeadm upgrade apply v1.29.x

# Then the node's kubelet and kubectl
k drain <control-plane> --ignore-daemonsets --delete-emptydir-data
apt-get install -y kubelet=1.29.x-1.1 kubectl=1.29.x-1.1
systemctl daemon-reload && systemctl restart kubelet
k uncordon <control-plane>
```

```bash
# On each worker: drain from the control plane, then on the worker
apt-get install -y kubeadm=1.29.x-1.1
kubeadm upgrade node
apt-get install -y kubelet=1.29.x-1.1
systemctl daemon-reload && systemctl restart kubelet
# then, from the control plane: k uncordon <worker>
```

Replace `1.29.x` with the requested version. Note the difference: `kubeadm upgrade apply` on the first control plane node, `kubeadm upgrade node` on the other nodes.

### RBAC

`k create role` and `k create rolebinding` (above), then verify with:

```bash
k auth can-i list pods --as alice -n mynamespace
```

## Workloads & Scheduling (15%)

Things to do quickly: a Deployment with an update strategy, a rollback, `requests`/`limits`, a `nodeSelector` or affinity, a `toleration` for a taint, a DaemonSet (generate a Deployment with `$do`, then change `kind` and remove `replicas`/`strategy`), a Job or CronJob (`k create job` / `k create cronjob`), liveness/readiness probes.

## Storage (10%)

```bash
k get pv,pvc,storageclass -A
```

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: my-pvc
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 1Gi
  storageClassName: standard
```

A PVC stays `Pending` when no PV matches: `storageClassName`, requested size larger than the PV's, or incompatible `accessModes`. With a `hostPath` PV, remember the path lives on **a single** node.

## Classic traps

1. **Forgetting `-n <namespace>`.** Many tasks target a non-`default` namespace: check on every command.
2. **Forgetting to switch context.** Each task gives a `kubectl config use-context <name>` command to copy-paste first.
3. **Losing 20 minutes on a 4% task.** Flag it, move on, come back if time allows.
4. **Not checking your work.** A `k get` or `k describe` after each task to confirm the expected state.
5. **Editing an existing pod.** Many fields are immutable: `k replace --force -f pod.yaml` deletes and recreates.
6. **Indentation mistakes in YAML.** That's the point of the `.vimrc` above.

## Time strategy

- **First pass (≈ 70% of the time)**: do everything quick and certain. Leave the long or uncertain tasks.
- **Second pass**: go back to the tasks you left, starting with those worth the most points.
- **Last ten minutes**: re-check the heavily weighted tasks (right namespace? right context?).

This discipline let me finish with 8 minutes to spare for a re-read: without it, time sunk into a single hard task is paid for on all the others.

## Study plan (4 weeks)

| Week | Focus |
|---|---|
| W1 | First Killer.sh mock exam: identify gaps |
| W2 | Revise weak domains (weighted by their weight) + hands-on labs |
| W3 | Second Killer.sh mock exam, work on timing |
| W4 | Light revision, rest for 2 days before the exam |

> [!TIP]
> Killer.sh (included with registration) is harder than the real exam. If you get through it with time to spare, you're ready. Redo it **without** looking at the solution: speed matters as much as the answer.

## Best practices to remember

> [!IMPORTANT]
> The exam doesn't test what you know, it tests what you can do **in seven minutes**. Speed is training, not talent.

1. **Study in proportion to weight**: troubleshooting and architecture account for more than half the grade.
2. **Generate, don't type**: `$do`, imperative commands, `k explain`.
3. **Context and namespace first**: copy `use-context` at the start of a task, add `-n`.
4. **Check every task** with a `get` or `describe`.
5. **Know the long procedures by heart**: etcd backup and restore (and the `hostPath` step), kubeadm upgrade in the right order.
6. **Split your time**: a fast first pass, a second one for the hard tasks.
7. **Train in real conditions**: two Killer.sh sessions, browser limited to the allowed documentation.
8. **Sleep**. Rest 2 days before: one more day of cramming doesn't replace a clear mind.

> [!WARNING]
> The exam rules (environment, allowed sites, number of tasks, Kubernetes version) evolve. Read the Linux Foundation's **Candidate Handbook** before booking your slot, not just these notes.

## Resources

- [Kubernetes Docs](https://kubernetes.io/docs): know it for navigation, not just content
- [Killer.sh](https://killer.sh): the best exam simulator
- A personal Taskfile with all my one-liners (to be published on this blog soon)
