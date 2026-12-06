---
title: "OpenSearch 3.3 : ce que ça change pour un opérateur de plateforme"
date: "2026-05-05"
excerpt: "J'opère OpenSearch en production depuis 3 ans, d'abord sur la plateforme ELK d'Airbus, maintenant sur une plateforme PaaS. Ce que la 3.3 change concrètement pour quelqu'un qui gère des clusters au quotidien, et les fondamentaux de shards et de réplicas qu'aucune mineure ne remplace."
tags: ["opensearch", "devops", "SRE", "observabilité", "kubernetes"]
level: "avance"
---

Quand OpenSearch sort une mineure, je lis les release notes comme je lis un post-mortem : en cherchant ce qui va me toucher en production. Voici mon filtre d'opérateur sur la 3.3, suivi de ce qui, selon moi, compte plus que n'importe quelle nouveauté : la façon dont un cluster répartit ses données et réagit à une panne.

## Le vrai changement : Discover unifié (preview)

La nouvelle interface Discover regroupe logs, métriques et traces dans une seule vue. Ça semble cosmétique, mais ça change le flux de travail en incident.

**Avant (OpenSearch 2.x) :** pendant un incident P1, je jonglais entre trois onglets : Discover pour les logs, Metrics Analytics pour les séries temporelles, Trace Analytics pour le tracing distribué. Recoller une timeline mentale entre les trois, c'est du travail cognitif inutile sous stress.

**Après :** une seule vue, corrélation visuelle immédiate. Si un pic de latence apparaît sur les métriques à 14h03, je vois directement les logs et traces correspondants sans changer d'onglet.

La fonctionnalité est en **preview** dans la 3.3, avec une version stable attendue ensuite. Je l'ai activée sur notre environnement de staging :

```yaml
# opensearch_dashboards.yml
newUX.enabled: true
discover.newUX: true
```

> [!NOTE]
> Les noms exacts de ces clés de configuration évoluent d'une version à l'autre pendant la preview. Vérifiez-les dans la documentation de votre version avant de les copier en production.

Mon verdict après 2 semaines : l'interface est plus rapide que l'ancienne Discover sur des index de 50 Go et plus, probablement grâce aux optimisations côté requêtage. Quelques bugs d'affichage sur les champs imbriqués, rien de bloquant.

## Sources de données multiples : enfin utilisable

La fonctionnalité _Multiple Data Sources_ existe depuis la 2.x, mais elle était fragile. La 3.3 la stabilise nettement. Dans notre architecture, on a trois clusters :

- `prod-eu-west` : logs et métriques de production
- `staging-cluster` : environnement de test
- `archive-cluster` : logs archivés de plus de 90 jours

Avant, comparer une erreur en prod avec son contexte en staging nécessitait deux Dashboards, deux onglets, deux connexions. La fonctionnalité s'active côté Dashboards, puis les sources se déclarent depuis l'interface de gestion :

```yaml
# opensearch_dashboards.yml
data_source.enabled: true
# Les identifiants des sources sont chiffrés avec une clé que vous fournissez :
# data_source.encryption.wrappingKeyName / wrappingKeyNamespace / wrappingKey
```

**Cas d'usage opérationnel :** quand un dev me remonte « ça marche en staging mais pas en prod », je crée un dashboard comparatif avec les deux sources côte à côte. Ça prend 3 minutes au lieu de 20.

> [!WARNING]
> Limitation actuelle : les alertes ne peuvent pas encore agréger sur plusieurs sources. Une règle « alerter si erreurs 500 > X sur tous les clusters » demande toujours une alerte par cluster. Et un compte de service qui accède à plusieurs sources est une surface d'attaque : donnez-lui le rôle le plus restreint possible sur chaque cluster.

## Apache Calcite comme moteur PPL : impact sur les requêtes existantes

PPL (Piped Processing Language) est le langage de requête de type pipe d'OpenSearch. La 3.3 s'appuie sur Apache Calcite comme moteur.

```ppl
source=logs
| where level = "ERROR"
| stats count() as errors by service
| sort - errors
| head 10
```

La syntaxe ne change pas, mais l'exécution des agrégations complexes s'améliore sensiblement : nos requêtes d'analytics qui prenaient 8 à 12 secondes descendent à 3-5 secondes sur nos index de production.

> [!IMPORTANT]
> Certaines fonctions PPL non standard peuvent se comporter différemment avec Calcite. Rejouez votre bibliothèque de requêtes favorites sur staging avant de migrer. On a eu un cas de `strftime()` qui renvoyait un format de date légèrement différent, suffisant pour casser un dashboard qui parsait la sortie.

## L'IA agentique : pas pour demain en prod, mais à surveiller

OpenSearch 3.3 expose des APIs d'_agentic search_ et d'_agentic memory_ pour brancher des LLM sur vos données.

```python
# Exemple : recherche neuronale sur vos logs
client.search(
    index="logs-prod",
    body={
        "query": {
            "neural": {
                "content": {
                    "query_text": "quelles erreurs sont apparues après le déploiement de 14h ?",
                    "model_id": "<id du modèle enregistré>"
                }
            }
        }
    }
)
```

Honnêtement, je ne vois pas encore comment intégrer ça dans un workflow on-call mature. Les LLM hallucinent, et en incident P1 on veut des faits, pas des suggestions probabilistes. Pour de l'analytics non critique (comprendre un bug de perf après coup, résumer une semaine de logs), ça a du potentiel. Je surveille l'adoption pendant 6 mois avant de tester en conditions réelles.

## Ce qu'aucune mineure ne remplace : shards, réplicas et statut du cluster

Toutes ces nouveautés reposent sur un cluster qui doit rester debout. Sur les incidents OpenSearch que j'ai traités, une grande majorité venait non pas d'une fonctionnalité mais d'une mauvaise compréhension de la répartition des shards. Rappel des règles du jeu.

Un index est découpé en **shards primaires**. Leur nombre est fixé à la création de l'index : le modifier ensuite demande un `_split`, un `_shrink` ou un reindex. Chaque primaire peut avoir des **réplicas**, des copies qui servent à la fois la tolérance aux pannes et le débit de lecture. Le nombre de réplicas, lui, se change à chaud :

```bash
PUT logs-prod-2026.05/_settings
{ "index": { "number_of_replicas": 1 } }
```

Règle d'allocation fondamentale : un réplica n'est **jamais** placé sur le même nœud que son primaire (ni qu'une autre copie du même shard). C'est ce qui rend la panne d'un nœud survivable, et c'est aussi ce qui explique le statut jaune permanent d'un cluster à un seul nœud avec un réplica demandé.

| Statut | Signification | Conséquence |
|---|---|---|
| **green** | tous les primaires et réplicas sont assignés | nominal |
| **yellow** | tous les primaires sont assignés, certains réplicas non | données complètes, mais plus de redondance sur ces shards |
| **red** | au moins un primaire n'est pas assigné | données de ce shard indisponibles, écritures en échec dessus |

[[viz:opensearch-cluster]]

Dans la maquette : avec 0 réplica, la panne d'un seul nœud fait passer le cluster en rouge, parce que les primaires qu'il portait n'ont aucune copie. Avec 1 réplica, la même panne donne du jaune : les réplicas sont promus primaires, les données restent complètes. Activez ensuite la réallocation pour voir le cluster reconstruire la redondance sur les nœuds restants.

### Cas concret : dimensionner avant la panne

Prenons un index de 120 Go, 6 shards primaires, 1 réplica, sur 3 nœuds de données. Ça fait 12 copies de 20 Go, soit 240 Go sur disque, 80 Go par nœud. Si un nœud tombe, les deux restants doivent absorber 120 Go chacun une fois les réplicas reconstruits. Les **seuils de disque** (watermarks) s'appliquent à ce moment-là : par défaut 85 % (plus d'allocation de nouveaux shards sur le nœud), 90 % (le cluster tente de déplacer des shards ailleurs) et 95 % (les index concernés passent en lecture seule). Un cluster dimensionné « juste » à 80 % d'occupation avec 3 nœuds ne survit pas à la perte de l'un d'eux : il reste jaune et bloqué, faute de place pour reconstruire.

### Ce qui se passe quand un nœud tombe

1. Les réplicas des primaires perdus sont **promus** primaires : en quelques secondes, plus d'indisponibilité, statut jaune.
2. Le cluster attend `index.unassigned.node_left.delayed_timeout` (1 minute par défaut) avant de reconstruire les copies manquantes ailleurs. Ça évite de déplacer des téraoctets pour un redémarrage de 30 secondes.
3. Passé ce délai, les copies sont reconstruites sur les nœuds restants, ce qui génère du trafic réseau et disque significatif.

Pour diagnostiquer, trois commandes suffisent presque toujours :

```bash
GET _cluster/health?pretty
GET _cat/shards?v&h=index,shard,prirep,state,node,unassigned.reason
GET _cluster/allocation/explain
```

`_cluster/allocation/explain` explique pourquoi un shard précis n'est pas assigné (disque plein, règle d'allocation, nœud absent). C'est le premier réflexe en statut jaune ou rouge, avant toute action manuelle.

> [!WARNING]
> Le piège du **sur-sharding** : 200 petits shards de 500 Mo coûtent bien plus cher (heap, état du cluster, temps de réunion des résultats) qu'une vingtaine de shards de 30 Go. Visez des shards de l'ordre de 10 à 50 Go selon l'usage, et gardez un œil sur `cluster.max_shards_per_node` (1000 par défaut), que vous atteindrez plus vite que prévu avec des index journaliers.

> [!TIP]
> Pour les mises à jour rolling, limitez temporairement l'allocation avant d'arrêter un nœud, puis rétablissez-la après son retour. Sans ça, le cluster commence à reconstruire des copies que vous allez de toute façon retrouver 2 minutes plus tard.
>
> ```bash
> PUT _cluster/settings
> { "persistent": { "cluster.routing.allocation.enable": "primaries" } }
> # ... redémarrer le nœud, attendre son retour ...
> PUT _cluster/settings
> { "persistent": { "cluster.routing.allocation.enable": null } }
> ```

## Bonnes pratiques

1. **Au moins 1 réplica** sur tout index qui compte. Zéro réplica, c'est zéro tolérance : une panne de nœud signifie du rouge.
2. **Trois nœuds cluster manager dédiés** pour garantir un quorum de 2 : un cluster manager partagé avec la charge de données finit par être saturé au pire moment.
3. **Dimensionnez pour la perte d'un nœud**, pas pour le nominal : les nœuds restants doivent absorber toutes les copies sous les seuils de disque.
4. **Shards de 10 à 50 Go**, nombre de primaires choisi à la création (ou via un template d'index) selon le volume attendu.
5. **Lisez `_cluster/allocation/explain`** avant d'agir manuellement sur un statut jaune ou rouge.
6. **Alertez sur le statut jaune persistant** (plus de 15 minutes) et sur le rouge immédiatement : le jaune qui dure est le prochain rouge.
7. **Snapshots testés** vers un dépôt externe : le réplica protège d'une panne de nœud, pas d'une suppression ou d'une corruption.
8. **Validez toute mineure sur staging** avec vos vraies requêtes PPL et vos vrais dashboards, comme pour Calcite.

## Ce qui m'intéresse vraiment pour la suite

- **Discover en GA** (pas seulement en preview)
- **Alertes multi-sources** (manque critique pour les architectures multi-clusters)
- **Snapshot Management** amélioré : l'existant est fonctionnel mais verbeux à configurer

OpenSearch continue de rattraper Elasticsearch côté fonctionnalités. Sur les workloads que j'opère (logs, métriques, traces), la 3.3 est une mise à jour solide. Migration recommandée dès validation en staging.

---

*J'opère OpenSearch via Kubernetes sur une plateforme PaaS en production. Si tu as des questions sur le déploiement K8s ou l'architecture multi-cluster, les commentaires sont ouverts.*
