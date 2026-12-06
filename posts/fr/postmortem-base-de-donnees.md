---
title: "Post-mortem : 4h d'indisponibilité à cause d'un index manquant"
date: "2025-03-02"
excerpt: "Comment une migration de base de données apparemment anodine a causé 4 heures de dégradation de service, ce qu'on a appris sur la détection, le diagnostic et les migrations sûres, et ce qu'on a changé pour que ça n'arrive plus."
tags: ["SRE", "postmortem", "postgresql", "incidents"]
level: "debutant"
---

**Sévérité** : P1  
**Durée** : 4h12 (14:33 → 18:45 UTC)  
**Services impactés** : API principale, portail client  
**Utilisateurs touchés** : ~12 000

Ce document suit la règle du post-mortem **sans blâme** : on décrit ce que le système et nos processus ont permis, pas qui a appuyé sur quel bouton. La personne qui a lancé la migration a suivi la procédure en vigueur ; c'est la procédure qui était insuffisante.

---

## Résumé

Une migration ajoutant une colonne `tenant_id` à une table `orders` de 45M de lignes a bloqué la table pendant environ 7 secondes, provoquant une cascade de timeouts et saturant le pool de connexions. La récupération a pris plus de 4 heures : le code déployé filtre systématiquement sur la nouvelle colonne, qui n'avait **aucun index**, et chaque requête est devenue un parcours séquentiel de la table entière. Le problème n'avait pas été détecté avant la mise en production parce que l'environnement de staging ne contenait que 50 000 lignes.

---

## Timeline

| Heure UTC | Événement |
|---|---|
| 14:30 | Début du déploiement v4.8.2 (code + migration) |
| 14:33 | Alerte : p99 latency > 5s sur `/api/orders` |
| 14:36 | PagerDuty déclenché, équipe mobilisée |
| 14:41 | Rollback du code déployé, pas d'amélioration |
| 15:02 | Identification de la migration comme cause probable |
| 15:15 | Analyse : verrou levé mais requêtes toujours lentes |
| 15:40 | Découverte de l'index manquant sur `tenant_id` |
| 16:10 | Lancement de `CREATE INDEX CONCURRENTLY` (2h estimées) |
| 18:45 | Index créé, latences revenues à la normale |

Quatre phases se lisent dans cette frise, et chacune a sa propre question de retour d'expérience : la **détection** (combien de temps les utilisateurs ont-ils souffert avant qu'on le sache ?), le **diagnostic** (quelles hypothèses a-t-on testées, et dans quel ordre ?), la **mitigation** (qu'est-ce qui a réellement limité les dégâts ?) et la **résolution** (comment sait-on que c'est fini ?).

Faites avancer le curseur ci-dessous : il rejoue l'incident avec la latence p99, le taux d'erreurs et les requêtes échouées cumulées, et il affiche à chaque étape ce qu'un bon post-mortem doit consigner. Activez ensuite l'alerte pour voir ce que le délai de détection change.

[[viz:incident-timeline]]

---

## Cause racine

### Ce qui s'est passé

La migration `20250302_add_tenant_id.sql`, exécutée par notre outil de migration dans **une seule transaction** :

```sql
ALTER TABLE orders ADD COLUMN tenant_id UUID;
UPDATE orders SET tenant_id = '...';  -- valeur par défaut pour 45M lignes
ALTER TABLE orders ALTER COLUMN tenant_id SET NOT NULL;
```

Chaque ligne de ce script est un piège différent :

- `ADD COLUMN` sans valeur par défaut est quasi instantané, mais il prend un verrou `ACCESS EXCLUSIVE` sur la table. Si une transaction longue est déjà en cours, cette demande de verrou **attend dans la file, et toutes les requêtes suivantes attendent derrière elle**, même de simples `SELECT`. C'est ce mécanisme, pas la durée de l'`ALTER` lui-même, qui transforme une opération « rapide » en panne.
- Le `UPDATE` d'une table de 45M lignes réécrit chaque ligne (une nouvelle version par ligne dans PostgreSQL), génère un volume énorme de WAL et de lignes mortes, et garde ses verrous de lignes jusqu'à la fin de la transaction.
- `SET NOT NULL` parcourt toute la table pour vérifier la contrainte, **sous verrou `ACCESS EXCLUSIVE`**.

> [!NOTE]
> Correction par rapport à la première version de ce document : j'y attribuais le verrou à `ADD COLUMN ... DEFAULT` sur PostgreSQL < 14. C'était inexact. Depuis PostgreSQL 11, ajouter une colonne avec une valeur par défaut **constante** ne réécrit plus la table. Ce qui coûte cher, c'est le `UPDATE` massif et le `SET NOT NULL`. La leçon reste la même, mais autant qu'elle soit exacte.

### Pourquoi l'index manquait

Le code applicatif filtre systématiquement par `tenant_id` (c'est le cœur de notre isolation multi-tenant). Sans index, chaque requête fait un parcours séquentiel sur 45M lignes. Avec 200 req/s, le pool de connexions (20 connexions max) s'est retrouvé saturé en quelques secondes : chaque requête occupait une connexion plus de 4 secondes.

```sql
-- La requête la plus fréquente, sans index :
EXPLAIN ANALYZE SELECT * FROM orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50;

-- Résultat : Seq Scan on orders (cost=0.00..890234.56 rows=12 width=384)
--            Actual time: 4231.456..4245.123 ms
```

Un petit calcul montre l'effet d'un pool : 20 connexions, requêtes de 4,2 s, soit un débit maximal d'environ 20 / 4,2 ≈ **5 requêtes par seconde** pour un trafic de 200. Tout le reste fait la queue, puis expire. L'erreur n'est pas progressive : dès que la capacité tombe sous la charge, la file explose.

> [!IMPORTANT]
> Le rollback du code (14:41) n'a rien changé, et c'était prévisible avec le recul : **un rollback applicatif ne défait pas une migration de schéma**. Ici, c'est un état de la base, pas du code, qui causait le problème. Une migration doit être traitée comme un déploiement distinct, avec son propre plan de retour arrière.

### Pourquoi c'est passé en prod

1. L'environnement de staging n'avait que 50 000 lignes : la requête y prenait 12 ms, un parcours séquentiel de 50 000 lignes reste imperceptible.
2. La review de migration n'avait pas de checklist formelle : on relisait la syntaxe, pas l'impact en volume.
3. Pas de test de charge après migration.
4. Aucun signal ne mesurait les parcours séquentiels : ils étaient invisibles tant qu'ils restaient rapides.

---

## Détection et diagnostic : ce qu'on a bien et mal fait

**Bien** : l'alerte sur le p99 a déclenché en 3 minutes (14:33), le pager 3 minutes plus tard. Sans elle, nous l'aurions appris par les clients.

**Moins bien** : 64 minutes entre l'appel (14:36) et la découverte de l'index (15:40). Le chemin a été : suspecter le code (rollback), puis la migration, puis le verrou, puis enfin les plans d'exécution. Voici le réflexe qui aurait raccourci tout cela : quand la latence monte, regarder **ce que fait la base maintenant**, avant toute hypothèse.

```sql
-- Qui travaille depuis plus de 5 secondes, et qui attend qui ?
SELECT pid, now() - query_start AS duree, state, wait_event_type, wait_event,
       pg_blocking_pids(pid) AS bloque_par, left(query, 80) AS requete
FROM pg_stat_activity
WHERE state <> 'idle' AND now() - query_start > interval '5 seconds'
ORDER BY duree DESC;

-- Les tables les plus parcourues séquentiellement
SELECT relname, seq_scan, seq_tup_read, idx_scan
FROM pg_stat_user_tables
WHERE seq_scan > 0
ORDER BY seq_tup_read DESC
LIMIT 10;
```

Une liste de requêtes identiques, actives depuis plus de 4 secondes sur `orders` et sans `wait_event` de type `Lock`, pointe tout de suite vers un plan d'exécution plutôt que vers un verrou.

> [!TIP]
> Gardez cette requête dans le runbook de l'astreinte, avec le seuil et la lecture attendue de chaque colonne. Un diagnostic qui demande de réfléchir à 3h du matin est un diagnostic qu'on rate.

---

## Mitigation : créer l'index sans aggraver l'incident

`CREATE INDEX` classique bloque les écritures sur la table pendant toute sa durée. `CONCURRENTLY` permet de continuer à écrire, au prix d'une durée plus longue (deux passes sur la table, et attente des transactions existantes) :

```sql
CREATE INDEX CONCURRENTLY idx_orders_tenant_created
  ON orders (tenant_id, created_at DESC);

-- Suivre la progression depuis une autre session
SELECT phase, blocks_done, blocks_total, tuples_done, tuples_total
FROM pg_stat_progress_create_index;
```

L'index est composite, `(tenant_id, created_at DESC)`, pour servir directement le `ORDER BY ... LIMIT 50` sans tri : un index sur `tenant_id` seul aurait été moins efficace sur la requête la plus fréquente.

> [!WARNING]
> `CREATE INDEX CONCURRENTLY` ne peut pas s'exécuter dans un bloc de transaction (donc pas dans une migration enveloppée par défaut dans une transaction), et s'il échoue ou est annulé, il laisse un index **invalide** qui continue de ralentir les écritures sans servir aux lectures. Vérifiez avec `SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;` et supprimez-le (`DROP INDEX CONCURRENTLY`) avant de réessayer.

Le temps de création a été estimé à 2 heures et a finalement duré environ 2h35, pour une table de cette taille sous charge d'écriture. Prévoir cette durée à l'avance (voir les bonnes pratiques) aurait permis de la communiquer honnêtement dès le début : une estimation fausse est plus corrosive pour la confiance qu'une grande estimation exacte.

---

## Ce qu'on a changé

### Court terme

- Ajout de l'index manquant (fait pendant l'incident)
- Alerte sur les parcours séquentiels : monitoring de `pg_stat_user_tables.seq_scan` / `seq_tup_read` sur les grosses tables
- Alerte de latence, déjà en place, resserrée :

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
    summary: "p99 > 1s sur {{ $labels.route }}"
```

(Les noms de métriques dépendent de votre instrumentation ; ce qui compte ici est le seuil à 1 s plutôt que 5 s, et un `for` court.)

### Moyen terme

**1. Checklist de revue de migration obligatoire**

```markdown
## Checklist avant toute migration
- [ ] Volume de données en prod estimé (nombre de lignes, taille)
- [ ] Verrous pris et durée estimée acceptables ? (lock_timeout défini)
- [ ] Index nécessaires créés AVANT que le code en dépende
- [ ] Plan de retour arrière du SCHÉMA (pas seulement du code) testé
- [ ] Migration déployée séparément du code qui l'utilise
- [ ] Communication aux équipes dépendantes
```

**2. Patron de migration sûr pour les grosses tables**

D'abord, un garde-fou sur les verrous, pour qu'une migration en attente de verrou échoue au lieu de bloquer toute la file :

```sql
SET lock_timeout = '3s';
SET statement_timeout = '15min';
ALTER TABLE orders ADD COLUMN tenant_id UUID;  -- instantané, nullable
```

Ensuite, un remplissage par lots **avec commit à chaque lot**. Attention : un bloc `DO $$ ... $$` s'exécute dans une seule transaction, donc il ne libère rien entre les lots. Il faut une procédure et `CALL` en dehors de toute transaction :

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
    COMMIT;              -- libère les verrous, laisse respirer le VACUUM
    PERFORM pg_sleep(0.1);
  END LOOP;
END $$;

CALL backfill_tenant_id();
```

Puis l'index, hors transaction, et la contrainte en dernier. Sur PostgreSQL 12+, une contrainte `CHECK` validée à l'avance permet à `SET NOT NULL` de sauter le parcours de table :

```sql
CREATE INDEX CONCURRENTLY idx_orders_tenant_created ON orders (tenant_id, created_at DESC);

ALTER TABLE orders ADD CONSTRAINT orders_tenant_nn CHECK (tenant_id IS NOT NULL) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_tenant_nn;   -- verrou léger, lecture/écriture continuent
ALTER TABLE orders ALTER COLUMN tenant_id SET NOT NULL;    -- rapide grâce à la contrainte validée
ALTER TABLE orders DROP CONSTRAINT orders_tenant_nn;
```

**3. Staging avec des données de taille réelle**

On anonymise et charge un dump de prod (10 % par défaut, 100 % pour les migrations critiques). Avec ces volumes, le `EXPLAIN` de la requête fautive montre le `Seq Scan` : l'incident devient visible en staging.

---

## Ce qu'on ne fera plus jamais

> « Le fait que ça marche en staging ne veut rien dire si staging n'a pas le même ordre de grandeur de données que prod. »

---

## Les bonnes pratiques à retenir

1. **Une migration est un déploiement.** Elle a son propre plan de retour arrière, indépendant de celui du code.
2. **Toujours poser `lock_timeout`** (quelques secondes) avant un `ALTER TABLE` sur une table chaude : mieux vaut un échec bruyant qu'une file de requêtes qui s'empile.
3. **Remplir par lots avec commit**, jamais en une seule instruction sur des dizaines de millions de lignes.
4. **Créer l'index avant que le code ne s'en serve**, en `CONCURRENTLY`, hors transaction, et vérifier `indisvalid`.
5. **Tester avec des volumes réalistes** : un plan d'exécution qui change avec la taille ne se voit pas sur 50 000 lignes.
6. **Alerter sur le symptôme (p99, erreurs) ET sur la cause probable** (parcours séquentiels, attentes de verrou).
7. **Face à une latence, regarder `pg_stat_activity` avant de faire des hypothèses.**
8. **Estimer et annoncer les durées honnêtement** pendant l'incident, et réévaluer au fil de l'eau.
9. **Chaque action du post-mortem a un responsable, une échéance et un moyen de vérifier qu'elle est faite.**

---

## Métriques d'impact

- **SLA mensuel** : 99.97 % → 99.42 % (SLA brisé)
- **Requêtes échouées** : ~2.3M
- **Revenu estimé impacté** : confidentiel

---

## Références

- [Zero-downtime migrations with PostgreSQL](https://gist.github.com/jcoleman/1e6ad1bf8de454c166da)  
- [PostgreSQL: ALTER TABLE and locking](https://www.postgresql.org/docs/current/sql-altertable.html)
- [PostgreSQL: CREATE INDEX (CONCURRENTLY)](https://www.postgresql.org/docs/current/sql-createindex.html)
