---
title: "Post-mortem: 4 hours of unavailability due to a missing index"
excerpt: "How a seemingly innocuous database migration caused 4 hours of service degradation, what we learned about detection, diagnosis and safe migrations, and what we changed so it doesn't happen again."
translatedAt: "2026-12-06T09:00:00.000Z"
---

**Severity**: P1  
**Duration**: 4h12 (14:33 → 18:45 UTC)  
**Impacted services**: main API, customer portal  
**Users affected**: ~12,000

This document follows the **blameless** post-mortem rule: we describe what the system and our processes allowed, not who pressed which button. The person who ran the migration followed the procedure in force; the procedure was what was insufficient.

---

## Summary

A migration adding a `tenant_id` column to an `orders` table of 45M rows blocked the table for about 7 seconds, causing a cascade of timeouts and saturating the connection pool. Recovery took more than 4 hours: the deployed code systematically filters on the new column, which had **no index**, and every query became a sequential scan of the whole table. The problem was not caught before going live because the staging environment only held 50,000 rows.

---

## Timeline

| UTC time | Event |
|---|---|
| 14:30 | Start of v4.8.2 deployment (code + migration) |
| 14:33 | Alert: p99 latency > 5s on `/api/orders` |
| 14:36 | PagerDuty triggered, team mobilized |
| 14:41 | Rollback of deployed code, no improvement |
| 15:02 | Migration identified as probable cause |
| 15:15 | Analysis: lock released but queries still slow |
| 15:40 | Missing index on `tenant_id` discovered |
| 16:10 | `CREATE INDEX CONCURRENTLY` started (2 hours estimated) |
| 18:45 | Index created, latencies back to normal |

Four phases can be read in this timeline, and each has its own retrospective question: **detection** (how long did users suffer before we knew?), **diagnosis** (which hypotheses did we test, and in what order?), **mitigation** (what actually limited the damage?) and **resolution** (how do we know it's over?).

Move the cursor below: it replays the incident with p99 latency, error rate and cumulative failed requests, and shows at each step what a good post-mortem should record. Then enable the alert to see what the detection delay changes.

[[viz:incident-timeline]]

---

## Root cause

### What happened

The `20250302_add_tenant_id.sql` migration, run by our migration tool in **a single transaction**:

```sql
ALTER TABLE orders ADD COLUMN tenant_id UUID;
UPDATE orders SET tenant_id = '...';  -- default value for 45M rows
ALTER TABLE orders ALTER COLUMN tenant_id SET NOT NULL;
```

Each line of this script is a different trap:

- `ADD COLUMN` without a default is nearly instantaneous, but it takes an `ACCESS EXCLUSIVE` lock on the table. If a long transaction is already running, this lock request **waits in the queue, and all subsequent queries wait behind it**, even plain `SELECT`s. That mechanism, not the duration of the `ALTER` itself, turns a "fast" operation into an outage.
- The `UPDATE` of a 45M row table rewrites every row (one new version per row in PostgreSQL), generates a huge volume of WAL and dead tuples, and holds its row locks until the end of the transaction.
- `SET NOT NULL` scans the whole table to check the constraint, **under an `ACCESS EXCLUSIVE` lock**.

> [!NOTE]
> Correction to the first version of this document: I attributed the lock to `ADD COLUMN ... DEFAULT` on PostgreSQL < 14. That was inaccurate. Since PostgreSQL 11, adding a column with a **constant** default no longer rewrites the table. What is expensive is the massive `UPDATE` and the `SET NOT NULL`. The lesson is the same, but it may as well be accurate.

### Why the index was missing

The application code systematically filters by `tenant_id` (it's the heart of our multi-tenant isolation). Without an index, each query does a sequential scan over 45M rows. With 200 req/s, the connection pool (20 connections max) was saturated within seconds: each query held a connection for more than 4 seconds.

```sql
-- The most frequent query, without an index:
EXPLAIN ANALYZE SELECT * FROM orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50;

-- Result: Seq Scan on orders (cost=0.00..890234.56 rows=12 width=384)
--         Actual time: 4231.456..4245.123 ms
```

A quick calculation shows the effect of a pool: 20 connections, 4.2 s queries, so a maximum throughput of about 20 / 4.2 ≈ **5 requests per second** for a traffic of 200. Everything else queues up, then times out. The failure is not gradual: as soon as capacity drops below load, the queue explodes.

> [!IMPORTANT]
> The code rollback (14:41) changed nothing, and in hindsight that was predictable: **an application rollback does not undo a schema migration**. Here, it was a database state, not the code, that caused the problem. A migration must be treated as a separate deployment, with its own rollback plan.

### Why it went to production

1. The staging environment only had 50,000 rows: the query took 12 ms there, and a sequential scan of 50,000 rows remains imperceptible.
2. The migration review had no formal checklist: we reviewed the syntax, not the impact at volume.
3. No load test after the migration.
4. No signal measured sequential scans: they were invisible as long as they stayed fast.

---

## Detection and diagnosis: what we did well and badly

**Well**: the p99 alert fired within 3 minutes (14:33), the pager 3 minutes later. Without it, we would have learned it from customers.

**Less well**: 64 minutes between the page (14:36) and the discovery of the index (15:40). The path was: suspect the code (rollback), then the migration, then the lock, and finally execution plans. Here is the reflex that would have shortened all of this: when latency rises, look at **what the database is doing right now**, before any hypothesis.

```sql
-- Who has been working for more than 5 seconds, and who is waiting for whom?
SELECT pid, now() - query_start AS duration, state, wait_event_type, wait_event,
       pg_blocking_pids(pid) AS blocked_by, left(query, 80) AS query
FROM pg_stat_activity
WHERE state <> 'idle' AND now() - query_start > interval '5 seconds'
ORDER BY duration DESC;

-- Tables most scanned sequentially
SELECT relname, seq_scan, seq_tup_read, idx_scan
FROM pg_stat_user_tables
WHERE seq_scan > 0
ORDER BY seq_tup_read DESC
LIMIT 10;
```

A list of identical queries, active for more than 4 seconds on `orders` with no `wait_event` of type `Lock`, points straight to an execution plan rather than a lock.

> [!TIP]
> Keep this query in the on-call runbook, with the threshold and the expected reading of each column. A diagnosis that requires thinking at 3 a.m. is a diagnosis you miss.

---

## Mitigation: creating the index without making the incident worse

A regular `CREATE INDEX` blocks writes on the table for its whole duration. `CONCURRENTLY` lets writes continue, at the cost of a longer duration (two passes over the table, and waiting for existing transactions):

```sql
CREATE INDEX CONCURRENTLY idx_orders_tenant_created
  ON orders (tenant_id, created_at DESC);

-- Follow progress from another session
SELECT phase, blocks_done, blocks_total, tuples_done, tuples_total
FROM pg_stat_progress_create_index;
```

The index is composite, `(tenant_id, created_at DESC)`, to directly serve the `ORDER BY ... LIMIT 50` without a sort: an index on `tenant_id` alone would have been less efficient on the most frequent query.

> [!WARNING]
> `CREATE INDEX CONCURRENTLY` cannot run inside a transaction block (so not in a migration wrapped in a transaction by default), and if it fails or is cancelled it leaves an **invalid** index that keeps slowing down writes without serving reads. Check with `SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;` and remove it (`DROP INDEX CONCURRENTLY`) before retrying.

Creation time was estimated at 2 hours and finally took about 2h35, for a table of this size under write load. Planning that duration in advance (see best practices) would have let us communicate it honestly from the start: a wrong estimate is more corrosive to trust than a large, accurate one.

---

## What we changed

### Short term

- Added the missing index (done during the incident)
- Alert on sequential scans: monitoring of `pg_stat_user_tables.seq_scan` / `seq_tup_read` on large tables
- Latency alert, already in place, tightened:

```yaml
- alert: ApiLatencyP99High
  expr: |
    histogram_quantile(0.99,
      sum by (le, route) (rate(http_request_duration_seconds_bucket[2m]))
    ) > 1
  for: 2m
  labels:
    severity: page
  annotations:
    summary: "p99 > 1s on {{ $labels.route }}"
```

(Metric names depend on your instrumentation; what matters here is the 1 s threshold rather than 5 s, and a short `for`.)

### Medium term

**1. Mandatory migration review checklist**

```markdown
## Checklist before any migration
- [ ] Production data volume estimated (row count, size)
- [ ] Locks taken and estimated duration acceptable? (lock_timeout set)
- [ ] Required indexes created BEFORE the code depends on them
- [ ] SCHEMA rollback plan (not just code) tested
- [ ] Migration deployed separately from the code that uses it
- [ ] Communication to dependent teams
```

**2. Safe migration pattern for large tables**

First, a guard on locks, so a migration waiting for a lock fails instead of blocking the whole queue:

```sql
SET lock_timeout = '3s';
SET statement_timeout = '15min';
ALTER TABLE orders ADD COLUMN tenant_id UUID;  -- instantaneous, nullable
```

Then a batched backfill **with a commit per batch**. Careful: a `DO $$ ... $$` block runs in a single transaction, so it releases nothing between batches. You need a procedure and a `CALL` outside any transaction:

```sql
CREATE PROCEDURE backfill_tenant_id() LANGUAGE plpgsql AS $$
DECLARE n INT;
BEGIN
  LOOP
    UPDATE orders SET tenant_id = '...'
    WHERE id IN (
      SELECT id FROM orders WHERE tenant_id IS NULL ORDER BY id LIMIT 10000
    );
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n = 0;
    COMMIT;              -- releases locks, lets VACUUM breathe
    PERFORM pg_sleep(0.1);
  END LOOP;
END $$;

CALL backfill_tenant_id();
```

Then the index, outside a transaction, and the constraint last. On PostgreSQL 12+, a `CHECK` constraint validated beforehand lets `SET NOT NULL` skip the table scan:

```sql
CREATE INDEX CONCURRENTLY idx_orders_tenant_created ON orders (tenant_id, created_at DESC);

ALTER TABLE orders ADD CONSTRAINT orders_tenant_nn CHECK (tenant_id IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_tenant_nn;   -- light lock, reads/writes continue
ALTER TABLE orders ALTER COLUMN tenant_id SET NOT NULL;    -- fast thanks to the validated constraint
ALTER TABLE orders DROP CONSTRAINT orders_tenant_nn;
```

**3. Staging with real-size data**

We anonymize and load a production dump (10% by default, 100% for critical migrations). With those volumes, the `EXPLAIN` of the faulty query shows the `Seq Scan`: the incident becomes visible in staging.

---

## What we will never do again

> "The fact that it works in staging doesn't mean anything if staging doesn't have the same order of magnitude of data as prod."

---

## Best practices to remember

1. **A migration is a deployment.** It has its own rollback plan, independent of the code's.
2. **Always set `lock_timeout`** (a few seconds) before an `ALTER TABLE` on a hot table: a loud failure beats a pile-up of queued queries.
3. **Backfill in batches with a commit**, never in one statement over tens of millions of rows.
4. **Create the index before the code uses it**, with `CONCURRENTLY`, outside a transaction, and check `indisvalid`.
5. **Test with realistic volumes**: an execution plan that changes with size is invisible on 50,000 rows.
6. **Alert on the symptom (p99, errors) AND on the probable cause** (sequential scans, lock waits).
7. **Faced with latency, look at `pg_stat_activity` before making hypotheses.**
8. **Estimate and announce durations honestly** during the incident, and re-evaluate as you go.
9. **Every post-mortem action has an owner, a deadline and a way to verify it is done.**

---

## Impact Metrics

- **Monthly SLA**: 99.97% → 99.42% (SLA broken)
- **Failed requests**: ~2.3M
- **Estimated revenue impacted**: confidential

---

## References

- [Zero-downtime migrations with PostgreSQL](https://gist.github.com/jcoleman/1e6ad1bf8de454c166da)  
- [PostgreSQL: ALTER TABLE and locking](https://www.postgresql.org/docs/current/sql-altertable.html)
- [PostgreSQL: CREATE INDEX (CONCURRENTLY)](https://www.postgresql.org/docs/current/sql-createindex.html)
