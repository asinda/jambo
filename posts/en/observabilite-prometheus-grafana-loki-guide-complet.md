---
title: "Monitoring ≠ Observability: building the Prometheus + Grafana + Loki + Tempo stack"
excerpt: "Everyone says “we have Grafana, so we're observable”. Wrong. The real difference between monitoring and observability, a metrics + logs + traces stack on Kubernetes, and above all the traps that cost real money: cardinality, retention, queries that scan everything."
translatedAt: "2026-12-06T09:00:00.000Z"
---

The sentence I hear most often during infrastructure audits: “we have Grafana, so we have observability”. It's wrong, and the difference isn't semantic: it changes what you're able to do **during** an incident.

## Monitoring vs observability: the real difference

**Monitoring** answers questions defined in advance:

- CPU > 80%?
- Error rate > 1%?
- Pod in `CrashLoopBackOff`?

You anticipated these questions before the incident. You wrote the alerts. If something new breaks, something you didn't plan for, monitoring says nothing.

**Observability** lets you ask ad hoc questions, during the incident, of a system you didn't instrument with this exact failure in mind:

- Why does this request time out for this particular user?
- What changed between 2:00 pm and 2:05 pm?
- Which service calls which other service, with what latency?

The analogy I use in training: monitoring is the fire alarm, it tells you there's a fire. Observability is the camera, it shows you where the fire is, how it started and which way it's spreading.

> [!NOTE]
> Observability isn't a product you install. It's a property of the system: the quality of the signals it emits (consistent labels, correlation identifiers, traces) matters more than the number of dashboards.

## The three pillars, and why you need all three

```
┌─────────────────────────────────────────────────────────────┐
│                       OBSERVABILITY                         │
├──────────────┬─────────────────┬───────────────────────────┤
│   METRICS    │      LOGS       │          TRACES           │
│  Prometheus  │      Loki       │           Tempo           │
│              │                 │                           │
│  CPU, RAM    │  "ERROR 500 at  │  req → service A → B → C  │
│  p99 latency │   14:03 user X" │  latency per span         │
│  error rate  │  stack traces   │  exact bottleneck         │
└──────────────┴─────────────────┴───────────────────────────┘
                        │
                        ▼
                    GRAFANA ──► ALERTMANAGER ──► Slack / Zoom / PagerDuty
```

Each pillar answers a family of questions. A real incident chains them:

> **Alert**: p99 latency > 2 s on `/api/orders` (Prometheus → Alertmanager).
>
> **Finding**: it started at 2:03 pm, right after a deployment (metrics).
>
> **Apparent cause**: the logs show `connection pool exhausted` on `order-service` (Loki).
>
> **Root cause**: the trace shows `order-service` calls `inventory-service` 47 times per request instead of once: a cache regression (Tempo).

Without traces, you look at the database for 45 minutes. Metrics tell you **that** it's going badly, logs tell you **what**, traces tell you **where** and **why here**.

## Deployment architecture on Kubernetes

```
namespace: monitoring
  - prometheus      (metrics scraping, alert rules)
  - alertmanager    (alert grouping and routing)
  - grafana         (visualization, provisioned datasources)
  - loki            (log storage, indexes labels only)
  - log agent       (Grafana Alloy, DaemonSet on every node)
  - tempo           (trace storage)
  - otel-collector  (OpenTelemetry Collector: reception, sampling, export)
```

> [!NOTE]
> Many tutorials still use **Promtail** to collect logs. It is end-of-life in favor of **Grafana Alloy**: for a new install, start with Alloy (or the OpenTelemetry Collector) rather than Promtail.

### Prometheus: pull and service discovery

Prometheus works in **pull** mode: it fetches metrics from `/metrics` endpoints, your services don't push them. Handy: a dead service shows up immediately (`up == 0`).

Golden rule: discover targets through Kubernetes, not through a static list. With 200 services, a static list is unlivable.

```yaml
# prometheus.yml
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: kubernetes-pods
    kubernetes_sd_configs:
      - role: pod
    relabel_configs:
      # Only scrape pods annotated prometheus.io/scrape: "true"
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: "true"
      # Custom path (default: /metrics)
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
        action: replace
        target_label: __metrics_path__
        regex: (.+)
      # Replace the port with the annotated one
      - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]
        action: replace
        regex: ([^:]+)(?::\d+)?;(\d+)
        replacement: $1:$2
        target_label: __address__
      # Useful labels (bounded!)
      - source_labels: [__meta_kubernetes_namespace]
        target_label: namespace
      - source_labels: [__meta_kubernetes_pod_label_app]
        target_label: app
```

```yaml
# In the Deployment (pod template)
metadata:
  annotations:
    prometheus.io/scrape: "true"
    prometheus.io/port: "8080"
    prometheus.io/path: "/metrics"
```

> [!TIP]
> With the Prometheus Operator (or kube-prometheus-stack), you declare `ServiceMonitor` / `PodMonitor` objects instead: configuration becomes versioned and owned by each team, without touching `prometheus.yml`.

> [!WARNING]
> The `relabel_configs` trap: the port rule only works if **both** labels (`__address__` and the annotated port) are in `source_labels`, separated by `;`. A `(.+)` regex with `${1}:${2}` copied from an old example produces nothing valid. Check in the *Status → Targets* page.

### Cardinality: the hidden cost of everything else

A **time series** is a unique combination of a metric name and label values. Every active series uses memory in Prometheus (on the order of a few KB) and produces a sample at each scrape.

Take `http_requests_total{service, method, status, route}`:

- 40 services × 5 methods × 8 status codes × 25 routes = **40,000 series**. Reasonable.
- Add `user_id` (50,000 users): the theoretical combination exceeds a billion. In practice only combinations actually observed exist, but memory still explodes, queries slow down, and the day a marketing campaign brings 200,000 new visitors, Prometheus is killed by the kernel (see the OOMKill article).

[[viz:obs-stack]]

In the model, raise the cardinality: the metrics column grows, and so do RAM and query time. Lower the retention and you cut storage but not RAM: cardinality is paid in memory, retention is paid in disk.

How to watch it **before** it becomes a problem:

```promql
# Number of active series in the TSDB head
prometheus_tsdb_head_series

# Growth over 1 h: a sudden jump = someone added an unbounded label
delta(prometheus_tsdb_head_series[1h])
```

```bash
# Which metrics weigh the most? (local TSDB analysis)
promtool tsdb analyze /prometheus
```

And how to protect yourself on the Prometheus side:

```yaml
scrape_configs:
  - job_name: kubernetes-pods
    sample_limit: 50000      # the scrape fails if a target exposes more samples
    label_limit: 30          # max number of labels per sample
    metric_relabel_configs:
      - action: labeldrop
        regex: (user_id|request_id|session_id)
```

> [!IMPORTANT]
> A metric label must have a **bounded value set known in advance**: service, HTTP method, status code, region. Any identifier (user, request, session, raw URL with parameters) goes into **logs** or **traces**, never into labels.

### Loki: logs without a content index

The architectural difference from Elasticsearch: Loki **does not index the content** of lines. It only indexes labels (namespace, app, pod...) which define a **stream**. Content is compressed into chunks and stored raw, ideally on object storage (S3, GCS, MinIO).

Consequence: it is generally much cheaper to run than a full-text indexing cluster (a large factor is often quoted, measure it on your own volumes). The flip side: a query that doesn't narrow streams by label first has to **decompress and scan** every chunk in the period.

```logql
# Always filter by labels FIRST, then by content, then parse
sum by (level) (
  rate({namespace="production", app="api-gateway"} |= "ERROR" | json [5m])
)
```

In the model, uncheck “filter by labels”: the scanned volume reaches tens of GB, and the query goes from under a second to tens of seconds (indicative values, computed on 20 GB/day of compressed logs).

> [!WARNING]
> Same trap as metrics, log edition: a high-cardinality label (`request_id`, `user_id`) creates one stream per value. Millions of tiny streams fragment indexes and chunks, and Loki becomes slow and expensive. Keep 5 to 10 bounded labels; everything else stays in the line content, filtered with `| json | request_id="..."`.

Retention: define it explicitly, it isn't set by default.

```yaml
# loki.yaml (excerpt; some fields depend on the Loki version)
limits_config:
  retention_period: 336h      # 14 days
compactor:
  retention_enabled: true
```

### Tempo: traces, and the art of not keeping everything

Tempo stores traces on object storage with no heavy index: you find a trace by its ID, or search for it with TraceQL. It accepts OTLP, Jaeger and Zipkin: you don't have to pick a format on the application side. I recommend **OTLP** everywhere.

Keeping 100% of traces is expensive and rarely useful. The right compromise: keep **all** error or slow traces, and only a fraction of the rest. This is done in the Collector with *tail-based* sampling:

```yaml
# otel-collector-config.yaml
receivers:
  otlp:
    protocols:
      grpc: { endpoint: 0.0.0.0:4317 }
      http: { endpoint: 0.0.0.0:4318 }

processors:
  batch: {}
  tail_sampling:
    decision_wait: 10s
    policies:
      - name: errors
        type: status_code
        status_code: { status_codes: [ERROR] }
      - name: slow
        type: latency
        latency: { threshold_ms: 1000 }
      - name: baseline
        type: probabilistic
        probabilistic: { sampling_percentage: 10 }

exporters:
  otlp/tempo:
    endpoint: tempo:4317
    tls:
      insecure: true   # internal network only

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [tail_sampling, batch]
      exporters: [otlp/tempo]
```

> [!WARNING]
> *Tail-based* sampling requires **all spans of a given trace** to reach the same Collector. With several replicas you need a routing tier by `traceID` (the `loadbalancing` exporter), otherwise decisions are made on incomplete traces.

On the application side (Python):

```python
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter

provider = TracerProvider()
provider.add_span_processor(
    BatchSpanProcessor(OTLPSpanExporter(endpoint="http://otel-collector:4317", insecure=True))
)
trace.set_tracer_provider(provider)
tracer = trace.get_tracer(__name__)

def get_order(order_id: str):
    with tracer.start_as_current_span("get_order") as span:
        span.set_attribute("order.id", order_id)   # a span attribute, not a metric label
        ...
```

Here `order.id` is a span attribute: the right place for a high-cardinality identifier.

## Correlation: where it becomes observability

Prometheus, Loki and Tempo on their own are improved monitoring. Observability comes from **correlation**, and it relies on one simple ingredient: a `trace_id` in every log line.

```json
{"ts":"2026-04-28T14:03:11Z","level":"error","msg":"connection pool exhausted","service":"order-service","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736"}
```

Then you link the datasources in Grafana (provisioned from a file, not by hand):

```yaml
apiVersion: 1
datasources:
  - name: Loki
    type: loki
    uid: loki
    url: http://loki:3100
    jsonData:
      derivedFields:
        - name: trace_id
          matcherRegex: '"trace_id":"(\w+)"'
          url: '$${__value.raw}'      # $$ escapes the $ in provisioning files
          datasourceUid: tempo
  - name: Tempo
    type: tempo
    uid: tempo
    url: http://tempo:3200
    jsonData:
      tracesToLogsV2:
        datasourceUid: loki
        filterByTraceID: true
```

Result: from a log line, one click opens the trace; from a span, one click opens that service's logs at the right moment. *Exemplars* (a `trace_id` attached to a metric data point) close the loop: from the spike on the graph to a representative trace, with no searching. Enable them on the Prometheus side and in the client library, depending on your versions.

```
[ALERT] latency > 2 s on order-service
  └── link: Grafana dashboard → incident timeline
        ├── metrics: DB connection spike at 2:03 pm
        ├── logs:    "connection pool exhausted" → 47 occurrences
        └── traces:  the DB span blocks 1.8 s inside inventory-service
```

## Alert on symptoms, not causes

A “CPU > 80%” alert wakes you for nothing half the time. Alert on what the user experiences (errors, latency) and on how fast you're burning your reliability objective (SLO). Example, a 99.9% availability SLO: alert when the error budget burns 14.4 times too fast, which would consume 2% of it in one hour, with a short window to avoid stale alerts.

```yaml
groups:
  - name: api-slo
    rules:
      - alert: ErrorBudgetBurnFast
        expr: |
          (
            sum(rate(http_requests_total{job="api", code=~"5.."}[1h]))
            / sum(rate(http_requests_total{job="api"}[1h]))
          ) > (14.4 * 0.001)
          and
          (
            sum(rate(http_requests_total{job="api", code=~"5.."}[5m]))
            / sum(rate(http_requests_total{job="api"}[5m]))
          ) > (14.4 * 0.001)
        for: 2m
        labels: { severity: page }
        annotations:
          summary: "API error budget burning 14x too fast"
          runbook_url: "https://wiki.example.com/runbooks/api-error-budget"
```

On the Alertmanager side, group by service to avoid a notification storm:

```yaml
route:
  receiver: slack-default
  group_by: [alertname, namespace, app]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
```

## What we run in production

- Prometheus Operator (CRDs for declarative configuration), `sample_limit` on every job.
- Loki in distributed mode, S3 object storage, 14-day retention by default and longer for audit logs.
- Tempo on S3, tail-based sampling (errors + slow + 10%).
- Grafana with datasources and dashboards provisioned through Terraform: zero click-ops, everything reviewable in code review.
- Prometheus alerts → Alertmanager → Zoom Chat through a custom webhook.

That last point, alerts in Zoom Chat, took our MTTD (Mean Time To Detect) from 12 minutes down to 3 minutes. Teams see the alert where they already work, not in an alerting tool nobody looks at.

## Best practices to remember

> [!IMPORTANT]
> Instrument before the incident, not during it. A `trace_id` missing from your logs today means 30 minutes of searching tomorrow.

1. **Bounded labels for metrics.** No user, request or raw-URL identifiers. Watch `prometheus_tsdb_head_series`.
2. **Set guardrails**: `sample_limit` and `label_limit` on scrapes, `labeldrop` on forbidden labels.
3. **Filter Loki by labels first**, content second. A dashboard that runs a query with no selective label is a time bomb.
4. **An explicit retention per signal**: short metrics locally (a few weeks), logs 14 to 30 days, shorter traces. Archive in object storage whatever regulations require.
5. **Sample your traces**: 100% of errors and slow requests, a fraction of the rest.
6. **Put a `trace_id` in every log** and provision the links between datasources.
7. **Alert on symptoms and burn rate**, with a runbook link in every alert.
8. **Everything as code**: datasources, dashboards, alert rules versioned (Terraform, Helm, CRDs).
9. **Monitor the stack itself**: Loki ingestion, Prometheus memory, Collector queues. An observability stack that's blind to itself fails at the worst possible moment.

> [!TIP]
> Every month, list the 10 most expensive metrics (`promtool tsdb analyze`) and ask whether anyone used them in a dashboard or an alert. Delete the rest: it's the quickest win.

---

*If you want a detailed guide to deploying this stack on Kubernetes with Helm, it's in the Observability course available on the site.*
