---
title: "MongoDB Ops Manager HA en production : replica sets, sharding et PBM, ce qu'on ne vous dit pas"
date: "2026-04-14"
excerpt: "18 mois à opérer MongoDB 8.0 avec Ops Manager sur une plateforme PaaS critique. Élections, write concern et pertes de données silencieuses, pièges du sharding, et pourquoi PBM a remplacé mongodump dans notre stratégie de backup."
tags: ["mongodb", "devops", "SRE", "kubernetes", "databases"]
level: "avance"
---

Quand on m'a confié la plateforme MongoDB en production, le cluster tournait en standalone avec des backups `mongodump` planifiés via cron. Fonctionnel. Fragile. Pas scalable. Le premier incident (un disque plein à 3h du matin, une restauration de 6 heures) a fait le reste du travail de conviction.

18 mois plus tard : replica sets multi-AZ, sharding sur les collections critiques, Ops Manager 8.0 avec automation complète, et PBM pour des backups cohérents avec restauration à un instant précis. Voici ce que j'ai appris, en commençant par le sujet qui fait le plus mal quand on le découvre en incident : ce qui se passe réellement quand le primary tombe.

## Ce qui se passe vraiment quand le primary tombe

Un replica set, c'est un primary qui reçoit les écritures et les journalise dans l'**oplog**, et des secondaries qui rejouent cet oplog. Quand le primary disparaît, les secondaries s'en rendent compte via les heartbeats (toutes les 2 secondes par défaut), attendent `electionTimeoutMillis` (10 secondes par défaut) puis organisent une **élection**. Pour la gagner, un candidat doit obtenir les voix d'une **majorité des membres votants**, pas de la majorité des membres vivants.

| Membres votants | Majorité requise | Pannes tolérées |
|---|---|---|
| 3 | 2 | 1 |
| 5 | 3 | 2 |
| 2 | 2 | 0 (à éviter) |
| 4 | 3 | 1 (pas mieux que 3) |

C'est pour ça qu'on déploie un nombre **impair** de votants : le quatrième ne tolère pas une panne de plus que le troisième. En pratique, une bascule complète (détection, élection, les drivers qui redécouvrent la topologie) prend de l'ordre de 10 à 15 secondes. Pendant cette fenêtre, le replica set n'accepte aucune écriture.

Le piège n'est pas la durée de l'élection. C'est ce qui arrive aux écritures qui étaient en vol.

[[viz:mongo-replica]]

Dans la maquette, essayez ce scénario : mettez la réplication en retard, écrivez deux lots avec `w:1`, tuez le primary. Le client avait reçu un accusé de réception pour des documents que le nouveau primary n'a jamais vus. Refaites la même chose en `w: "majority"` : le dernier lot reste en attente d'acquittement, et rien de ce qui a été acquitté n'est perdu.

### Write concern : la différence entre « acquitté » et « durable »

Avec `w:1`, le primary répond « OK » dès qu'il a écrit chez lui. S'il meurt avant que le secondary ait copié l'entrée d'oplog, le nouveau primary n'a pas cette écriture. Quand l'ancien primary revient, il détecte qu'il a des opérations que le reste du replica set ignore et les **annule** (rollback) pour se resynchroniser. Les documents concernés sont écrits dans des fichiers BSON dans le répertoire `rollback/` du `dbPath`, ce qui permet de les récupérer à la main, mais l'application, elle, a déjà considéré l'écriture comme réussie.

Avec `w: "majority"`, le primary ne répond qu'une fois l'écriture présente sur une majorité des membres votants porteurs de données. Une écriture majoritaire survit par construction à une élection : au moins un des membres qui l'ont reçue participe à la majorité qui élit le nouveau primary.

```javascript
// Écriture critique : durable, avec une borne de temps pour ne pas bloquer indéfiniment
db.payments.insertOne(
  { orderId: "A-1042", amount: 129.9, status: "captured" },
  { writeConcern: { w: "majority", j: true, wtimeout: 5000 } }
)
```

Côté connection string, on le fixe une fois pour toutes plutôt que de compter sur la discipline de chaque développeur :

```
mongodb://app:***@mongo-1:27017,mongo-2:27017,mongo-3:27017/proddb
  ?replicaSet=rs0
  &w=majority
  &retryWrites=true
  &readConcernLevel=majority
```

`retryWrites=true` permet au driver de rejouer automatiquement une fois une écriture interrompue par une élection (c'est l'option par défaut des drivers récents, mais je préfère la voir écrite). Elle ne remplace pas le write concern : un retry rejoue l'écriture, il ne ressuscite pas celle qui a été annulée.

> [!WARNING]
> Depuis MongoDB 5.0, le write concern par défaut est `majority`, **sauf** si le déploiement contient un arbitre et que les membres porteurs de données ne dépassent pas la majorité des votants (typiquement un PSA : primary, secondary, arbitre). Dans ce cas le défaut retombe à `w:1`, et vous perdez silencieusement la garantie sans avoir rien changé. Si vous avez un PSA, fixez `w: "majority"` explicitement, et sachez que dès que le secondary tombe, ces écritures ne pourront plus être acquittées : l'arbitre vote mais ne stocke aucune donnée.

> [!IMPORTANT]
> Mesurez avant de généraliser. `w: "majority"` ajoute la latence d'un aller-retour réseau vers un secondary. Sur nos écritures entre AZ, on est passés d'environ 2 ms à 5-8 ms au p99. Pour des événements de télémétrie ou des logs, on garde `w:1` en connaissance de cause. Pour les paiements et les changements d'état, jamais.

## Pourquoi Ops Manager plutôt que Cloud Manager

La question revient souvent. Pour une plateforme hébergée on-premise avec des contraintes de souveraineté des données, Cloud Manager (la version SaaS) n'était pas une option. Ops Manager s'installe en interne et gère l'automatisation des déploiements, les mises à jour rolling, les backups et les alertes depuis une interface centralisée.

Ce que la doc ne met pas en avant : **Ops Manager lui-même doit être hautement disponible**. On a commencé avec une instance unique, et c'est le premier point de défaillance qu'on a corrigé. Un Ops Manager indisponible ne casse pas les clusters qu'il gère (les agents continuent de faire tourner les mongod), mais plus d'automation, plus d'alertes, plus de backups pendant la panne. Ce qui est pire qu'une panne franche, c'est qu'on ne le remarque que quand on en a besoin.

L'architecture finale :

```
Load balancer (health check sur /monitor/health)
    └── Ops Manager : plusieurs instances applicatives
    └── Application Database : replica set MongoDB 3 nœuds dédié
    └── Backup Daemons : plusieurs instances, snapshots sur stockage S3-compatible
```

> [!NOTE]
> L'Application Database d'Ops Manager est un MongoDB comme un autre, avec ses propres besoins de sauvegarde. Elle ne doit **pas** être hébergée sur les clusters qu'elle supervise : sinon la panne du cluster emporte aussi l'outil dont vous avez besoin pour le réparer.

## Replica sets : les paramètres qui changent tout en production

Le déploiement par défaut fonctionne. En production, il y a quatre réglages qu'on ajuste systématiquement.

**`oplogSizeMB`.** Par défaut, l'oplog représente 5 % de l'espace disque libre, borné entre environ 1 Go et 50 Go. Sur des workloads d'écriture intensive (notre cas avec la plateforme de logs), c'est trop juste. Le critère n'est pas la taille mais la **fenêtre d'oplog** : le temps couvert entre l'entrée la plus ancienne et la plus récente. Un secondary qui reste déconnecté plus longtemps que cette fenêtre ne peut plus rattraper son retard par l'oplog : il doit refaire une **resynchronisation initiale complète**, qui sature le réseau et le primary.

Exemple de dimensionnement : si l'oplog grossit de 2 Go par heure en pointe, 50 Go donnent environ 25 heures de fenêtre. On vérifie la valeur réelle avec :

```javascript
rs.printReplicationInfo()
// configured oplog size:   51200MB
// log length start to end: 91440secs (25.4hrs)
```

Et on peut redimensionner à chaud, sans redémarrage :

```javascript
db.adminCommand({ replSetResizeOplog: 1, size: 51200 })  // en Mo
```

**`votes` et `priority`.** Dans un déploiement avec deux datacenters, on ajoute un membre dans un troisième site pour que la perte d'un DC complet laisse une majorité. Si ce troisième site ne peut héberger qu'un arbitre, gardez en tête la limite du PSA vue plus haut. Dès que vous le pouvez, préférez trois membres porteurs de données répartis sur trois sites. Pour que la promotion se fasse dans le bon DC, on met `priority: 0` sur le membre du DC secondaire : il vote et réplique, mais ne peut pas devenir primary.

```javascript
cfg = rs.conf()
cfg.members[2].priority = 0
cfg.members[2].tags = { dc: "secondary" }
rs.reconfig(cfg)
```

**`readPreference`.** Sur les requêtes analytiques et les exports, on route vers `secondaryPreferred` pour soulager le primary. Chez nous, les latences analytiques sont passées de 2-3 s à 400-500 ms.

```
mongodb://user:***@mongo-1:27017,mongo-2:27017,mongo-3:27017/proddb
  ?replicaSet=rs0
  &readPreference=secondaryPreferred
  &readPreferenceTags=dc:secondary
```

> [!WARNING]
> Lire sur un secondary, c'est lire des données potentiellement en retard. Ne routez jamais vers un secondary une lecture qui suit immédiatement une écriture de la même requête utilisateur (« je viens de payer, pourquoi ma commande n'apparaît pas ? »). Réservez ce mode aux traitements qui tolèrent quelques secondes de décalage.

**`maxStalenessSeconds`.** Complément de la précédente : `&maxStalenessSeconds=90` empêche le driver de lire sur un secondary trop en retard. La valeur minimale acceptée est de 90 secondes.

## Sharding : quand et comment

On n'a pas shardé tout de suite. **Le sharding prématuré est l'erreur classique** : il ajoute de la complexité opérationnelle (mongos, config servers, balancer) sans bénéfice sur des collections de moins de 50 Go, et il rend chaque incident plus difficile à lire.

On a shardé quand deux conditions étaient réunies :

1. Une collection dépassait 100 Go avec des requêtes lentes malgré les index, et un working set qui ne tenait plus en RAM ;
2. Les patterns d'accès étaient clairs (pas de scatter-gather systématique sur la shard key).

Le choix de la shard key est la décision la plus structurante. Avant MongoDB 5.0 elle était immuable. Aujourd'hui `reshardCollection` (5.0+) permet de la changer et `refineCollectionShardKey` (4.4+) d'y ajouter un suffixe, mais un reshard sur une collection de plusieurs centaines de Go est une opération longue qui consomme beaucoup de ressources : on la planifie comme un projet, on ne la fait pas « pour voir ».

On a opté pour une **compound shard key** `{ tenantId: 1, createdAt: 1 }` plutôt qu'un `_id` hashé. Pourquoi :

- les requêtes filtrent presque toujours par `tenantId`, donc elles ciblent un seul shard (une requête ciblée contre un scatter-gather sur tous les shards, c'est la différence entre 20 ms et plusieurs centaines) ;
- `createdAt` en deuxième position permet de découper un gros tenant en plusieurs chunks ;
- la distribution est équilibrée parce que nos tenants ont des volumes comparables.

```javascript
sh.enableSharding("proddb")
sh.shardCollection("proddb.events", { tenantId: 1, createdAt: 1 })
```

Piège classique : les **jumbo chunks**. Si une valeur de shard key concentre trop de données (un tenant énorme avec une clé de partition trop grossière), le chunk ne peut plus être découpé ni migré. Le suffixe `createdAt` règle cela dans notre cas. À l'inverse, **ne mettez jamais un champ monotone en première position** (un timestamp, un ObjectId) : toutes les insertions arrivent sur le dernier chunk, donc sur un seul shard, et vous avez payé un cluster pour utiliser un nœud.

> [!TIP]
> Avant de shard, regardez la distribution réelle avec `db.events.getShardDistribution()` après une charge de test, et vérifiez avec `explain()` que vos requêtes principales affichent `SINGLE_SHARD` et non `SHARD_MERGE` sur tous les shards.

## PBM (Percona Backup for MongoDB) vs mongodump

`mongodump` a deux problèmes fondamentaux en production :

1. **Pas cohérent sur un cluster shardé** : chaque shard est dumpé indépendamment, et les transactions distribuées ne sont pas atomiques dans le backup ;
2. **Pas incrémental** : chaque backup est un full, donc lent et gourmand en stockage, et la restauration (`mongorestore`) doit reconstruire tous les index.

PBM résout les deux. Il coordonne un agent par nœud (`pbm-agent`), prend des snapshots cohérents sur l'ensemble du cluster et archive l'oplog en continu pour permettre une restauration **point-in-time** (PITR) à la seconde près entre deux snapshots.

```yaml
# pbm-config.yaml
storage:
  type: s3
  s3:
    region: fr-east-1
    bucket: mongo-backups-prod
    endpointUrl: https://s3.internal.example
    credentials:
      access-key-id: "<injecté par le gestionnaire de secrets>"
      secret-access-key: "<injecté par le gestionnaire de secrets>"

pitr:
  enabled: true
  oplogSpanMin: 10

backup:
  compression: pgzip
  compressionLevel: 6
```

```bash
pbm config --file pbm-config.yaml
pbm backup                      # snapshot complet, planifié par cron (dimanche 02h00)
pbm status                      # état des agents, des backups et du PITR
pbm list                        # snapshots et plages PITR disponibles
```

Notre politique : full le dimanche à 02h00, PITR activé en continu avec des tranches d'oplog de 10 minutes, rétention de 4 fulls (`pbm delete-backup --older-than 28d` en tâche planifiée).

> [!IMPORTANT]
> Un backup que vous n'avez jamais restauré est une hypothèse, pas un backup. La restauration PBM sur un cluster shardé impose de couper le trafic applicatif (arrêt des mongos ou des applications), car elle remplace les données en place. On la répète sur un environnement de test, jamais en découvrant la procédure en pleine panne.

```bash
# Restauration sur un environnement de test
pbm restore --time="2026-04-14T10:30:00"
pbm status    # suivre la progression
```

On exécute un test de restauration mensuel automatique via un job GitLab CI : il restaure le dernier snapshot plus le PITR sur le staging, puis vérifie des comptages de documents et un échantillon de checksums sur les collections critiques. Le job échoue bruyamment si l'écart dépasse un seuil.

## Alerting : les métriques qui comptent vraiment

Prometheus et Grafana collectent les métriques via `mongodb_exporter`. Les alertes qu'on garde en production :

| Métrique | Seuil | Raison |
|---|---|---|
| `mongodb_mongod_replset_member_health` | < 1 | Membre down |
| Retard de réplication (`replset_member_replication_lag`) | > 30 s | Secondary en retard, risque pour le `majority` |
| Fenêtre d'oplog | < 12 h | Risque de resync complète |
| `mongodb_connections{state="current"}` | > 80 % du max | Saturation des connexions |
| Latence d'écriture p99 | > 100 ms | Problème de performance |
| Statut PBM | différent de `done` après la fenêtre | Backup raté |

Les noms exacts des métriques dépendent de la version de l'exporter : validez-les dans votre Prometheus avant d'écrire la règle.

Le piège du replication lag : une alerte qui se déclenche à 3h du matin à cause d'un index build. Ajoutez une condition `for: 10m` plutôt que de réveiller quelqu'un pour un pic de 40 secondes.

## Bonnes pratiques

1. **Nombre impair de votants**, répartis sur trois domaines de panne (AZ ou sites). Un PSA est un pis-aller, pas une cible.
2. **Fixez `w: "majority"`** dans la connection string pour les données qui comptent, et mesurez le coût de latence avant de l'abandonner ailleurs.
3. **Dimensionnez l'oplog sur la fenêtre, pas sur le volume** : visez au moins 24 h de fenêtre en pointe et alertez sous 12 h.
4. **Ne sharder que sous la contrainte** : collection de plus de 100 Go, patterns d'accès connus, shard key testée sur des données réalistes.
5. **Jamais de champ monotone en tête de shard key** ; préférez une clé composée qui cible un shard et se découpe en chunks.
6. **Cantonnez les lectures sur secondaries** aux traitements qui tolèrent le retard, avec `maxStalenessSeconds`.
7. **Sauvegardez avec PBM (PITR activé)** et **automatisez le test de restauration** : un backup non restauré ne compte pas.
8. **Hébergez Ops Manager et son Application Database hors des clusters qu'ils supervisent**, avec leur propre HA.
9. **Répétez la panne** : un `rs.stepDown()` en heures ouvrées valide vos drivers et vos timeouts, une vraie panne à 3h du matin n'est pas le moment de le découvrir.

## Ce qu'on referait différemment

**Ops Manager en Kubernetes.** On l'a installé sur VMs. En rétrospective, l'opérateur Kubernetes MongoDB Enterprise aurait simplifié le cycle de vie. La migration depuis les VMs n'est pas triviale : c'est un projet en cours.

**Monitoring de l'oplog dès le début.** On a subi une resynchronisation complète à 2h du matin parce que la fenêtre d'oplog était tombée à 4 heures après un pic d'écritures. Depuis, on alerte sous 12 h.

**Tests de restauration automatisés.** Ajoutés après le premier vrai incident, pas avant. Le test de backup ne vaut rien si on ne teste pas la restauration.

---

Si tu mets en place MongoDB en production et que tu as des questions sur l'architecture ou le sizing, les commentaires sont ouverts.
