---
title: "OpenSearch 3.3: what it changes for a platform operator"
excerpt: "I have operated OpenSearch in production for 3 years, first on Airbus's ELK platform, now on a PaaS platform. What 3.3 concretely changes for someone running clusters day to day, plus the shard and replica fundamentals no minor release replaces."
translatedAt: "2026-12-06T09:00:00.000Z"
---

When OpenSearch ships a minor release, I read the release notes the way I read a post-mortem: looking for what will hit me in production. Here is my operator's filter on 3.3, followed by what I think matters more than any new feature: how a cluster spreads its data and reacts to a failure.

## The real change: unified Discover (preview)

The new Discover interface brings logs, metrics and traces together in a single view. It sounds cosmetic, but it changes the workflow during an incident.

**Before (OpenSearch 2.x):** during a P1 incident, I juggled three tabs: Discover for logs, Metrics Analytics for time series, Trace Analytics for distributed tracing. Stitching a mental timeline across the three is useless cognitive work under stress.

**After:** a single view, immediate visual correlation. If a latency spike shows up in the metrics at 14:03, I can see the matching logs and traces right away without switching tabs.

The feature is in **preview** in 3.3, with a stable version expected later. I enabled it on our staging environment:

```yaml
# opensearch_dashboards.yml
newUX.enabled: true
discover.newUX: true
```

> [!NOTE]
> The exact names of these configuration keys change from one version to another during the preview. Check them against the documentation for your version before copying them to production.

My verdict after 2 weeks: the interface is faster than the old Discover on indexes of 50 GB and more, probably thanks to query-side optimizations. A few display bugs on nested fields, nothing blocking.

## Multiple data sources: finally usable

The _Multiple Data Sources_ feature has existed since 2.x, but it was fragile. 3.3 clearly stabilizes it. In our architecture, we have three clusters:

- `prod-eu-west`: production logs and metrics
- `staging-cluster`: test environment
- `archive-cluster`: logs archived for more than 90 days

Before, comparing a production error with its context in staging required two Dashboards, two tabs, two connections. The feature is enabled on the Dashboards side, then sources are declared from the management interface:

```yaml
# opensearch_dashboards.yml
data_source.enabled: true
# Source credentials are encrypted with a key you provide:
# data_source.encryption.wrappingKeyName / wrappingKeyNamespace / wrappingKey
```

**Operational use case:** when a dev tells me "it works in staging but not in prod", I build a comparison dashboard with both sources side by side. It takes 3 minutes instead of 20.

> [!WARNING]
> Current limitation: alerts cannot yet aggregate across multiple sources. A rule like "alert if 500 errors > X on all clusters" still requires one alert per cluster. And a service account that reaches several sources is an attack surface: give it the most restricted role possible on each cluster.

## Apache Calcite as the PPL engine: impact on existing queries

PPL (Piped Processing Language) is OpenSearch's pipe-style query language. 3.3 relies on Apache Calcite as its engine.

```ppl
source=logs
| where level = "ERROR"
| stats count() as errors by service
| sort - errors
| head 10
```

The syntax does not change, but execution of complex aggregations improves noticeably: our analytics queries that took 8 to 12 seconds drop to 3-5 seconds on our production indexes.

> [!IMPORTANT]
> Some non-standard PPL functions may behave differently with Calcite. Replay your library of favorite queries on staging before migrating. We had a case of `strftime()` returning a slightly different date format, enough to break a dashboard that parsed the output.

## Agentic AI: not for tomorrow in prod, but worth watching

OpenSearch 3.3 exposes _agentic search_ and _agentic memory_ APIs to plug LLMs into your data.

```python
# Example: neural search on your logs
client.search(
    index="logs-prod",
    body={
        "query": {
            "neural": {
                "content": {
                    "query_text": "which errors appeared after the 2 p.m. deployment?",
                    "model_id": "<registered model id>"
                }
            }
        }
    }
)
```

Honestly, I do not yet see how to fit this into a mature on-call workflow. LLMs hallucinate, and in a P1 incident you want facts, not probabilistic suggestions. For non-critical analytics (understanding a performance bug after the fact, summarizing a week of logs), it has potential. I am watching adoption for 6 months before testing it under real conditions.

## What no minor release replaces: shards, replicas and cluster status

All these new features rely on a cluster that has to stay up. Of the OpenSearch incidents I have handled, a large majority came not from a feature but from a misunderstanding of how shards are distributed. A reminder of the rules of the game.

An index is split into **primary shards**. Their number is fixed when the index is created: changing it afterwards requires a `_split`, a `_shrink` or a reindex. Each primary can have **replicas**, copies that serve both fault tolerance and read throughput. The number of replicas, on the other hand, can be changed live:

```bash
PUT logs-prod-2026.05/_settings
{ "index": { "number_of_replicas": 1 } }
```

The fundamental allocation rule: a replica is **never** placed on the same node as its primary (or as another copy of the same shard). That is what makes a node failure survivable, and it is also why a single-node cluster with one replica requested stays yellow permanently.

| Status | Meaning | Consequence |
|---|---|---|
| **green** | all primaries and replicas are assigned | nominal |
| **yellow** | all primaries are assigned, some replicas are not | data is complete, but no more redundancy on those shards |
| **red** | at least one primary is unassigned | that shard's data is unavailable, writes to it fail |

[[viz:opensearch-cluster]]

In the model: with 0 replicas, losing a single node turns the cluster red, because the primaries it held have no copy. With 1 replica, the same failure gives yellow: replicas are promoted to primaries, data stays complete. Then enable reallocation to watch the cluster rebuild redundancy on the remaining nodes.

### A concrete case: sizing before the failure

Take a 120 GB index, 6 primary shards, 1 replica, on 3 data nodes. That is 12 copies of 20 GB, so 240 GB on disk, 80 GB per node. If one node goes down, the remaining two must absorb 120 GB each once the replicas are rebuilt. The **disk watermarks** apply at that point: by default 85% (no new shards allocated to the node), 90% (the cluster tries to move shards away) and 95% (affected indexes become read-only). A cluster sized "just right" at 80% occupancy on 3 nodes does not survive losing one: it stays yellow and stuck, for lack of room to rebuild.

### What happens when a node goes down

1. The replicas of the lost primaries are **promoted** to primaries: within seconds, no more unavailability, yellow status.
2. The cluster waits `index.unassigned.node_left.delayed_timeout` (1 minute by default) before rebuilding the missing copies elsewhere. This avoids moving terabytes for a 30-second restart.
3. After that delay, copies are rebuilt on the remaining nodes, which generates significant network and disk traffic.

To diagnose, three commands almost always suffice:

```bash
GET _cluster/health?pretty
GET _cat/shards?v&h=index,shard,prirep,state,node,unassigned.reason
GET _cluster/allocation/explain
```

`_cluster/allocation/explain` explains why a given shard is unassigned (disk full, allocation rule, missing node). It is the first reflex on a yellow or red status, before any manual action.

> [!WARNING]
> The **oversharding** trap: 200 small shards of 500 MB cost far more (heap, cluster state, result merging time) than about twenty shards of 30 GB. Aim for shards on the order of 10 to 50 GB depending on the use case, and keep an eye on `cluster.max_shards_per_node` (1000 by default), which you will reach faster than expected with daily indexes.

> [!TIP]
> For rolling upgrades, temporarily restrict allocation before stopping a node, then restore it after it returns. Without that, the cluster starts rebuilding copies you will get back 2 minutes later anyway.
>
> ```bash
> PUT _cluster/settings
> { "persistent": { "cluster.routing.allocation.enable": "primaries" } }
> # ... restart the node, wait for it to come back ...
> PUT _cluster/settings
> { "persistent": { "cluster.routing.allocation.enable": null } }
> ```

## Best practices

1. **At least 1 replica** on any index that matters. Zero replicas means zero tolerance: a node failure means red.
2. **Three dedicated cluster manager nodes** to guarantee a quorum of 2: a cluster manager shared with the data workload ends up saturated at the worst moment.
3. **Size for losing a node**, not for nominal operation: the remaining nodes must absorb every copy below the disk watermarks.
4. **Shards of 10 to 50 GB**, with the primary count chosen at creation (or through an index template) based on expected volume.
5. **Read `_cluster/allocation/explain`** before acting manually on a yellow or red status.
6. **Alert on persistent yellow** (more than 15 minutes) and on red immediately: a yellow that lasts is the next red.
7. **Tested snapshots** to an external repository: a replica protects against a node failure, not against a deletion or a corruption.
8. **Validate every minor release on staging** with your real PPL queries and dashboards, as with Calcite.

## What really interests me going forward

- **Discover in GA** (not just preview)
- **Multi-source alerts** (a critical gap for multi-cluster architectures)
- **Improved Snapshot Management**: the current one is functional but verbose to configure

OpenSearch keeps catching up with Elasticsearch on features. On the workloads I operate (logs, metrics, traces), 3.3 is a solid update. Migration recommended once validated on staging.

---

*I operate OpenSearch on Kubernetes on a production PaaS platform. If you have questions about K8s deployment or multi-cluster architecture, comments are open.*
