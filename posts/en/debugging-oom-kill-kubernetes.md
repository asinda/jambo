---
title: "Hunting an OOMKill at 2 a.m.: methodology, real causes and best practices"
excerpt: "A pod restarting every 5 minutes, empty logs, a screaming pager. How to tell an OOMKill from an eviction, find the real cause (heap, leak, wrong limit) and lock the configuration so it never comes back."
translatedAt: "2026-12-05T09:00:00.000Z"
---

It's 2:17 a.m. PagerDuty alert: `CrashLoopBackOff` on the payment service. Restarts every 5 minutes, application logs stop dead, with no exception and no clean shutdown message. That is the classic signature of an **OOMKill**: the process never got the chance to write anything.

Before touching anything, you need to understand what Kubernetes actually does when memory runs out.

## What really happens

A container's memory is bounded by a Linux kernel **cgroup**, configured from `resources.limits.memory`. When the container tries to allocate beyond that limit and the kernel cannot reclaim anything (page cache, swap disabled), the kernel OOM killer sends a `SIGKILL` to the process. No `SIGTERM`, so no `preStop` hook, no flush, no log.

Two mechanisms are often confused:

| | OOMKill (cgroup) | Eviction (kubelet) |
|---|---|---|
| Trigger | the container exceeds **its** limit | the **node** runs out of memory |
| Who acts | the kernel, instantly | the kubelet, with a grace period |
| Sign | `Reason: OOMKilled`, exit code `137` | pod status `Evicted`, message `The node was low on resource: memory` |
| Remedy | the container's limit or consumption | badly sized requests, overloaded node |

Exit code `137` equals `128 + 9`: the process died on signal 9. That is a `SIGKILL`, but not necessarily an OOM (`kubectl delete --force` or a failing liveness probe produce the same code). So confirm the cause.

[[viz:oom-memory]]

In the model above, the blue cage is the limit and the coloured column is the real consumption. Raise the traffic peak until it exceeds the cage: that is exactly what our Java service saw. Then enable heap capping to see why it changes everything.

## Step 1: confirm the cause

```bash
kubectl get pods -n payments -l app=payment-svc
kubectl describe pod -n payments -l app=payment-svc | grep -A6 "Last State"
```

```
Last State:  Terminated
  Reason:    OOMKilled
  Exit Code: 137
  Started:   Wed, 15 Jan 2025 02:12:03 +0000
  Finished:  Wed, 15 Jan 2025 02:17:41 +0000
```

Five minutes thirty-eight seconds of life: the container ramps up, then dies. If the reason were `Error` or `Completed`, we would look elsewhere (probe, application crash).

When `describe` is not enough, the node's kernel log holds the OOM killer's trace, including the cgroup's memory breakdown:

```bash
kubectl debug node/<node> -it --image=busybox -- chroot /host dmesg -T | grep -i "killed process"
```

## Step 2: read the configuration in place

```bash
kubectl get deploy payment-svc -n payments \
  -o jsonpath='{.spec.template.spec.containers[0].resources}{"\n"}'
```

Result: `limits.memory: 256Mi`, for a Java service. The configuration had been copied from a Go microservice. A Go runtime fits in 256 Mi; a JVM does not even start comfortably with that: the heap is only part of the consumption.

What a JVM uses inside a container:

- the **heap** (`-Xmx`), the part we usually tune;
- the **metaspace** (loaded classes) and JIT-compiled code;
- **thread stacks** (≈ 1 Mi per thread, hundreds of threads for a web server);
- **native buffers** (Netty, NIO, database drivers).

Sizing rule: plan for **heap + 25 to 40%** for non-heap. A 768 Mi heap needs a limit close to 1 Gi, not 768 Mi.

## Step 3: look at the history, not just the instant

```promql
max by (pod) (
  container_memory_working_set_bytes{namespace="payments", container="payment-svc"}
) / on (pod) max by (pod) (
  kube_pod_container_resource_limits{namespace="payments", resource="memory", container="payment-svc"}
)
```

Use `working_set`, not `usage`: it is the value the kernel compares to the limit, since it excludes reclaimable page cache. Here the ratio had been hovering around **0.98 for three days**, with one more step at each night-time peak. A curve that climbs in steps and never comes down is a **leak**; a curve that plateaus near the limit and then drops is a **sizing** problem.

Here it was both: a limit that was too low, and a JVM that did not know it was in a container.

## Step 4: recover the logs of the dead instance

```bash
kubectl logs -n payments deploy/payment-svc --previous --tail=200
```

`--previous` reads the previous container's logs. With a pure OOMKill, the end of the file is cut off without any error. If you see `java.lang.OutOfMemoryError: Java heap space`, the JVM gave up **before** the kernel: the heap is too small, which is not an OOMKill in the cgroup sense. The diagnosis differs, and so does the fix.

## Step 5: fix without making it worse

The temptation is to double the limit. That hides a leak for a few days and weakens the node. A clean fix in three parts:

```yaml
resources:
  requests:
    memory: "768Mi"
    cpu: "250m"
  limits:
    memory: "1Gi"
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/dumps"
volumeMounts:
  - { name: dumps, mountPath: /dumps }
```

- `MaxRAMPercentage=75`: the heap follows the **container limit** (JDK 10+ reads the cgroup by default, but only if you don't override it with a forgotten fixed `-Xmx`);
- `ExitOnOutOfMemoryError`: prefer a clean restart over a half-dead JVM still answering probes;
- `HeapDumpOnOutOfMemoryError`: the only way to turn "it leaks" into "here is the leaking object" (analyse with Eclipse MAT).

Apply, then check that the `working_set` curve stays under 80% for at least one full traffic cycle, not just five minutes after deployment.

## Best practices to remember

> [!IMPORTANT]
> Measure before sizing. A limit copied from another service is a debt paid at 2 a.m.

1. **Requests = p50 usage, limits = p99 + margin.** Requests that are too low let the scheduler pack pods, which causes evictions.
2. **Memory: limit = request** for critical workloads. You get the `Guaranteed` QoS class, the last to be evicted under pressure.
3. **Don't limit CPU the same way.** Exceeding memory kills; exceeding CPU slows down (throttling). Many teams set CPU requests and drop the limit.
4. **Alert at 80% of the limit**, not at the pod's death. A pod hugging its limit for three days is an alert, not an incident.
5. **Watch restarts**, not just memory:

```promql
increase(kube_pod_container_status_restarts_total{namespace="payments"}[1h]) > 3
```

6. **Enable heap dumps** on a volume (`emptyDir` is enough) before the incident, not during it.
7. **Load-test** with realistic limits in pre-production: a night-time peak is predictable.
8. **Evaluate the VPA** in `Off` or `Initial` mode: it recommends values from real history without restarting your pods.

> [!WARNING]
> `kubectl top` shows the instantaneous working set, refreshed about every 15 seconds. A 2-second spike that kills the pod will never show up there: rely on Prometheus metrics and `dmesg`.

## One-liners to keep handy

```bash
# Every OOMKilled pod in the cluster
kubectl get pods -A -o json | jq -r '.items[] | select(.status.containerStatuses[]?.lastState.terminated.reason=="OOMKilled") | "\(.metadata.namespace)/\(.metadata.name)"'

# Memory pressure per node
kubectl describe nodes | grep -E "^Name:|MemoryPressure"

# Biggest consumers
kubectl top pods -A --sort-by=memory | head -20

# A pod's QoS class
kubectl get pod <pod> -o jsonpath='{.status.qosClass}{"\n"}'
```

2:47 a.m. The service is stable, the curve has stopped climbing in steps. The next day, a ticket opens to audit **every** `resources` block in the cluster: that is where the real gain lies.
