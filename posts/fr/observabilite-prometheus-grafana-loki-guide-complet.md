---
title: "Monitoring ≠ Observabilité : construire la stack Prometheus + Grafana + Loki + Tempo"
date: "2026-04-28"
excerpt: "Tout le monde dit « on a Grafana, donc on est observables ». Faux. La vraie différence entre monitoring et observabilité, une stack métriques + logs + traces sur Kubernetes, et surtout les pièges qui coûtent cher : cardinalité, rétention, requêtes qui scannent tout."
tags: ["observabilité", "prometheus", "grafana", "SRE", "kubernetes", "devops"]
level: "intermediaire"
---

La phrase que j'entends le plus souvent lors des audits d'infrastructure : « on a Grafana, donc on a de l'observabilité ». C'est faux, et la différence n'est pas sémantique : elle change ce qu'on est capable de faire **pendant** un incident.

## Monitoring vs observabilité : la vraie différence

Le **monitoring** répond à des questions définies à l'avance :

- CPU > 80 % ?
- Taux d'erreur > 1 % ?
- Pod en `CrashLoopBackOff` ?

Ces questions, tu les as anticipées avant l'incident. Tu as écrit les alertes. Si quelque chose de nouveau casse, quelque chose que tu n'avais pas prévu, le monitoring ne dit rien.

L'**observabilité** permet de poser des questions ad hoc, pendant l'incident, à un système que tu n'as pas instrumenté en pensant à cette panne précise :

- Pourquoi cette requête expire-t-elle pour cet utilisateur-là ?
- Qu'est-ce qui a changé entre 14h00 et 14h05 ?
- Quel service appelle quel autre service, avec quelle latence ?

L'analogie que j'utilise en formation : le monitoring, c'est l'alarme incendie, elle dit qu'il y a un feu. L'observabilité, c'est la caméra, elle montre où est le feu, comment il a démarré et quel chemin il suit.

> [!NOTE]
> L'observabilité n'est pas un produit qu'on installe. C'est une propriété du système : la qualité des signaux qu'il émet (labels cohérents, identifiants de corrélation, traces) compte plus que le nombre de dashboards.

## Les trois piliers, et pourquoi il faut les trois

```
┌─────────────────────────────────────────────────────────────┐
│                     OBSERVABILITÉ                           │
├──────────────┬─────────────────┬───────────────────────────┤
│   MÉTRIQUES  │      LOGS       │         TRACES            │
│  Prometheus  │      Loki       │          Tempo            │
│              │                 │                           │
│  CPU, RAM    │  "ERROR 500 at  │  req → service A → B → C  │
│  latence p99 │   14:03 user X" │  latence par span         │
│  taux d'err  │  stack traces   │  goulot exact             │
└──────────────┴─────────────────┴───────────────────────────┘
                        │
                        ▼
                    GRAFANA ──► ALERTMANAGER ──► Slack / Zoom / PagerDuty
```

Chaque pilier répond à une famille de questions. Un incident réel les enchaîne :

> **Alerte** : latence p99 > 2 s sur `/api/orders` (Prometheus → Alertmanager).
>
> **Constat** : ça dure depuis 14h03, juste après un déploiement (métriques).
>
> **Cause apparente** : les logs montrent `connection pool exhausted` sur `order-service` (Loki).
>
> **Cause racine** : la trace montre que `order-service` appelle `inventory-service` 47 fois par requête au lieu d'une : une régression dans le cache (Tempo).

Sans les traces, on cherche du côté de la base pendant 45 minutes. Les métriques disent **que** ça va mal, les logs disent **quoi**, les traces disent **où** et **pourquoi ici**.

## Architecture de déploiement sur Kubernetes

```
namespace: monitoring
  - prometheus      (scrape des métriques, règles d'alerte)
  - alertmanager    (regroupement et routage des alertes)
  - grafana         (visualisation, datasources provisionnées)
  - loki            (stockage des logs, indexe seulement les labels)
  - agent de logs   (Grafana Alloy, DaemonSet sur chaque nœud)
  - tempo           (stockage des traces)
  - otel-collector  (OpenTelemetry Collector : réception, échantillonnage, export)
```

> [!NOTE]
> Beaucoup de tutoriels utilisent encore **Promtail** pour collecter les logs. Il est en fin de vie au profit de **Grafana Alloy** : pour une nouvelle installation, partez sur Alloy (ou sur l'OpenTelemetry Collector) plutôt que sur Promtail.

### Prometheus : le pull et la découverte de services

Prometheus fonctionne en **pull** : c'est lui qui va chercher les métriques sur les endpoints `/metrics`, tes services ne les poussent pas. Pratique : un service mort se voit immédiatement (`up == 0`).

Règle d'or : découvrir les cibles via Kubernetes, pas via une liste statique. Avec 200 services, une liste statique est invivable.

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
      # Ne scraper que les pods annotés prometheus.io/scrape: "true"
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_scrape]
        action: keep
        regex: "true"
      # Chemin personnalisé (défaut : /metrics)
      - source_labels: [__meta_kubernetes_pod_annotation_prometheus_io_path]
        action: replace
        target_label: __metrics_path__
        regex: (.+)
      # Remplacer le port par celui de l'annotation
      - source_labels: [__address__, __meta_kubernetes_pod_annotation_prometheus_io_port]
        action: replace
        regex: ([^:]+)(?::\d+)?;(\d+)
        replacement: $1:$2
        target_label: __address__
      # Labels utiles (bornés !)
      - source_labels: [__meta_kubernetes_namespace]
        target_label: namespace
      - source_labels: [__meta_kubernetes_pod_label_app]
        target_label: app
```

```yaml
# Dans le Deployment (template du pod)
metadata:
  annotations:
    prometheus.io/scrape: "true"
    prometheus.io/port: "8080"
    prometheus.io/path: "/metrics"
```

> [!TIP]
> Avec le Prometheus Operator (ou kube-prometheus-stack), on déclare plutôt des `ServiceMonitor` / `PodMonitor` : la configuration devient versionnée et propre à chaque équipe, sans toucher à `prometheus.yml`.

> [!WARNING]
> Le piège du `relabel_configs` : la règle du port ne fonctionne que si **les deux** labels (`__address__` et le port annoté) sont dans `source_labels`, séparés par `;`. Une regex `(.+)` avec `${1}:${2}` copiée d'un vieil exemple ne produit rien de valide. Vérifiez dans l'interface *Status → Targets*.

### La cardinalité : le coût caché de tout le reste

Une **série temporelle** est une combinaison unique de nom de métrique et de valeurs de labels. Chaque série active consomme de la mémoire dans Prometheus (de l'ordre de quelques Ko) et génère un échantillon à chaque scrape.

Prenons `http_requests_total{service, method, status, route}` :

- 40 services × 5 méthodes × 8 codes de statut × 25 routes = **40 000 séries**. Raisonnable.
- Ajoutez `user_id` (50 000 utilisateurs) : la combinaison théorique dépasse le milliard. En pratique, seules les combinaisons réellement observées existent, mais la mémoire s'envole quand même, les requêtes ralentissent, et le jour où une campagne marketing amène 200 000 nouveaux visiteurs, Prometheus est tué par le noyau (voir l'article sur l'OOMKill).

[[viz:obs-stack]]

Dans la maquette, montez la cardinalité : la colonne des métriques grimpe, la RAM et le temps de requête aussi. Baissez la rétention, vous réduisez le stockage mais pas la RAM : la cardinalité se paie en mémoire, la rétention se paie en disque.

Comment la surveiller **avant** qu'elle ne pose problème :

```promql
# Nombre de séries actives en tête de TSDB
prometheus_tsdb_head_series

# Croissance sur 1 h : un saut brutal = quelqu'un a ajouté un label non borné
delta(prometheus_tsdb_head_series[1h])
```

```bash
# Quelles métriques pèsent le plus ? (analyse du TSDB local)
promtool tsdb analyze /prometheus
```

Et comment se protéger côté Prometheus :

```yaml
scrape_configs:
  - job_name: kubernetes-pods
    sample_limit: 50000      # le scrape échoue si une cible expose plus d'échantillons
    label_limit: 30          # nombre max de labels par échantillon
    metric_relabel_configs:
      - action: labeldrop
        regex: (user_id|request_id|session_id)
```

> [!IMPORTANT]
> Un label de métrique doit avoir un ensemble de valeurs **borné et connu à l'avance** : service, méthode HTTP, code de statut, région. Tout identifiant (utilisateur, requête, session, URL brute avec paramètres) va dans les **logs** ou dans les **traces**, jamais dans les labels.

### Loki : des logs sans index de contenu

La différence architecturale avec Elasticsearch : Loki **n'indexe pas le contenu** des lignes. Il n'indexe que les labels (namespace, app, pod...) qui définissent un **flux** (stream). Le contenu est compressé en blocs et stocké brut, idéalement sur un stockage objet (S3, GCS, MinIO).

Conséquence : l'opérer est généralement bien moins coûteux qu'un cluster d'indexation plein texte (on parle souvent d'un facteur important, à mesurer sur vos volumes). Contrepartie : une requête qui ne restreint pas d'abord les flux par labels doit **décompresser et parcourir** tous les blocs de la période.

```logql
# Toujours filtrer par labels D'ABORD, puis par contenu, puis parser
sum by (level) (
  rate({namespace="production", app="api-gateway"} |= "ERROR" | json [5m])
)
```

Dans la maquette, décochez « filtrer par labels » : le volume scanné se compte en dizaines de Go, la requête passe de moins d'une seconde à plusieurs dizaines de secondes (valeurs indicatives, calculées sur 20 Go/jour de logs compressés).

> [!WARNING]
> Même piège que les métriques, version logs : un label à haute cardinalité (`request_id`, `user_id`) crée un flux par valeur. Des millions de petits flux fragmentent les index et les blocs, et Loki devient lent et cher. Gardez 5 à 10 labels bornés ; le reste dans le contenu de la ligne, qu'on filtre avec `| json | request_id="..."`.

Rétention : à définir explicitement, elle ne l'est pas par défaut.

```yaml
# loki.yaml (extrait ; certains champs dépendent de la version de Loki)
limits_config:
  retention_period: 336h      # 14 jours
compactor:
  retention_enabled: true
```

### Tempo : les traces, et l'art de ne pas tout garder

Tempo stocke les traces dans un stockage objet, sans index lourd : on retrouve une trace par son identifiant, ou on la cherche avec TraceQL. Il accepte OTLP, Jaeger et Zipkin : tu n'as pas à choisir un format côté application. Je recommande **OTLP** partout.

Garder 100 % des traces coûte cher et sert peu. Le bon compromis : garder **toutes** les traces en erreur ou lentes, et seulement une fraction des autres. Cela se fait dans le Collector avec l'échantillonnage *tail-based* :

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
      insecure: true   # réseau interne uniquement

service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [tail_sampling, batch]
      exporters: [otlp/tempo]
```

> [!WARNING]
> L'échantillonnage *tail-based* exige que **tous les spans d'une même trace** arrivent au même Collector. Avec plusieurs réplicas, il faut un étage de répartition par `traceID` (exporter `loadbalancing`), sinon les décisions sont prises sur des traces incomplètes.

Côté application (Python) :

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
        span.set_attribute("order.id", order_id)   # un attribut de span, pas un label de métrique
        ...
```

Ici, `order.id` est un attribut de span : c'est le bon endroit pour un identifiant à haute cardinalité.

## La corrélation : là où ça devient de l'observabilité

Prometheus, Loki et Tempo séparés, c'est du monitoring amélioré. L'observabilité vient de la **corrélation**, et elle repose sur un ingrédient simple : un `trace_id` présent dans chaque ligne de log.

```json
{"ts":"2026-04-28T14:03:11Z","level":"error","msg":"connection pool exhausted","service":"order-service","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736"}
```

Ensuite, on relie les datasources dans Grafana (provisionnées par fichier, pas à la main) :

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
          url: '$${__value.raw}'      # $$ : échappement du $ dans les fichiers de provisioning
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

Résultat : depuis une ligne de log, un clic ouvre la trace ; depuis un span, un clic ouvre les logs de ce service au bon instant. Les *exemplars* (un `trace_id` attaché à un point de métrique) complètent la boucle : du pic sur le graphe jusqu'à une trace représentative, sans chercher. À activer côté Prometheus et côté bibliothèque cliente, selon vos versions.

```
[ALERTE] latence > 2 s sur order-service
  └── lien : dashboard Grafana → ligne de temps de l'incident
        ├── métriques : pic de connexions DB à 14h03
        ├── logs      : "connection pool exhausted" → 47 occurrences
        └── traces    : le span DB bloque 1,8 s dans inventory-service
```

## Alerter sur les symptômes, pas sur les causes

Une alerte « CPU > 80 % » réveille pour rien dans la moitié des cas. Alertez sur ce que vit l'utilisateur (erreurs, latence) et sur la vitesse à laquelle vous consommez votre objectif de fiabilité (SLO). Exemple, SLO de disponibilité à 99,9 % : on alerte quand le budget d'erreur brûle 14,4 fois trop vite, ce qui en consommerait 2 % en une heure, avec une fenêtre courte pour éviter les alertes obsolètes.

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
          summary: "Budget d'erreur de l'API consommé 14x trop vite"
          runbook_url: "https://wiki.example.com/runbooks/api-error-budget"
```

Côté Alertmanager, regroupez par service pour éviter l'orage de notifications :

```yaml
route:
  receiver: slack-default
  group_by: [alertname, namespace, app]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
```

## Ce qu'on a mis en place en production

- Prometheus Operator (CRD pour la configuration déclarative), `sample_limit` sur tous les jobs.
- Loki en mode distribué, stockage objet S3, rétention de 14 jours par défaut et plus longue pour les logs d'audit.
- Tempo sur S3, échantillonnage tail-based (erreurs + lentes + 10 %).
- Grafana avec datasources et dashboards provisionnés via Terraform : zéro clic-clic, tout est relisible en revue de code.
- Alertes Prometheus → Alertmanager → Zoom Chat via un webhook maison.

Le dernier point, les alertes dans Zoom Chat, a fait passer notre MTTD (Mean Time To Detect) de 12 minutes à 3 minutes. Les équipes voient l'alerte là où elles travaillent déjà, pas dans un outil d'alerting que personne ne regarde.

## Bonnes pratiques à retenir

> [!IMPORTANT]
> Instrumentez avant l'incident, pas pendant. Un `trace_id` absent des logs aujourd'hui, ce sont 30 minutes de recherche demain.

1. **Labels bornés pour les métriques.** Pas d'identifiant utilisateur, de requête ou d'URL brute. Surveillez `prometheus_tsdb_head_series`.
2. **Posez des garde-fous** : `sample_limit` et `label_limit` sur les scrapes, `labeldrop` sur les labels interdits.
3. **Filtrez Loki par labels d'abord**, contenu ensuite. Un dashboard qui lance une requête sans label sélectif est une bombe à retardement.
4. **Une rétention explicite par signal** : métriques courtes en local (quelques semaines), logs 14 à 30 jours, traces plus courtes. Archivez dans un stockage objet ce qui est exigé par la réglementation.
5. **Échantillonnez les traces** : 100 % des erreurs et des requêtes lentes, une fraction du reste.
6. **Mettez un `trace_id` dans chaque log** et provisionnez les liens entre datasources.
7. **Alertez sur les symptômes et le burn rate**, avec un lien vers un runbook dans chaque alerte.
8. **Tout en code** : datasources, dashboards, règles d'alerte versionnés (Terraform, Helm, CRD).
9. **Surveillez la stack elle-même** : ingestion de Loki, mémoire de Prometheus, files du Collector. Une stack d'observabilité aveugle sur elle-même tombe au pire moment.

> [!TIP]
> Chaque mois, listez les 10 métriques les plus coûteuses (`promtool tsdb analyze`) et demandez-vous si quelqu'un les a utilisées dans un dashboard ou une alerte. Supprimez le reste : c'est le gain le plus rapide.

---

*Si tu veux un guide détaillé sur le déploiement de cette stack sur Kubernetes avec Helm, c'est dans le cours Observabilité disponible sur le site.*
