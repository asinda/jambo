---
title: "MongoDB Ops Manager HA in production: replica sets, sharding and PBM, what they don't tell you"
excerpt: "18 months operating MongoDB 8.0 with Ops Manager on a mission-critical PaaS platform. Elections, write concern and silent data loss, sharding pitfalls, and why PBM replaced mongodump in our backup strategy."
translatedAt: "2026-12-06T09:00:00.000Z"
---

When I was handed the MongoDB platform in production, the cluster was running standalone with `mongodump` backups scheduled through cron. Functional. Fragile. Not scalable. The first incident (a disk full at 3 a.m., a six-hour restore) did the rest of the convincing.

18 months later: multi-AZ replica sets, sharding on the critical collections, Ops Manager 8.0 with full automation, and PBM for consistent backups with point-in-time restore. Here is what I learned, starting with the topic that hurts the most when you discover it during an incident: what really happens when the primary goes down.

## What really happens when the primary goes down

A replica set is a primary that receives writes and logs them in the **oplog**, plus secondaries that replay that oplog. When the primary disappears, the secondaries notice through heartbeats (every 2 seconds by default), wait for `electionTimeoutMillis` (10 seconds by default), then hold an **election**. To win, a candidate needs the votes of a **majority of voting members**, not a majority of the members that are alive.

| Voting members | Majority needed | Failures tolerated |
|---|---|---|
| 3 | 2 | 1 |
| 5 | 3 | 2 |
| 2 | 2 | 0 (avoid) |
| 4 | 3 | 1 (no better than 3) |

That is why we deploy an **odd** number of voters: the fourth one does not tolerate one more failure than the third. In practice, a full failover (detection, election, drivers rediscovering the topology) takes on the order of 10 to 15 seconds. During that window, the replica set accepts no writes.

The trap is not the election duration. It is what happens to the writes that were in flight.

[[viz:mongo-replica]]

In the model above, try this scenario: turn replication lag on, write two batches with `w:1`, kill the primary. The client received an acknowledgement for documents the new primary has never seen. Do the same thing with `w: "majority"`: the last batch stays pending acknowledgement, and nothing that was acknowledged is lost.

### Write concern: the difference between "acknowledged" and "durable"

With `w:1`, the primary answers "OK" as soon as it has written locally. If it dies before a secondary has copied the oplog entry, the new primary does not have that write. When the old primary comes back, it detects that it holds operations the rest of the replica set does not know about and **rolls them back** to resynchronize. The affected documents are written as BSON files in the `rollback/` directory of the `dbPath`, so you can recover them by hand, but the application has already considered the write successful.

With `w: "majority"`, the primary only answers once the write is present on a majority of the data-bearing voting members. A majority write survives an election by construction: at least one of the members that received it takes part in the majority that elects the new primary.

```javascript
// Critical write: durable, with a time bound so it does not block forever
db.payments.insertOne(
  { orderId: "A-1042", amount: 129.9, status: "captured" },
  { writeConcern: { w: "majority", j: true, wtimeout: 5000 } }
)
```

On the connection string side, we set it once and for all rather than counting on each developer's discipline:

```
mongodb://app:***@mongo-1:27017,mongo-2:27017,mongo-3:27017/proddb
  ?replicaSet=rs0
  &w=majority
  &retryWrites=true
  &readConcernLevel=majority
```

`retryWrites=true` lets the driver automatically replay a write once if it was interrupted by an election (it is the default in recent drivers, but I prefer to see it written down). It does not replace write concern: a retry replays the write, it does not resurrect one that was rolled back.

> [!WARNING]
> Since MongoDB 5.0, the default write concern is `majority`, **unless** the deployment contains an arbiter and the data-bearing members do not exceed the majority of voters (typically a PSA: primary, secondary, arbiter). In that case the default falls back to `w:1`, and you silently lose the guarantee without having changed anything. If you run a PSA, set `w: "majority"` explicitly, and know that as soon as the secondary goes down, those writes can no longer be acknowledged: the arbiter votes but stores no data.

> [!IMPORTANT]
> Measure before generalizing. `w: "majority"` adds the latency of a network round trip to a secondary. On our cross-AZ writes we went from roughly 2 ms to 5-8 ms at p99. For telemetry events or logs, we keep `w:1` knowingly. For payments and state changes, never.

## Why Ops Manager rather than Cloud Manager

The question comes up often. For a platform hosted on-premises with data sovereignty constraints, Cloud Manager (the SaaS version) was not an option. Ops Manager installs internally and handles deployment automation, rolling upgrades, backups and alerts from one central interface.

What the docs do not emphasize: **Ops Manager itself must be highly available**. We started with a single instance, and it was the first single point of failure we fixed. An unavailable Ops Manager does not break the clusters it manages (the agents keep the mongod processes running), but you get no automation, no alerts and no backups during the outage. What is worse than a clear-cut outage is that you only notice when you need it.

The final architecture:

```
Load balancer (health check on /monitor/health)
    └── Ops Manager: several application instances
    └── Application Database: dedicated 3-node MongoDB replica set
    └── Backup Daemons: several instances, snapshots on S3-compatible storage
```

> [!NOTE]
> The Ops Manager Application Database is a MongoDB like any other, with its own backup needs. It must **not** be hosted on the clusters it monitors: otherwise a cluster outage also takes down the tool you need to repair it.

## Replica sets: the settings that change everything in production

The default deployment works. In production, there are four settings we always adjust.

**`oplogSizeMB`.** By default, the oplog is 5% of free disk space, bounded between roughly 1 GB and 50 GB. On write-heavy workloads (our case with the logging platform), that is too tight. The criterion is not the size but the **oplog window**: the time covered between the oldest and the newest entry. A secondary that stays disconnected longer than that window can no longer catch up through the oplog: it must do a **full initial sync**, which saturates the network and the primary.

Sizing example: if the oplog grows by 2 GB per hour at peak, 50 GB gives about 25 hours of window. We check the real value with:

```javascript
rs.printReplicationInfo()
// configured oplog size:   51200MB
// log length start to end: 91440secs (25.4hrs)
```

And you can resize on the fly, without a restart:

```javascript
db.adminCommand({ replSetResizeOplog: 1, size: 51200 })  // in MB
```

**`votes` and `priority`.** In a two-datacenter deployment, we add a member in a third site so that losing a whole DC still leaves a majority. If that third site can only host an arbiter, keep the PSA limitation described above in mind. As soon as you can, prefer three data-bearing members spread over three sites. To make the promotion happen in the right DC, we set `priority: 0` on the member of the secondary DC: it votes and replicates, but cannot become primary.

```javascript
cfg = rs.conf()
cfg.members[2].priority = 0
cfg.members[2].tags = { dc: "secondary" }
rs.reconfig(cfg)
```

**`readPreference`.** For analytical queries and exports, we route to `secondaryPreferred` to relieve the primary. For us, analytics latencies dropped from 2-3 s to 400-500 ms.

```
mongodb://user:***@mongo-1:27017,mongo-2:27017,mongo-3:27017/proddb
  ?replicaSet=rs0
  &readPreference=secondaryPreferred
  &readPreferenceTags=dc:secondary
```

> [!WARNING]
> Reading from a secondary means reading potentially stale data. Never route to a secondary a read that immediately follows a write in the same user request ("I just paid, why is my order not showing up?"). Reserve this mode for workloads that tolerate a few seconds of lag.

**`maxStalenessSeconds`.** A complement to the previous one: `&maxStalenessSeconds=90` stops the driver from reading from a secondary that is too far behind. The minimum accepted value is 90 seconds.

## Sharding: when and how

We did not shard right away. **Premature sharding is the classic mistake**: it adds operational complexity (mongos, config servers, balancer) with no benefit on collections under 50 GB, and it makes every incident harder to read.

We sharded when two conditions were met:

1. A collection exceeded 100 GB with slow queries despite the indexes, and a working set that no longer fit in RAM;
2. The access patterns were clear (no systematic scatter-gather on the shard key).

The shard key choice is the most structuring decision. Before MongoDB 5.0 it was immutable. Today `reshardCollection` (5.0+) lets you change it and `refineCollectionShardKey` (4.4+) lets you add a suffix, but resharding a collection of several hundred GB is a long, resource-hungry operation: you plan it as a project, you do not run it "just to see".

We chose a **compound shard key** `{ tenantId: 1, createdAt: 1 }` rather than a hashed `_id`. Why:

- queries almost always filter on `tenantId`, so they target a single shard (a targeted query versus a scatter-gather across all shards is the difference between 20 ms and several hundred);
- `createdAt` in second position lets a large tenant be split into several chunks;
- the distribution is balanced because our tenants have comparable volumes.

```javascript
sh.enableSharding("proddb")
sh.shardCollection("proddb.events", { tenantId: 1, createdAt: 1 })
```

Classic pitfall: **jumbo chunks**. If a shard key value concentrates too much data (a huge tenant with a partition key that is too coarse), the chunk can no longer be split or migrated. The `createdAt` suffix solves this in our case. Conversely, **never put a monotonic field in first position** (a timestamp, an ObjectId): every insert lands on the last chunk, hence on a single shard, and you paid for a cluster to use one node.

> [!TIP]
> Before sharding, look at the real distribution with `db.events.getShardDistribution()` after a load test, and check with `explain()` that your main queries show `SINGLE_SHARD` and not `SHARD_MERGE` across all shards.

## PBM (Percona Backup for MongoDB) vs mongodump

`mongodump` has two fundamental problems in production:

1. **Not consistent on a sharded cluster**: each shard is dumped independently, and distributed transactions are not atomic in the backup;
2. **Not incremental**: every backup is a full one, hence slow and storage-hungry, and the restore (`mongorestore`) has to rebuild every index.

PBM solves both. It coordinates one agent per node (`pbm-agent`), takes consistent snapshots across the whole cluster and archives the oplog continuously to allow a **point-in-time** (PITR) restore to the second between two snapshots.

```yaml
# pbm-config.yaml
storage:
  type: s3
  s3:
    region: fr-east-1
    bucket: mongo-backups-prod
    endpointUrl: https://s3.internal.example
    credentials:
      access-key-id: "<injected by the secrets manager>"
      secret-access-key: "<injected by the secrets manager>"

pitr:
  enabled: true
  oplogSpanMin: 10

backup:
  compression: pgzip
  compressionLevel: 6
```

```bash
pbm config --file pbm-config.yaml
pbm backup                      # full snapshot, scheduled by cron (Sunday 02:00)
pbm status                      # state of agents, backups and PITR
pbm list                        # available snapshots and PITR ranges
```

Our policy: a full on Sunday at 02:00, PITR enabled continuously with 10-minute oplog slices, retention of 4 fulls (`pbm delete-backup --older-than 28d` as a scheduled task).

> [!IMPORTANT]
> A backup you have never restored is a hypothesis, not a backup. A PBM restore on a sharded cluster requires cutting application traffic (stopping the mongos or the applications), because it replaces data in place. Rehearse it on a test environment, never by discovering the procedure in the middle of an outage.

```bash
# Restore on a test environment
pbm restore --time="2026-04-14T10:30:00"
pbm status    # follow the progress
```

We run an automatic monthly restore test through a GitLab CI job: it restores the latest snapshot plus PITR on staging, then checks document counts and a sample of checksums on the critical collections. The job fails loudly if the gap exceeds a threshold.

## Alerting: the metrics that really matter

Prometheus and Grafana collect metrics through `mongodb_exporter`. The alerts we keep in production:

| Metric | Threshold | Reason |
|---|---|---|
| `mongodb_mongod_replset_member_health` | < 1 | Member down |
| Replication lag (`replset_member_replication_lag`) | > 30 s | Lagging secondary, risk for `majority` |
| Oplog window | < 12 h | Risk of a full resync |
| `mongodb_connections{state="current"}` | > 80% of max | Connection saturation |
| Write latency p99 | > 100 ms | Performance problem |
| PBM status | not `done` after the window | Failed backup |

Exact metric names depend on the exporter version: check them in your Prometheus before writing the rule.

The replication lag trap: an alert that fires at 3 a.m. because of an index build. Add a `for: 10m` condition rather than waking someone up for a 40-second spike.

## Best practices

1. **Odd number of voters**, spread over three failure domains (AZs or sites). A PSA is a stopgap, not a target.
2. **Set `w: "majority"`** in the connection string for the data that matters, and measure the latency cost before dropping it elsewhere.
3. **Size the oplog on the window, not on the volume**: aim for at least 24 h of window at peak and alert under 12 h.
4. **Shard only under constraint**: collection above 100 GB, known access patterns, shard key tested on realistic data.
5. **Never a monotonic field at the head of the shard key**; prefer a compound key that targets one shard and splits into chunks.
6. **Confine reads on secondaries** to workloads that tolerate lag, with `maxStalenessSeconds`.
7. **Back up with PBM (PITR enabled)** and **automate the restore test**: a backup that is not restored does not count.
8. **Host Ops Manager and its Application Database outside the clusters they monitor**, with their own HA.
9. **Rehearse the failure**: an `rs.stepDown()` during business hours validates your drivers and timeouts; a real outage at 3 a.m. is not the moment to find out.

## What we would do differently

**Ops Manager on Kubernetes.** We installed it on VMs. In hindsight, the MongoDB Enterprise Kubernetes operator would have simplified lifecycle management. Migrating from VMs is not trivial: it is an ongoing project.

**Oplog monitoring from day one.** We went through a full resync at 2 a.m. because the oplog window had dropped to 4 hours after a write spike. Since then, we alert under 12 h.

**Automated restore tests.** Added after the first real incident, not before. Testing the backup is worthless if you do not test the restore.

---

If you are setting up MongoDB in production and have questions about architecture or sizing, comments are open.
