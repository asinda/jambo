---
title: "Architecture d'un SaaS IA en 2026 : Next.js + Supabase + Clerk + OpenAI, les vraies décisions"
date: "2026-05-07"
excerpt: "J'ai conçu deux SaaS IA cette année : LegalPulse (conformité légale automatisée) et JobTaillor (adaptation de CV par IA). L'architecture que j'aurais voulu trouver avant de commencer : les vraies décisions, les pièges (RLS avec Clerk, quotas, 429, webhooks) et comment garder la facture IA sous contrôle."
tags: ["SaaS", "architecture", "nextjs", "supabase", "devops", "AI"]
level: "avance"
---

On voit beaucoup de « stack pour SaaS » qui ressemblent à des listes de logos. Ce que je partage ici, c'est l'architecture que j'ai réellement utilisée sur deux projets, avec les décisions non évidentes, les limites réelles, et ce que je ferais différemment.

## Le contexte : deux projets, une stack commune

**LegalPulse AI** : génération automatique de CGU, mentions légales et politique de confidentialité, mises à jour selon la législation. Cible : freelances et solopreneurs.

**JobTaillor** : adaptation de CV à une offre d'emploi précise. L'utilisateur colle l'URL d'une offre et son profil, l'IA génère un CV optimisé.

Les deux partagent la même stack. Ce n'est pas un accident : quand on est seul, chaque technologie en plus est un coût de maintenance qu'on paie à chaque incident.

## La stack et pourquoi ces choix

```
Frontend + Backend : Next.js (App Router, Server Actions)
Base de données    : Supabase (PostgreSQL managé)
Authentification   : Clerk
IA                 : OpenAI (gpt-4o-mini pour le gros du volume)
Paiement           : Stripe
Emails             : Resend
Déploiement        : Vercel
```

### Next.js + Server Actions : un seul dépôt, pas d'API REST séparée

La décision la plus structurante. Avec les Server Actions, le code serveur vit à côté des composants React. Pour une personne seule ou une petite équipe, c'est un énorme gain de complexité : un seul déploiement, des types partagés, pas de contrat d'API à versionner.

Mais attention à un point que beaucoup oublient : **une Server Action est un endpoint HTTP public**. N'importe qui peut la POSTer avec des arguments arbitraires, sans passer par ton interface. Elle doit donc faire elle-même l'authentification, l'autorisation et la validation.

```typescript
// app/cv/generate/actions.ts
'use server';

import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';

const GenerateCVSchema = z.object({
  jobUrl: z.string().url().max(2000),
  experience: z.array(z.object({
    company: z.string().max(200),
    role: z.string().max(200),
    duration: z.string().max(100),
  })).max(20),
});

export async function generateCV(rawInput: unknown) {
  const { userId } = await auth();
  if (!userId) throw new Error('Non authentifié');

  const input = GenerateCVSchema.parse(rawInput);      // 1. valider
  await consumeQuota(userId);                           // 2. limiter (atomique, voir plus bas)
  const job = await parseJobUrl(input.jobUrl);          // 3. préparer
  const cv = await callLLM(buildCVPrompt(input, job));  // 4. appeler le LLM (cher)
  await saveCV(userId, cv, input.jobUrl);               // 5. persister
  return cv;
}
```

L'ordre compte : on valide et on décompte le quota **avant** l'appel LLM, qui est de loin l'étape la plus chère et la plus lente.

### Supabase : RLS dès le départ, et attention à l'identité avec Clerk

Ce qui compte dans Supabase, ce n'est pas PostgreSQL (n'importe qui peut vous en fournir un). C'est le **Row Level Security** : chaque utilisateur ne voit que ses lignes, et la règle est appliquée par la base, pas par le code applicatif.

L'erreur classique : activer RLS après le lancement. Toutes les requêtes qui marchaient se mettent à renvoyer des tableaux vides, en production. On l'active **avant** le premier déploiement.

Le piège propre à cette stack : les exemples Supabase utilisent `auth.uid()`, qui suppose Supabase Auth et des identifiants de type `uuid`. Avec Clerk, l'identifiant (`user_2abc...`) est une chaîne. Il faut configurer Clerk comme fournisseur d'authentification tiers côté Supabase, puis écrire les politiques sur le claim `sub` du JWT :

```sql
create table cvs (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null,                         -- identifiant Clerk, pas un uuid
  content    jsonb not null,
  job_url    text,
  created_at timestamptz not null default now()
);
create index on cvs (user_id);                       -- RLS filtre dessus : indexez-le

alter table cvs enable row level security;

create policy "own cvs" on cvs
  for all to authenticated
  using      ((select auth.jwt() ->> 'sub') = user_id)
  with check ((select auth.jwt() ->> 'sub') = user_id);
```

Deux détails qui comptent : le `(select ...)` autour de `auth.jwt()` permet à Postgres de n'évaluer l'appel qu'une fois par requête au lieu d'une fois par ligne, et l'index sur `user_id` évite qu'une politique transforme chaque requête en parcours complet.

> [!WARNING]
> La clé `service_role` **contourne** RLS. Ne l'utilisez que côté serveur, jamais dans le navigateur, et dès que vous l'utilisez dans une Server Action, c'est à **votre code** de filtrer par `userId`. Une requête `select * from cvs` faite avec cette clé renvoie les CV de tout le monde.

### Clerk : ne pas écrire son propre système d'auth en 2026

Je l'ai fait une fois. Une seule fois. JWT, refresh tokens, sessions, fournisseurs OAuth, MFA, RBAC : des mois de travail pour ce qu'un fournisseur d'identité fait en une demi-journée d'intégration. Le plan gratuit permet de valider un produit et même de le monétiser avant de payer ; les quotas et les tarifs changent, vérifiez-les au moment de votre choix.

```typescript
// proxy.ts (nommé middleware.ts avant Next.js 16)
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';

const isProtectedRoute = createRouteMatcher(['/dashboard(.*)', '/api/cv(.*)']);

export default clerkMiddleware(async (auth, req) => {
  if (isProtectedRoute(req)) await auth.protect();
});
```

> [!NOTE]
> Ce garde-fou de routes ne remplace pas la vérification dans la Server Action ni RLS. C'est une première couche, pas la seule : les Server Actions peuvent être appelées indépendamment de la page qui les héberge.

### OpenAI : le bon modèle pour le bon travail

Pour des tâches structurées (adapter un CV à une offre, produire un document légal à partir de modèles), un petit modèle comme `gpt-4o-mini` donne l'essentiel de la qualité d'un gros modèle pour une fraction du prix. Sur JobTaillor, j'ai mesuré de l'ordre de 0,02 $ par CV généré (prompt long, plusieurs appels) ; sur LegalPulse de l'ordre de 0,01 $ par document. À 500 utilisateurs actifs, le coût IA reste à l'échelle de quelques dizaines de dollars par mois.

La limite : le raisonnement complexe ou créatif, où un modèle plus gros ou un modèle de raisonnement change vraiment le résultat. Mais pour du traitement documentaire structuré, le petit modèle suffit.

> [!TIP]
> Ne vous fiez pas à mes chiffres, mesurez les vôtres : journalisez pour chaque appel le nombre de tokens en entrée et en sortie, le modèle et l'utilisateur. Coût = tokens_in × prix_in + tokens_out × prix_out, avec les tarifs du moment. Sans cette ligne de log, vous découvrirez votre coût réel sur la facture.

## Architecture des couches

```
Navigateur ─► Edge / CDN ─► Auth (Clerk) ─► API (Server Actions) ─► Supabase (données)
                                                    │
                                                    ├──► LLM (OpenAI)
                                                    └──► Stripe (paiement, via webhook)
```

Les services sont découplés mais tous orchestrés par le même processus Next.js. Pas de microservices, pas de bus de messages : trop de complexité pour un produit en démarrage. Une file asynchrone ne se justifie que le jour où l'appel LLM dépasse la durée maximale de vos fonctions.

La maquette ci-dessous fait voyager une requête de bout en bout. Simulez la panne d'une couche : tout ce qui est en aval est inaccessible. Puis activez le cache et la limite d'usage pour voir leur effet sur la latence, la facture et le coût d'un abus.

[[viz:saas-architecture]]

Le point à retenir : **l'essentiel de la latence est dans la couche LLM** (plusieurs secondes contre quelques dizaines de millisecondes ailleurs), et c'est aussi là que va l'argent. Toute optimisation qui évite un appel LLM vaut plus que n'importe quel réglage sur les autres couches.

## Les limites réelles (ce qu'on ne te dit pas)

### Fonctions serverless : durée et démarrage à froid

Un appel LLM peut durer de 10 à 60 secondes pour une génération longue. Sur une plateforme serverless, la durée maximale d'une fonction dépend du plan et de la configuration ; c'est une limite à connaître avant de concevoir le flux.

```typescript
// app/api/generate/route.ts
export const maxDuration = 60; // secondes ; plafonné par votre plan
```

Deux stratégies : **streamer** la réponse (l'utilisateur voit le texte arriver, la durée perçue chute), ou découpler la génération (la requête crée un job et retourne tout de suite, le client interroge l'état). Côté démarrage à froid, les premiers appels après une période d'inactivité sont plus lents, de l'ordre de la seconde ou plus selon la configuration ; pour un produit payant, soit on garde des instances chaudes, soit on déploie un conteneur toujours actif (c'est ce que j'ai fait pour ce blog).

### Rate limits du fournisseur : 429, retry et jitter

L'API a des limites de requêtes et de tokens par minute selon votre palier d'usage ; en early stage on les atteint vite sur une génération en lot. Un retry naïf à intervalle fixe aggrave le problème : tous les clients repartent en même temps. Il faut un **backoff exponentiel avec jitter**, uniquement sur les erreurs réessayables, en respectant `Retry-After` s'il est présent.

```typescript
async function callWithRetry<T>(fn: () => Promise<T>, maxRetries = 4): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      const retryable = err?.status === 429 || (err?.status >= 500 && err?.status < 600);
      if (!retryable || attempt >= maxRetries) throw err;
      const retryAfter = Number(err?.headers?.['retry-after']) * 1000;
      const backoff = Math.min(30_000, 2 ** attempt * 1000);
      const wait = retryAfter || backoff * (0.5 + Math.random() / 2); // jitter
      await new Promise(r => setTimeout(r, wait));
    }
  }
}
```

> [!IMPORTANT]
> Ne réessayez jamais une erreur 4xx autre que 429 (requête invalide, authentification) : vous brûlez du quota pour rien. Et fixez toujours un nombre maximal de tentatives et un timeout par appel.

### Quotas d'usage : atomiques, sinon contournables

Mon pire souvenir : quelqu'un a généré 200 CV en une nuit avant que j'aie posé la moindre limite. Avec 0,02 $ par CV, c'était 4 $ ; avec un prompt dix fois plus long ou un modèle plus cher, la même histoire coûte cent fois plus. Le comptage doit exister dès le premier commit, et il doit être **atomique** : un « lire, comparer, écrire » séparé se contourne en lançant dix requêtes en parallèle.

```sql
-- Incrémente seulement si le quota n'est pas atteint ; une seule instruction, donc pas de course
update usage
   set count = count + 1
 where user_id = $1 and month = $2 and count < $3
returning count;
-- aucune ligne retournée = quota dépassé
```

En complément, une limite de **débit** (par minute) protège contre les rafales, indépendamment du quota mensuel :

```typescript
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const ratelimit = new Ratelimit({
  redis: Redis.fromEnv(),
  limiter: Ratelimit.slidingWindow(10, '1 m'),
});

const { success } = await ratelimit.limit(userId);
if (!success) throw new Error('Trop de requêtes, réessayez dans une minute');
```

### Cache : éviter l'appel, pas seulement l'accélérer

Beaucoup de générations sont répétables : même offre, même profil, même document. Un cache indexé sur un hachage de l'entrée normalisée évite l'appel LLM entier. Selon le produit, le taux de succès peut être significatif ; mesurez-le avant de généraliser, et prévoyez une invalidation (changement de modèle, de prompt, ou de législation pour LegalPulse). Les fournisseurs proposent aussi une mise en cache du début de prompt, utile quand un long préfixe identique précède chaque requête.

### Stockage et webhooks

Les PDF générés vont dans le stockage objet de Supabase : c'est confortable jusqu'à quelques Go, ensuite un stockage objet dédié (S3, R2) devient plus économique.

Les webhooks Stripe méritent trois précautions : vérifier la signature sur le **corps brut**, être **idempotent** (Stripe peut livrer le même événement plusieurs fois), répondre vite.

```typescript
// app/api/webhooks/stripe/route.ts
import { headers } from 'next/headers';

export async function POST(req: Request) {
  const body = await req.text();                                  // corps brut, pas req.json()
  const sig = (await headers()).get('stripe-signature')!;
  const event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);

  const inserted = await markEventProcessed(event.id);            // insert ... on conflict do nothing
  if (!inserted) return new Response('déjà traité', { status: 200 });

  // ... traiter event.type
  return new Response('ok');
}
```

En local : `stripe listen --forward-to localhost:3000/api/webhooks/stripe`. Mais le comportement en production (certificats, délais, ordre des événements) diffère : testez en préproduction avec les cartes de test.

## Sécurité : cinq couches non négociables

```
1. Clerk              → authentification, sessions JWT (ne pas écrire soi-même)
2. proxy / middleware → première barrière sur les routes
3. RLS Supabase       → isolation des données par utilisateur, dans la base
4. Zod                → validation de toutes les entrées (ne jamais se fier au client)
5. Variables d'env    → aucun secret dans le code ni dans le bundle client
```

La validation (point 4) est celle qu'on saute en early stage et qu'on regrette. Un utilisateur malveillant peut envoyer n'importe quoi à ta Server Action. Sans schéma, c'est de l'injection, ou une consommation d'API démesurée : une entrée de 2 Mo dans le prompt, c'est de l'argent. Bornez les tailles (`max()`) autant que les types.

> [!WARNING]
> Pour une application qui injecte dans le prompt du contenu venu de tiers (page d'offre d'emploi, document importé), ce contenu peut contenir des instructions (**injection de prompt**). Traitez la sortie du modèle comme une donnée non fiable : jamais d'exécution, jamais d'URL ou de HTML rendus sans assainissement, et jamais de secrets dans le contexte envoyé au modèle.

## Ce que je ferais différemment

**Poser les limites d'usage dès le départ.** Le système de comptage aurait dû être là au premier commit, pas après le premier abus.

**Monitorer l'applicatif, pas seulement l'infrastructure.** Vercel donne la latence et les erreurs HTTP. Il ne donne pas le taux de succès des générations, la durée par génération, les prompts qui échouent, ni le coût par utilisateur. Sentry plus quelques métriques personnalisées : une journée de travail, pas une semaine.

**Prévoir la dégradation gracieuse.** Si le fournisseur LLM tombe, le produit ne doit pas tomber avec lui : message clair, file de reprise, cache. Voir la maquette, bouton de panne sur la couche LLM.

## Bonnes pratiques à retenir

> [!IMPORTANT]
> Chaque appel LLM coûte de l'argent et du temps. Concevez toute l'architecture autour de ce fait : validez avant, limitez avant, mettez en cache, mesurez après.

1. **RLS activé avant le premier déploiement**, politiques sur le bon identifiant (`sub` du JWT avec Clerk), colonne indexée.
2. **Chaque Server Action authentifie, autorise et valide** : c'est un endpoint public.
3. **Quota atomique par utilisateur** (une seule instruction SQL) plus limite de débit par minute.
4. **Retry avec backoff exponentiel et jitter**, uniquement sur 429 et 5xx, avec un maximum de tentatives.
5. **Journalisez tokens, modèle et coût** par appel. Alertez sur le coût par jour, pas seulement à la facture.
6. **Cachez les générations répétables** et mesurez le taux de succès du cache.
7. **Streamez ou découplez** les longues générations pour rester sous la durée maximale des fonctions.
8. **Webhooks : signature sur corps brut, idempotence, réponse rapide.**
9. **Aucun secret côté client**, la clé `service_role` jamais exposée.
10. **Observez le produit** : taux de succès des générations, durée, erreurs par type.

> [!TIP]
> Avant de lancer, faites un « test d'abus » : un script qui envoie 200 requêtes parallèles avec un compte gratuit. Si votre facture ou votre base y survit, vous êtes prêt.

---

*Si tu construis un SaaS IA et que tu as des questions sur l'architecture ou les choix de stack, les commentaires sont ouverts. Les vraies questions méritent de vraies réponses, pas des démos de happy path.*
