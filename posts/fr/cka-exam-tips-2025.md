---
title: "CKA 2025 : ce que j'aurais voulu savoir avant de passer l'examen"
date: "2025-04-10"
excerpt: "J'ai passé la CKA en mars 2025 avec un score de 91 %. Mes vraies notes de préparation : la stratégie de temps, les pièges qui coûtent des points, les procédures à connaître par cœur (etcd, upgrade) et comment répartir ses heures de révision selon le poids des domaines."
tags: ["kubernetes", "CKA", "certification", "career"]
level: "intermediaire"
---

Score final : **91 %**. Temps restant : 8 minutes sur 120. Voici ce que j'aurais voulu savoir avant de commencer.

## Format de l'examen

- **Environ 17 tâches pratiques** dans un environnement terminal réel (le nombre varie d'une session à l'autre).
- **120 minutes** : c'est court, soit **environ 7 minutes par tâche** en moyenne.
- **Score minimum : 66 %.**
- **Documentation autorisée** : la documentation officielle de Kubernetes (kubernetes.io/docs) et quelques sites listés par la Linux Foundation. Relisez la liste à jour avant le jour J.
- Chaque tâche est notée **partiellement** : mieux vaut 3 étapes sur 4 réussies que rien.

Le poids des domaines (programme 2025) :

| Domaine | Poids |
|---|---|
| Troubleshooting | 30 % |
| Cluster Architecture, Installation & Configuration | 25 % |
| Services & Networking | 20 % |
| Workloads & Scheduling | 15 % |
| Storage | 10 % |

> [!NOTE]
> Le programme évolue : celui de 2025 a ajouté, à ma connaissance, des sujets comme Gateway API, Helm/Kustomize, CNI et CRD/opérateurs. Les pourcentages ci-dessus sont ceux que j'ai vus ; vérifiez toujours le curriculum officiel de la Linux Foundation avant de planifier.

La maquette ci-dessous traduit ces poids en colonnes : la hauteur de la cage est le poids du domaine, la partie pleine est votre maîtrise estimée. Répartissez vos heures de révision avec les curseurs. C'est un modèle pédagogique (la maîtrise suit une courbe qui s'aplatit : les premières heures rapportent plus que les dernières), pas une prédiction de score.

[[viz:cka-domains]]

Ce qu'elle montre bien : le troubleshooting pèse à lui seul presque le tiers de la note et demande le plus d'heures pour être maîtrisé. Réviser le stockage jusqu'à la perfection (10 %) pendant que le réseau et le dépannage restent fragiles est l'erreur la plus courante.

## Préparer son terminal

Première minute de l'examen. Certains éléments (l'alias `k`, l'auto-complétion) sont souvent déjà configurés : **vérifiez** avant de les redéfinir. Sinon :

```bash
alias k=kubectl
export do="--dry-run=client -o yaml"
export now="--grace-period=0 --force"

source <(kubectl completion bash)
complete -F __start_kubectl k
```

Et un `~/.vimrc` minimal : le YAML déteste les tabulations.

```vim
set expandtab tabstop=2 shiftwidth=2
```

Ces quelques lignes se rentabilisent en quelques tâches : taper `k` plutôt que `kubectl`, compléter les noms de ressources, éviter une erreur d'indentation qui coûte 3 minutes de débogage.

## Les commandes impératives : ne pas écrire de YAML à la main

Le réflexe qui fait gagner le plus de temps : générer le squelette avec `$do`, puis ne modifier que le nécessaire.

```bash
# Pod
k run nginx --image=nginx $do > pod.yaml

# Deployment
k create deployment app --image=nginx --replicas=3 $do > deploy.yaml

# Service pour exposer un deployment
k expose deployment app --port=80 --target-port=8080 --type=ClusterIP $do > svc.yaml

# ConfigMap et Secret
k create configmap myconfig --from-literal=key=value $do
k create secret generic mysecret --from-literal=password=s3cr3t $do

# ServiceAccount, Role et RoleBinding
k create serviceaccount mysa -n mynamespace $do
k create role pod-reader --verb=get,list,watch --resource=pods $do
k create rolebinding pod-reader-binding --role=pod-reader --user=alice $do

# Modifier sans éditer le YAML
k scale deployment app --replicas=5
k set image deployment/app nginx=nginx:1.27
k rollout undo deployment/app
k label node worker1 disktype=ssd
k taint nodes worker1 dedicated=gpu:NoSchedule

# Chercher un champ sans quitter le terminal
k explain pod.spec.containers.resources
```

> [!TIP]
> `k explain <ressource>.<champ>` est plus rapide que de chercher dans la documentation web, et reflète la version exacte du cluster. À utiliser dès qu'un champ de YAML vous échappe.

## Troubleshooting (30 %) : là où l'examen se gagne

Une méthode vaut mieux que cent astuces : **observer d'abord, hypothèse ensuite, corriger en dernier**.

### Pod qui ne démarre pas

```bash
k get pod <nom> -o wide         # statut, nœud
k describe pod <nom>            # lire la section Events en bas
k logs <pod>                    # logs du conteneur
k logs <pod> --previous         # logs du conteneur précédent (CrashLoopBackOff)
```

Lecture rapide de l'état :

| Statut | Cause fréquente |
|---|---|
| `Pending` | ressources insuffisantes, taint sans toleration, `nodeSelector` introuvable, PVC non lié |
| `ImagePullBackOff` | nom ou tag d'image faux, registre privé sans `imagePullSecrets` |
| `CrashLoopBackOff` | l'application plante (voir `--previous`), mauvaise commande, sonde qui échoue |
| `CreateContainerConfigError` | ConfigMap ou Secret référencé inexistant |

### Nœud `NotReady`

```bash
k describe node <nom>           # section Conditions
ssh <nœud>
systemctl status kubelet
journalctl -u kubelet -n 50 --no-pager
```

Cause classique : le kubelet est arrêté (`systemctl start kubelet` puis `systemctl enable kubelet`) ou sa configuration est fausse (`/var/lib/kubelet/config.yaml`, ou le fichier de service). Côté runtime, `crictl ps -a` et `crictl logs` remplacent `docker` sur les nœuds actuels.

### Composant du control plane en panne

Les composants du control plane créés par kubeadm sont des **pods statiques** : leurs manifests sont dans `/etc/kubernetes/manifests/`. Un `kube-apiserver` qui ne démarre pas vient presque toujours d'une faute dans son manifest (un flag, un chemin de certificat). Le kubelet recrée le pod dès que le fichier est corrigé.

```bash
ls /etc/kubernetes/manifests/
crictl ps -a | grep kube-apiserver
crictl logs <id>
```

### Problème réseau, Service injoignable

```bash
k get svc,endpoints <service>     # des endpoints vides = le selector ne correspond à aucun pod
k get pods --show-labels          # comparer avec le selector du Service
k run test --rm -it --image=busybox -- nslookup <service>.<namespace>
k -n kube-system get pods -l k8s-app=kube-dns
k get networkpolicies -A
```

> [!WARNING]
> Un Service sans endpoint est presque toujours un problème de **labels** : le `selector` du Service doit correspondre aux labels du **pod** (pas du Deployment). Vérifiez aussi que `targetPort` correspond au port d'écoute réel du conteneur.

## Cluster Architecture (25 %) : les procédures à connaître par cœur

### Sauvegarde et restauration d'etcd

Cette tâche tombe très souvent. Les chemins des certificats se lisent dans le manifest de etcd, inutile de les mémoriser :

```bash
grep -E "\-\-(cert-file|key-file|trusted-ca-file|data-dir|listen-client)" /etc/kubernetes/manifests/etcd.yaml
```

```bash
# Sauvegarde
ETCDCTL_API=3 etcdctl snapshot save /opt/backup/etcd.db \
  --endpoints=https://127.0.0.1:2379 \
  --cacert=/etc/kubernetes/pki/etcd/ca.crt \
  --cert=/etc/kubernetes/pki/etcd/server.crt \
  --key=/etc/kubernetes/pki/etcd/server.key

# Vérification
ETCDCTL_API=3 etcdctl snapshot status /opt/backup/etcd.db --write-out=table

# Restauration vers un nouveau répertoire de données
# (avec etcdutl sur les versions récentes d'etcd, etcdctl sur les plus anciennes)
etcdutl snapshot restore /opt/backup/etcd.db --data-dir=/var/lib/etcd-restore
```

L'étape qu'on oublie : après la restauration, il faut **faire pointer etcd vers le nouveau répertoire**, en modifiant dans `/etc/kubernetes/manifests/etcd.yaml` le volume `hostPath` nommé `etcd-data` (`path: /var/lib/etcd-restore`). Le kubelet redémarre alors etcd tout seul ; patientez une minute avant de relancer des `kubectl`.

> [!IMPORTANT]
> Sans la modification du `hostPath`, la restauration est faite mais **jamais utilisée** : etcd continue de lire l'ancien répertoire. C'est l'erreur qui coûte le plus de points sur cette tâche.

### Mise à jour d'un cluster avec kubeadm

Un ordre précis, que beaucoup inversent (on met à jour **kubeadm d'abord**, le kubelet ensuite) :

```bash
# Sur le control plane
apt-mark unhold kubeadm
apt-get update && apt-get install -y kubeadm=1.29.x-1.1
apt-mark hold kubeadm

kubeadm upgrade plan
kubeadm upgrade apply v1.29.x

# Puis le kubelet et kubectl du nœud
k drain <control-plane> --ignore-daemonsets --delete-emptydir-data
apt-get install -y kubelet=1.29.x-1.1 kubectl=1.29.x-1.1
systemctl daemon-reload && systemctl restart kubelet
k uncordon <control-plane>
```

```bash
# Sur chaque worker : drainer depuis le control plane, puis sur le worker
apt-get install -y kubeadm=1.29.x-1.1
kubeadm upgrade node
apt-get install -y kubelet=1.29.x-1.1
systemctl daemon-reload && systemctl restart kubelet
# puis, depuis le control plane : k uncordon <worker>
```

Remplacez `1.29.x` par la version demandée. Notez la différence : `kubeadm upgrade apply` sur le premier nœud de control plane, `kubeadm upgrade node` sur les autres nœuds.

### RBAC

`k create role` et `k create rolebinding` (ci-dessus), puis vérifier avec :

```bash
k auth can-i list pods --as alice -n mynamespace
```

## Workloads & Scheduling (15 %)

À savoir faire vite : un Deployment avec stratégie de mise à jour, un rollback, des `requests`/`limits`, un `nodeSelector` ou une affinité, une `toleration` pour un taint, un DaemonSet (générer un Deployment avec `$do`, puis remplacer `kind` et supprimer `replicas`/`strategy`), un Job ou CronJob (`k create job` / `k create cronjob`), des sondes de liveness/readiness.

## Storage (10 %)

```bash
k get pv,pvc,storageclass -A
```

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: my-pvc
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 1Gi
  storageClassName: standard
```

Un PVC reste en `Pending` quand aucun PV ne correspond : `storageClassName`, taille demandée supérieure à celle du PV, ou `accessModes` incompatibles. Avec un PV `hostPath`, rappelez-vous que le chemin vit sur **un seul** nœud.

## Les pièges classiques

1. **Oublier `-n <namespace>`.** Beaucoup de tâches ciblent un namespace non `default` : vérifiez à chaque commande.
2. **Oublier de changer de contexte.** Chaque tâche indique une commande `kubectl config use-context <nom>` à copier-coller en premier.
3. **Perdre 20 minutes sur une tâche à 4 %.** Marquez-la, passez à la suivante, revenez si le temps le permet.
4. **Ne pas vérifier son travail.** Un `k get` ou un `k describe` après chaque tâche pour confirmer l'état attendu.
5. **Modifier un pod existant.** Beaucoup de champs sont immuables : `k replace --force -f pod.yaml` supprime et recrée.
6. **Fautes d'indentation dans le YAML.** C'est le but du `.vimrc` ci-dessus.

## Stratégie de temps

- **Première passe (≈ 70 % du temps)** : faites tout ce qui est rapide et certain. Laissez les tâches longues ou incertaines.
- **Deuxième passe** : reprenez les tâches laissées, en commençant par celles qui valent le plus de points.
- **Dix dernières minutes** : relecture des tâches de gros poids (namespace correct ? contexte correct ?).

Cette discipline m'a permis de finir avec 8 minutes d'avance pour relire : sans elle, le temps passé sur une seule tâche difficile se paie sur toutes les autres.

## Planning de révision (4 semaines)

| Semaine | Focus |
|---|---|
| S1 | Premier mock exam Killer.sh : identifier les lacunes |
| S2 | Réviser les domaines faibles (pondérés par leur poids) + labs pratiques |
| S3 | Deuxième mock exam Killer.sh, travail du timing |
| S4 | Révision légère, repos 2 jours avant l'examen |

> [!TIP]
> Killer.sh (inclus avec l'inscription) est plus difficile que l'examen réel. Si vous y arrivez avec du temps de reste, vous êtes prêt. Refaites-le **sans** regarder la solution : c'est la vitesse qui compte autant que la réponse.

## Bonnes pratiques à retenir

> [!IMPORTANT]
> L'examen ne teste pas ce que vous savez, il teste ce que vous savez faire **en sept minutes**. La vitesse, c'est de l'entraînement, pas du talent.

1. **Révisez au prorata du poids** : le troubleshooting et l'architecture représentent plus de la moitié de la note.
2. **Générez, ne tapez pas** : `$do`, commandes impératives, `k explain`.
3. **Contexte et namespace d'abord** : copiez `use-context` en début de tâche, ajoutez `-n`.
4. **Vérifiez chaque tâche** avec un `get` ou `describe`.
5. **Sachez par cœur les procédures longues** : sauvegarde et restauration d'etcd (et l'étape du `hostPath`), mise à jour kubeadm dans le bon ordre.
6. **Découpez le temps** : une première passe rapide, une seconde pour les tâches difficiles.
7. **Entraînez-vous dans les conditions réelles** : deux sessions Killer.sh, navigateur limité à la documentation autorisée.
8. **Dormez**. Reposez-vous 2 jours avant : une journée de bachotage de plus ne remplace pas un esprit clair.

> [!WARNING]
> Les règles de l'examen (environnement, sites autorisés, nombre de tâches, version de Kubernetes) évoluent. Lisez le **Candidate Handbook** de la Linux Foundation avant de réserver votre créneau, pas seulement ces notes.

## Ressources

- [Documentation Kubernetes](https://kubernetes.io/docs) : à connaître pour la navigation, pas seulement le contenu
- [Killer.sh](https://killer.sh) : le meilleur simulateur d'examen
- Un Taskfile personnel avec tous mes one-liners (publié sur ce blog prochainement)
