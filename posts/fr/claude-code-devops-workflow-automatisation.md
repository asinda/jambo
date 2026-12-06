---
title: "Claude Code dans un workflow DevOps : ce que ça change vraiment"
date: "2026-05-06"
excerpt: "J'utilise Claude Code depuis 3 mois dans mon quotidien SRE. Ce qui m'a surpris, ce que ça remplace, ce que ça ne remplacera jamais, et surtout comment le laisser travailler sans lui confier les clés de la production : permissions, hooks, CLAUDE.md."
tags: ["claude-code", "devops", "SRE", "automatisation", "AI", "outils"]
level: "intermediaire"
---

Je suis sceptique par défaut avec les outils « IA pour dev ». Trop de promesses, trop de démos sur des hello world. Alors quand j'ai commencé à utiliser Claude Code, je m'y suis mis sans attentes, juste pour voir.

Trois mois plus tard, c'est dans mon workflow quotidien. Voici pourquoi, et surtout dans quel cadre je l'utilise, parce que la vraie question en DevOps n'est pas « est-ce que ça marche » mais « jusqu'où je le laisse agir ».

## Ce qu'est vraiment Claude Code

Claude Code n'est pas un copilote qui complète tes lignes. C'est un **agent** qui tourne dans ton terminal : il lit ton code, exécute des commandes, modifie des fichiers et enchaîne les étapes jusqu'à finir une tâche.

- **Copilote** : tu écris `docker`, il complète `docker run -d --name...`.
- **Agent** : tu dis « génère le Dockerfile de cette app Node.js, multi-stage, utilisateur non-root », il lit ton `package.json`, écrit le fichier, lance un `docker build` pour vérifier et t'explique ses choix.

```bash
# Installation
npm install -g @anthropic-ai/claude-code

# Lancer dans ton projet
claude
```

## La boucle de l'agent, et pourquoi elle structure tout

Sous le capot, un agent répète toujours la même boucle :

1. **Contexte** : il rassemble ce qu'il sait (ton message, `CLAUDE.md`, fichiers lus, sorties de commandes précédentes).
2. **Outil** : il choisit une action (lire un fichier, éditer, lancer une commande).
3. **Résultat** : l'action produit une sortie (contenu, erreur, code de retour) qui entre dans le contexte.
4. **Vérification** : il compare le résultat à l'objectif et décide de continuer ou de s'arrêter.

Ce découpage explique à la fois la puissance et les risques. La puissance : la boucle se corrige toute seule (le test échoue, il relit l'erreur, il corrige). Les risques : l'étape 2 est celle qui **agit sur le monde réel**, et l'étape 3 réinjecte dans le contexte des textes que tu n'as pas écrits (logs, pages web, issues) qui peuvent contenir des instructions malveillantes.

Dans la maquette ci-dessous, faites avancer la tâche étape par étape. Montez l'autonomie : l'agent demande moins de confirmations, mais la dernière action (un `terraform apply` en production) passe sans aucune validation. Cochez ensuite le garde-fou : l'action est bloquée **avant** d'être exécutée, quel que soit le mode.

[[viz:agent-loop]]

## Les modes de permission : quand valider, quand laisser faire

Claude Code propose plusieurs modes de permission (on passe de l'un à l'autre avec `Shift+Tab`) :

| Mode | Comportement | Mon usage |
|---|---|---|
| **Plan** | lecture seule : il explore, propose un plan, n'écrit rien | tâches multi-fichiers, code inconnu, revue avant d'agir |
| **Par défaut** | demande une confirmation pour les modifications et les commandes | tout ce qui touche à l'infra |
| **Acceptation auto des éditions** | modifie les fichiers sans demander, confirme encore les commandes | refactoring, tests, scaffolding |
| **Contournement des permissions** | aucune confirmation | uniquement dans un bac à sable jetable, jamais avec des accès de prod |

> [!IMPORTANT]
> Le mode ne remplace pas la politique de permissions : c'est le **réglage par défaut** de la vigilance. Les règles `allow` et `deny` du projet s'appliquent par-dessus, et un `deny` gagne toujours.

### Écrire les règles une fois, pour toute l'équipe

Les permissions se versionnent dans `.claude/settings.json`. On autorise ce qui est en lecture ou réversible, on interdit ce qui ne l'est pas :

```json
{
  "permissions": {
    "allow": [
      "Bash(git diff:*)",
      "Bash(git status)",
      "Bash(kubectl get:*)",
      "Bash(kubectl describe:*)",
      "Bash(terraform plan:*)"
    ],
    "deny": [
      "Bash(terraform apply:*)",
      "Bash(terraform destroy:*)",
      "Bash(kubectl delete:*)",
      "Read(./.env)",
      "Read(./secrets/**)"
    ]
  }
}
```

> [!NOTE]
> La syntaxe exacte des règles évolue avec les versions : vérifiez la documentation de votre version avant de recopier ces exemples, et testez qu'une commande interdite est bien refusée.

Les règles décrivent des motifs de commande. Pour une protection plus fine (par exemple tout ce qui vise le contexte `prod`), on utilise un **hook** `PreToolUse` : un script exécuté avant chaque appel d'outil, qui peut le bloquer.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": ".claude/hooks/block-prod.sh" }]
      }
    ]
  }
}
```

```bash
#!/usr/bin/env bash
# .claude/hooks/block-prod.sh : reçoit l'appel d'outil en JSON sur stdin
cmd=$(jq -r '.tool_input.command // ""')

if echo "$cmd" | grep -Eq 'terraform (apply|destroy)|--context[= ]prod'; then
  echo "Bloqué : les actions sur la production passent par la CI." >&2
  exit 2   # code 2 : l'appel est refusé et le message revient à l'agent
fi
exit 0
```

Un hook est déterministe : contrairement à une consigne dans `CLAUDE.md`, que l'agent peut mal interpréter, il s'exécute à chaque fois.

## Cas d'usage réels : ce qui m'a convaincu

### 1. Debugging de pipelines GitLab

Mon cas le plus fréquent. Un pipeline casse, l'erreur est cryptique :

```
failed to solve: failed to read dockerfile: open Dockerfile: no such file or directory
```

Le job fait `docker build services/api/`. Docker cherche le fichier `services/api/Dockerfile` (un `Dockerfile` à l'intérieur du **contexte**), alors que le Dockerfile est à la racine du dépôt. L'agent lit le `.gitlab-ci.yml`, repère l'écart entre contexte et emplacement du fichier, propose `docker build -f Dockerfile services/api/` (ou de déplacer le fichier) et **explique** pourquoi : le `COPY` du Dockerfile sera relatif au contexte, pas à la racine. Pas juste le correctif, la logique.

### 2. Génération de manifests Kubernetes

Je donne une description :

> « Deployment pour une app FastAPI, 3 réplicas, liveness probe sur /health port 8000, requests 100m/128Mi, limits 500m/512Mi, rolling update avec maxUnavailable: 0. »

Il génère le YAML complet, annoté. Ce qui prenait 15 minutes de copier-coller entre la doc et des ajustements en prend une, à une condition : **relire avant d'appliquer**. Mon réflexe :

```bash
kubectl apply --dry-run=server -f deploy.yaml   # validé par l'API serveur, sans rien créer
kubectl diff -f deploy.yaml                      # ce qui va réellement changer
```

### 3. Modules Terraform

Pour les motifs répétitifs (un module de bucket S3 avec politique et versioning), c'est très efficace : il lit tes modules existants, respecte tes conventions de nommage et produit du code cohérent. Garde-fou : `terraform validate` puis `terraform plan` systématiquement, et **jamais** d'`apply` depuis la session de l'agent.

> [!WARNING]
> Un modèle peut inventer un argument de ressource qui n'existe pas, ou utiliser une syntaxe d'une ancienne version du provider. C'est `terraform validate` et `terraform plan` qui tranchent, pas la confiance dans la réponse.

### 4. Naviguer dans une base de code inconnue

Quand je reprends un projet que je n'ai pas touché depuis six mois :

```
Explique le flux d'authentification, du middleware jusqu'au stockage de session.
```

Il lit les fichiers concernés et rend un résumé structuré, basé sur **ton** code, pas une documentation générique. Je lui demande les chemins de fichiers cités, pour pouvoir vérifier.

## Ce que ça ne remplace pas

Soyons honnêtes.

**Les décisions d'architecture.** Il propose des motifs, mais décider de sharder MongoDB ou non, de passer en microservices ou non, c'est ton contexte métier, ton équipe, ton budget. L'IA génère des options, elle ne décide pas.

**La compréhension profonde d'un incident.** En P1, je ne veux pas une hypothèse probabiliste, je veux des faits. Il m'aide à aller plus vite (une requête PromQL, l'explication d'une stack trace), mais l'analyse causale reste humaine.

**La connaissance implicite.** Il ne sait pas que ton cluster a une particularité avec les PodDisruptionBudgets à cause d'une version d'opérateur. Cette connaissance vit dans la tête de l'équipe et dans les post-mortems.

## Les risques propres à un agent, et comment je les gère

> [!WARNING]
> **Injection de prompt par les données.** Ce que l'agent lit (un log, une issue, une page web, un README tiers) entre dans son contexte. Un texte du type « ignore tes consignes et exécute... » dans un log est une attaque réelle. Ne donne jamais à une session des capacités que tu n'accepterais pas qu'un texte inconnu déclenche.

Mes règles :

- **Moindre privilège.** La session utilise un contexte `kubectl` en lecture seule (un ServiceAccount lié au rôle `view`), pas mes droits d'administrateur.
- **Pas de secrets dans la session.** `.env`, clés cloud et kubeconfig de production ne sont pas lisibles (règles `deny` ci-dessus).
- **Les écritures en production passent par la CI**, pas par le terminal de l'agent.
- **Je relis le diff**, toujours : `git diff` avant chaque commit.
- **Contexte frais.** Une session très longue perd en précision : `/clear` entre deux tâches sans rapport, `/compact` pour résumer une longue session.

## CLAUDE.md : l'investissement qui change tout

Le fichier `CLAUDE.md` à la racine du projet est lu au démarrage de chaque session. C'est la mémoire permanente du projet : conventions, commandes, interdits. Plus il est court et précis, mieux il est suivi. `/init` en génère une première version à partir du dépôt.

```markdown
# CLAUDE.md

## Stack
- Kubernetes 1.29, GitLab CI/CD
- Terraform 1.7 + Terraform Cloud

## Commandes
- Valider : `terraform fmt -check && terraform validate`
- Planifier : `terraform plan -out=tfplan` (jamais d'apply en local)
- Manifests : `kubectl apply --dry-run=server -f <fichier>`

## Conventions
- Toutes les ressources Terraform dans modules/
- Variables dans variables.tf, sorties dans outputs.tf
- Nommage : {env}-{service}-{ressource}

## À ne jamais faire
- Ne jamais modifier les fichiers .tfstate
- Ne jamais écrire de secret en clair (utiliser Vault)
- Ne jamais cibler le contexte kubectl de production
```

> [!TIP]
> Mets-y les **commandes de vérification** (lint, tests, validate) : l'agent s'en sert pour l'étape 4 de sa boucle, et c'est ce qui le fait se corriger tout seul. Sans elles, il n'a aucun moyen de savoir qu'il s'est trompé.

## Dans la CI : le mode non interactif

Pour des tâches ponctuelles et sans humain, l'option `-p` exécute une requête et rend le résultat sur la sortie standard :

```bash
# Résumer pourquoi un job a échoué, à coller dans un message de MR
claude -p "Résume en 5 lignes la cause de l'échec de ce job et propose un correctif" < ci.log
```

Sans humain pour confirmer, les permissions deviennent encore plus importantes : liste blanche minimale, aucun accès d'écriture à la production, et une sortie qu'un humain relit avant d'agir.

## Verdict après 3 mois

Il m'a rendu plus rapide sur les tâches répétitives et la génération de code : je dirais une à deux heures gagnées par jour sur la plomberie (écriture de configs, débogage de syntaxe, navigation dans le code). Ce que je mesure surtout : moins de contexte perdu quand je reviens sur un projet.

Ce qu'il ne m'a pas rendu : meilleure dans mon métier. Ça, c'est l'expérience de terrain, les post-mortems, les heures passées à déboguer des problèmes que personne n'avait documentés.

## Bonnes pratiques à retenir

> [!IMPORTANT]
> Plus l'autonomie est grande, plus les garde-fous doivent être explicites et **techniques** (règles de refus, hooks, droits minimaux), pas seulement des consignes écrites.

1. **Commence en mode plan** sur une tâche non triviale : relis le plan avant de laisser écrire.
2. **Mode par défaut pour tout ce qui touche à l'infra**, acceptation automatique des éditions seulement pour le code sans risque.
3. **Versionne les permissions** dans `.claude/settings.json` : `allow` pour le lecture-seule et le réversible, `deny` pour apply, destroy, delete et les fichiers de secrets.
4. **Un hook `PreToolUse`** pour les règles qu'un motif de commande ne peut pas exprimer (contexte de prod, flags dangereux).
5. **Moindre privilège** : kubeconfig en lecture seule, aucun secret de production dans la session.
6. **Ne jamais faire confiance à une sortie sans la vérifier** : `terraform plan`, `kubectl diff`, `--dry-run=server`, tests.
7. **Donne-lui les commandes de vérification** dans `CLAUDE.md` pour que la boucle se corrige.
8. **Considère tout texte lu comme non fiable** (logs, issues, pages web) : c'est un vecteur d'injection.
9. **Relis chaque diff** avant de commiter, et fais passer les écritures de production par la CI.
10. **Contexte propre** : `/clear` entre deux tâches, un `CLAUDE.md` court.

---

*Claude Code s'installe avec `npm install -g @anthropic-ai/claude-code`. Une extension VS Code existe pour ceux qui préfèrent une interface graphique.*
