---
title: "Mon kubectl cheatsheet de production (mis à jour 2025)"
date: "2025-02-08"
excerpt: "Les commandes kubectl que j'utilise vraiment en prod, classées par situation d'urgence, avec le réflexe qui évite l'incident : contexte, dry-run, drain, rollback, suppression forcée."
tags: ["kubernetes", "kubectl", "cheatsheet", "devops"]
level: "debutant"
---

Ce n'est pas un énième tutoriel kubectl. Ce sont les commandes que j'ai dans mes snippets parce qu'elles m'ont sauvé la mise en production, et, tout aussi important, les **réflexes** qui les accompagnent. Une commande correcte lancée sur le mauvais cluster est une commande dangereuse.

Un cas vécu pour fixer les idées : un jeudi à 17h50, un `kubectl scale deployment/api --replicas=0` destiné à staging est parti sur le contexte `production-eu-west-1` resté actif dans mon terminal. Trente secondes de coupure complète, détectées par la sonde externe, rattrapées par un `--replicas=6`. Rien de grave, mais depuis, j'applique les règles de la section suivante sans exception.

## Avant toute commande : où suis-je ?

```bash
# Contexte et namespace courants : à lire AVANT chaque action qui modifie quelque chose
kubectl config current-context
kubectl config view --minify --output 'jsonpath={..namespace}{"\n"}'

# Mieux : être explicite, ne jamais dépendre de l'état du shell
kubectl --context production-eu-west-1 -n payments get pods
```

> [!IMPORTANT]
> Pour toute commande qui **modifie** l'état (scale, delete, drain, rollout, apply), passez `--context` et `-n` explicitement dans la ligne. Le contexte « courant » est un état global partagé entre tous vos onglets de terminal : un `use-context` dans l'un change le comportement de l'autre.

Deux filets de sécurité gratuits avant d'appliquer un manifeste :

```bash
# Que va-t-il changer, exactement ? (compare l'état du cluster au fichier)
kubectl diff -f deployment.yaml

# Validation côté serveur (admission webhooks, schémas, quotas), sans rien persister
kubectl apply -f deployment.yaml --dry-run=server
```

`--dry-run=client` ne valide que le format ; seul `--dry-run=server` passe par l'API server et ses webhooks d'admission, donc voit les vraies erreurs.

## Diagnostic rapide

```bash
# Vue d'ensemble immédiate
kubectl get pods,svc,deploy,ingress -n <ns> -o wide

# Uniquement ce qui ne tourne pas
kubectl get pods -A --field-selector=status.phase!=Running

# Qu'est-ce qui ne va pas ? Les événements les plus récents en bas
kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -30

# Pod qui refuse de démarrer : la section Events est en bas de describe
kubectl describe pod <pod> -n <ns> | tail -40

# Pod qui redémarre : les logs de l'instance PRÉCÉDENTE (celle qui a planté)
kubectl logs <pod> -n <ns> --previous

# Logs en temps réel multi-pods
kubectl logs -n <ns> -l app=<name> -f --max-log-requests=10
```

L'ordre compte. `get` répond à « quoi ? », `describe` à « pourquoi ? » (événements, raison du dernier arrêt, sondes), `logs --previous` à « qu'a dit l'application avant de mourir ? ». Sans `--previous`, on lit les logs de l'instance toute neuve, qui n'ont généralement rien à dire.

| Statut dans `get pods` | Ce que ça signifie | Première commande |
|---|---|---|
| `Pending` | non planifié (ressources, taints, PVC) | `describe pod`, section Events |
| `ImagePullBackOff` | image introuvable ou secret de registre absent | `describe pod` |
| `CrashLoopBackOff` | le conteneur démarre puis plante | `logs --previous` |
| `OOMKilled` (dans `describe`) | limite mémoire dépassée | voir mon article sur l'OOMKill |
| `Terminating` bloqué | finalizer ou nœud injoignable | `get pod -o yaml`, champ `finalizers` |

## Le cluster en 3D : l'effet réel de chaque commande

Lire une cheatsheet ne dit pas ce que la commande *fait* au cluster. La maquette ci-dessous reprend le scénario du jeudi soir : une release v2 défectueuse est déployée, deux pods sont en `CrashLoopBackOff`, et vous devez libérer un nœud pour maintenance.

[[viz:k8s-cluster]]

Jouez-la dans cet ordre : `get`, `describe`, puis tentez `drain` avec le PodDisruptionBudget activé. Le drain échoue tant que la release n'est pas corrigée. Ce n'est pas un bug : c'est le PDB qui fait son travail, et c'est pour ça que `rollout undo` vient avant `drain`.

## Accès et debug

```bash
# Shell dans un pod
kubectl exec -it <pod> -n <ns> -- /bin/sh

# Sans shell dans l'image (distroless) ? Conteneur éphémère (stable depuis K8s 1.25)
kubectl debug -it <pod> -n <ns> --image=nicolaka/netshoot --target=<container>

# Déboguer sur une COPIE du pod : on ne touche pas à l'original en prod
kubectl debug <pod> -n <ns> -it --copy-to=<pod>-debug --image=busybox --share-processes

# Copier un fichier depuis/vers un pod
kubectl cp <ns>/<pod>:/app/logs/error.log ./error.log
kubectl cp ./config.yaml <ns>/<pod>:/tmp/config.yaml

# Port-forward pour tester en local
kubectl port-forward -n <ns> svc/<service> 8080:80
```

> [!NOTE]
> `kubectl cp` s'appuie sur `tar` dans le conteneur : il échoue sur les images distroless. Dans ce cas, passez par un conteneur éphémère avec `--target` (il partage l'espace de processus et on lit alors `/proc/<pid>/root/...`).

> [!WARNING]
> `kubectl exec` en production laisse une trace dans les logs d'audit, et un shell interactif sur un pod qui sert du trafic est une porte ouverte aux modifications non reproductibles. Si vous corrigez quelque chose à la main dans un pod, il disparaîtra au prochain redémarrage : reportez-le dans le manifeste.

## Manipulations : cordon, drain, rollout

C'est la partie où une erreur coûte cher. Les trois commandes ci-dessous ne font pas la même chose, et les confondre est la source d'incidents la plus courante que j'aie vue.

```bash
# cordon : marque le nœud « non planifiable ». Les pods existants ne bougent PAS.
kubectl cordon <noeud>

# drain : cordon + éviction progressive des pods (respecte les PodDisruptionBudgets)
kubectl drain <noeud> --ignore-daemonsets --delete-emptydir-data --timeout=300s

# Remettre le nœud en service après la maintenance
kubectl uncordon <noeud>
```

`drain` commence toujours par un cordon, puis évince les pods via l'API d'éviction, qui **respecte les PodDisruptionBudgets**. C'est la différence avec un `kubectl delete pod` brutal. `--ignore-daemonsets` est obligatoire dès qu'un DaemonSet tourne sur le nœud (agents de logs, CNI), et `--delete-emptydir-data` accepte de perdre le contenu des volumes `emptyDir`, ce qui est volontaire mais à connaître.

Un PodDisruptionBudget minimal, à avoir sur tout service à plusieurs réplicas :

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: api
  namespace: payments
spec:
  minAvailable: 4        # ou maxUnavailable: 1
  selector:
    matchLabels:
      app: api
```

> [!WARNING]
> Un PDB trop strict (`minAvailable` égal au nombre de réplicas) bloque tous les drains, donc toutes les mises à jour de nœuds. Et un PDB sur un déploiement à 1 réplica fait la même chose. Le symptôme : `Cannot evict pod as it would violate the pod's disruption budget`, en boucle. La bonne réponse n'est pas de supprimer le PDB à l'arrache, mais de comprendre pourquoi vous n'avez pas assez de pods sains, comme dans la maquette.

### Rollout et rollback

```bash
# Restart d'un deployment (rolling : pas de coupure SI replicas > 1 et readinessProbe correcte)
kubectl rollout restart deployment/<name> -n <ns>

# Suivre l'avancement, avec un délai : le code de sortie est non nul en cas d'échec (utile en CI)
kubectl rollout status deployment/<name> -n <ns> --timeout=120s

# Voir l'historique et inspecter une révision précise
kubectl rollout history deployment/<name> -n <ns>
kubectl rollout history deployment/<name> -n <ns> --revision=3

# Rollback au déploiement précédent, ou à une révision choisie
kubectl rollout undo deployment/<name> -n <ns>
kubectl rollout undo deployment/<name> -n <ns> --to-revision=3
```

Pourquoi `rollout undo` est le bon premier réflexe quand une release casse : il rebascule vers l'ancien ReplicaSet, déjà connu, déjà testé, sans dépendre de votre pipeline CI. Les anciens ReplicaSets sont conservés dans la limite de `spec.revisionHistoryLimit` (10 par défaut) ; ne mettez pas cette valeur à 0, vous supprimeriez votre ligne de retraite.

> [!TIP]
> Annotez chaque déploiement avec la raison du changement : `kubectl annotate deployment/<name> kubernetes.io/change-cause="v2.3.1: fix timeout paiement"`. La colonne `CHANGE-CAUSE` de `rollout history` devient lisible, ce qui est précieux à 3h du matin.

```bash
# Scale rapide (attention : si un HPA gère ce déploiement, il reprendra la main)
kubectl scale deployment/<name> -n <ns> --replicas=3
```

> [!WARNING]
> `--replicas=0` coupe le service entièrement. Sur un déploiement piloté par un HPA, le HPA suspend son autoscaling tant que la cible est à 0, et il faut penser à le remettre en route en repassant à une valeur positive ; à l'inverse, un `--replicas=3` sera réajusté par le HPA dans ses bornes min/max. Si l'objectif est de « pauser » un workload, faites-le explicitement et prévenez.

## Labels et sélecteurs

```bash
# Ajouter / retirer un label
kubectl label pod <pod> -n <ns> debug=true
kubectl label pod <pod> -n <ns> debug-

# Trouver tous les pods avec un label
kubectl get pods -A -l env=production,tier=frontend

# Tous les pods d'un nœud précis
kubectl get pods -A -o wide --field-selector spec.nodeName=<noeud>
```

Un truc de dépannage utile : si vous retirez le label qu'utilise le sélecteur du Service (ou du ReplicaSet) sur un pod, il sort du trafic (ou le ReplicaSet en recrée un autre) mais **reste en vie**. C'est la façon propre de mettre un pod suspect « en quarantaine » pour l'examiner sans qu'il serve des clients.

## Ressources et quotas

```bash
# Consommation CPU/RAM (nécessite metrics-server)
kubectl top pods -n <ns> --sort-by=cpu
kubectl top nodes

# Quotas et limites par défaut d'un namespace
kubectl describe resourcequota -n <ns>
kubectl describe limitrange -n <ns>

# Ce que le nœud a réellement alloué (requests/limits cumulées)
kubectl describe node <noeud> | grep -A8 "Allocated resources"
```

`kubectl top` donne la consommation instantanée mesurée, pas les requests. Un nœud peut être « plein » côté scheduler (requests cumulées) tout en étant à 20 % de CPU réel : c'est `describe node` qu'il faut lire quand un pod reste `Pending` avec `Insufficient cpu`.

## Secrets et ConfigMaps

```bash
# Voir un secret décodé
kubectl get secret <name> -n <ns> -o json | jq '.data | map_values(@base64d)'

# Créer un secret depuis des fichiers
kubectl create secret generic <name> \
  --from-file=tls.crt=./cert.pem \
  --from-file=tls.key=./key.pem \
  -n <ns>

# Faire prendre en compte un ConfigMap modifié
kubectl rollout restart deployment/<name> -n <ns>
```

Pourquoi le `rollout restart` après un changement de ConfigMap : monté en **volume**, le fichier finit par être mis à jour dans le pod (avec un délai de synchronisation du kubelet), mais l'application doit relire le fichier. Exposé en **variable d'environnement**, il n'est jamais rafraîchi : seul un redémarrage du pod le prend en compte.

> [!WARNING]
> Base64 n'est pas du chiffrement : quiconque peut faire `get secret` lit le secret. Restreignez ce droit par RBAC (`kubectl auth can-i get secrets -n <ns> --as=<user>` pour vérifier) et ne collez jamais la sortie décodée dans un ticket ou un chat.

## Network debug

```bash
# Tester la connectivité depuis un pod temporaire (supprimé en sortie)
kubectl run netcheck --rm -it --image=nicolaka/netshoot -- \
  curl -v http://my-service.namespace.svc.cluster.local:8080/health

# Un Service sans endpoints = sélecteur qui ne correspond à aucun pod prêt
kubectl get endpoints <svc> -n <ns>

# Résolution DNS
kubectl run dnscheck --rm -it --image=busybox -- \
  nslookup my-service.namespace.svc.cluster.local
```

Quand un Service « ne répond pas », la liste d'`endpoints` vide est la cause numéro un : soit les labels du Service ne correspondent pas à ceux des pods, soit aucun pod n'est `Ready` (readinessProbe en échec). Testez ça avant de soupçonner le réseau.

## Nettoyage

```bash
# Supprimer les pods en échec ou terminés
kubectl delete pods -A --field-selector=status.phase=Failed
kubectl delete pods -A --field-selector=status.phase=Succeeded

# Forcer la suppression d'un pod bloqué en Terminating
kubectl delete pod <pod> -n <ns> --grace-period=0 --force
```

> [!WARNING]
> `--force --grace-period=0` retire l'objet de l'API **sans attendre la confirmation que le conteneur est arrêté**. Sur un pod de StatefulSet (base de données, file de messages), vous risquez d'avoir deux instances avec la même identité et le même volume en même temps. Cherchez d'abord la cause (`finalizers`, nœud `NotReady`) ; n'utilisez le `--force` qu'en sachant que le processus est réellement mort.

## Alias à mettre dans son .bashrc

```bash
alias k='kubectl'
alias kgp='kubectl get pods'
alias kgpa='kubectl get pods -A'
alias kdp='kubectl describe pod'
alias klf='kubectl logs -f'
alias kex='kubectl exec -it'
alias kns='kubectl config set-context --current --namespace'
```

Évitez les alias qui **modifient** (`kdel`, `kscale`) : un alias raccourcit la frappe, pas la réflexion.

## Ma config kubeconfig multi-clusters

```bash
# Lister / changer / lire le contexte
kubectl config get-contexts
kubectl config use-context production-eu-west-1
kubectl config current-context

# Fusionner deux kubeconfigs
KUBECONFIG=~/.kube/config-prod:~/.kube/config-staging \
  kubectl config view --flatten > ~/.kube/config.new && mv ~/.kube/config.new ~/.kube/config
```

> [!TIP]
> J'utilise [kubectx + kubens](https://github.com/ahmetb/kubectx) pour switcher de contexte/namespace en une commande, et j'affiche le contexte courant dans mon prompt (en rouge pour la prod). Indispensable quand on gère 10+ clusters.

## Les bonnes pratiques, résumées

1. **Lisez le contexte avant d'écrire.** `--context` et `-n` explicites sur toute commande qui modifie quoi que ce soit.
2. **Lecture avant écriture.** `get` puis `describe` puis `logs --previous` avant de toucher au cluster.
3. **`diff` et `--dry-run=server` avant `apply`.** Voir le changement, le faire valider par l'API server.
4. **`rollout undo` avant de diagnostiquer longuement.** Si la dernière release est suspecte, revenez en arrière d'abord, enquêtez ensuite.
5. **`drain` plutôt que `delete pod`**, avec un PodDisruptionBudget sur chaque service à plusieurs réplicas.
6. **Corrigez les causes, pas les symptômes.** Pas de `--force` ni de `exec` correctif sans reporter le changement dans le manifeste (GitOps).
7. **Un pod suspect se met en quarantaine** (retrait du label) plutôt que de se supprimer : vous gardez la preuve.
8. **Documentez le `change-cause`** de chaque déploiement : votre futur vous, à 3h du matin, vous dira merci.
