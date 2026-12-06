---
title: "Chasser un OOMKill à 2h du matin : méthodologie, causes réelles et bonnes pratiques"
date: "2025-01-15"
excerpt: "Un pod qui redémarre toutes les 5 minutes, des logs vides, un pager qui hurle. Comment distinguer un OOMKill d'une éviction, trouver la vraie cause (heap, fuite, limite mal posée) et verrouiller la configuration pour que ça ne revienne pas."
tags: ["kubernetes", "debugging", "SRE", "OOM"]
level: "intermediaire"
---

Il est 2h17. Alerte PagerDuty : `CrashLoopBackOff` sur le service de paiement. Les restarts s'enchaînent toutes les 5 minutes, les logs applicatifs s'arrêtent net, sans exception ni message d'arrêt propre. C'est la signature classique d'un **OOMKill** : le processus n'a jamais eu l'occasion d'écrire quoi que ce soit.

Avant de toucher à quoi que ce soit, il faut comprendre ce que Kubernetes fait réellement quand la mémoire manque.

## Ce qui se passe vraiment

La mémoire d'un conteneur est limitée par un **cgroup** du noyau Linux, configuré à partir de `resources.limits.memory`. Quand le conteneur tente d'allouer au-delà de cette limite et que le noyau ne peut rien récupérer (cache de pages, swap désactivé), l'OOM killer du noyau envoie un `SIGKILL` au processus. Pas de `SIGTERM`, donc pas de hook `preStop`, pas de flush, pas de log.

Deux mécanismes se confondent souvent :

| | OOMKill (cgroup) | Éviction (kubelet) |
|---|---|---|
| Déclencheur | le conteneur dépasse **sa** limite | le **nœud** manque de mémoire |
| Qui agit | le noyau, instantanément | le kubelet, avec un délai de grâce |
| Signe | `Reason: OOMKilled`, exit code `137` | pod en statut `Evicted`, message `The node was low on resource: memory` |
| Remède | limite ou consommation du conteneur | requests mal calibrées, nœud surchargé |

Un exit code `137` vaut `128 + 9` : le processus est mort sur le signal 9. C'est un `SIGKILL`, mais pas forcément un OOM (un `kubectl delete --force` ou une sonde de liveness en échec produisent le même code). Il faut donc confirmer la cause.

[[viz:oom-memory]]

Dans la maquette ci-dessus, la cage bleue est la limite, la colonne colorée est la consommation réelle. Montez le pic de trafic jusqu'à dépasser la cage : c'est exactement ce qu'a vu notre service Java. Activez ensuite le plafonnement du heap pour voir pourquoi il change la donne.

## Étape 1 : confirmer la cause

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

Cinq minutes et trente-huit secondes de vie : le conteneur monte en charge, puis meurt. Si la raison était `Error` ou `Completed`, on chercherait ailleurs (sonde, crash applicatif).

Pour les cas où `describe` ne suffit pas, le journal du noyau du nœud contient la trace de l'OOM killer, avec le détail de la mémoire du cgroup :

```bash
kubectl debug node/<noeud> -it --image=busybox -- chroot /host dmesg -T | grep -i "killed process"
```

## Étape 2 : lire la configuration en place

```bash
kubectl get deploy payment-svc -n payments \
  -o jsonpath='{.spec.template.spec.containers[0].resources}{"\n"}'
```

Résultat : `limits.memory: 256Mi`, pour un service Java. La configuration avait été recopiée d'un microservice Go. Un runtime Go tient dans 256 Mi, une JVM ne démarre même pas confortablement avec ça : le heap n'est qu'une partie de la consommation.

Ce que consomme une JVM dans un conteneur :

- le **heap** (`-Xmx`), la partie qu'on règle d'habitude ;
- le **metaspace** (classes chargées) et le code compilé par le JIT ;
- les **piles de threads** (≈ 1 Mi par thread, plusieurs centaines de threads pour un serveur web) ;
- les **buffers natifs** (Netty, NIO, drivers de base de données).

Règle de dimensionnement : prévoir **heap + 25 à 40 %** pour le non-heap. Un heap de 768 Mi demande une limite proche de 1 Gi, pas de 768 Mi.

## Étape 3 : regarder l'historique, pas seulement l'instant

```promql
max by (pod) (
  container_memory_working_set_bytes{namespace="payments", container="payment-svc"}
) / on (pod) max by (pod) (
  kube_pod_container_resource_limits{namespace="payments", resource="memory", container="payment-svc"}
)
```

Utilisez `working_set` et non `usage` : c'est la valeur que le noyau compare à la limite, car elle exclut le cache de pages récupérable. Ici le ratio frôlait **0,98 depuis trois jours**, avec un cran supplémentaire à chaque pic nocturne. Une courbe qui monte en escalier sans jamais redescendre, c'est une **fuite** ; une courbe qui plafonne près de la limite puis tombe, c'est un **dimensionnement**.

Ici, c'était les deux : limite trop basse, et une JVM qui ne savait pas qu'elle était dans un conteneur.

## Étape 4 : récupérer les logs de l'instance morte

```bash
kubectl logs -n payments deploy/payment-svc --previous --tail=200
```

`--previous` lit les logs du conteneur précédent. Avec un OOMKill pur, la fin du fichier est tronquée sans erreur. Si on voit `java.lang.OutOfMemoryError: Java heap space`, c'est la JVM qui a abandonné **avant** le noyau : le heap est trop petit, ce n'est pas un OOMKill au sens cgroup. Le diagnostic est différent, la correction aussi.

## Étape 5 : corriger sans empirer

La tentation, c'est de doubler la limite. Ça masque une fuite pendant quelques jours, et ça fragilise le nœud. Une correction propre en trois temps :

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

- `MaxRAMPercentage=75` : le heap se cale sur la **limite du conteneur** (le JDK 10+ lit le cgroup, c'est le comportement par défaut, mais encore faut-il ne pas surcharger avec un `-Xmx` fixe oublié) ;
- `ExitOnOutOfMemoryError` : on préfère un redémarrage net à une JVM à moitié morte qui répond encore aux sondes ;
- `HeapDumpOnOutOfMemoryError` : la seule façon de transformer « ça fuit » en « voilà l'objet qui fuit » (à analyser avec Eclipse MAT).

Appliquez, puis vérifiez que la courbe `working_set` se stabilise en dessous de 80 % pendant au moins un cycle de trafic complet, pas seulement cinq minutes après le déploiement.

## Bonnes pratiques à retenir

> [!IMPORTANT]
> Mesurez avant de dimensionner. Une limite recopiée d'un autre service est une dette qui se paie à 2h du matin.

1. **Requests = usage p50, limits = p99 + marge.** Des requests trop basses laissent le scheduler entasser les pods, ce qui provoque des évictions.
2. **Mémoire : limit = request** pour les charges critiques. Vous obtenez la classe QoS `Guaranteed`, la dernière à être évincée sous pression.
3. **Ne limitez pas le CPU de la même façon.** Un dépassement mémoire tue, un dépassement CPU ralentit (throttling). Beaucoup d'équipes posent des requests CPU et retirent la limite.
4. **Alertez à 80 % de la limite**, pas à la mort du pod. Un pod qui frôle sa limite depuis trois jours est une alerte, pas un incident.
5. **Surveillez les redémarrages**, pas seulement la mémoire :

```promql
increase(kube_pod_container_status_restarts_total{namespace="payments"}[1h]) > 3
```

6. **Activez les heap dumps** sur un volume (`emptyDir` suffit) avant l'incident, pas pendant.
7. **Testez la charge** avec des limites réalistes en préproduction : un pic nocturne est prévisible.
8. **Évaluez le VPA** en mode `Off` ou `Initial` : il recommande des valeurs à partir de l'historique réel sans redémarrer vos pods.

> [!WARNING]
> `kubectl top` affiche le working set instantané, rafraîchi toutes les ~15 secondes. Un pic de 2 secondes qui tue le pod n'y apparaîtra jamais : fiez-vous aux métriques Prometheus et au `dmesg`.

## One-liners à garder sous la main

```bash
# Tous les pods OOMKilled du cluster
kubectl get pods -A -o json | jq -r '.items[] | select(.status.containerStatuses[]?.lastState.terminated.reason=="OOMKilled") | "\(.metadata.namespace)/\(.metadata.name)"'

# Pression mémoire par nœud
kubectl describe nodes | grep -E "^Name:|MemoryPressure"

# Plus gros consommateurs
kubectl top pods -A --sort-by=memory | head -20

# QoS d'un pod
kubectl get pod <pod> -o jsonpath='{.status.qosClass}{"\n"}'
```

2h47. Le service est stable, la courbe a cessé de monter en escalier. Le lendemain, un ticket s'ouvre pour auditer **tous** les `resources` du cluster : c'est là que se trouve le vrai gain.
