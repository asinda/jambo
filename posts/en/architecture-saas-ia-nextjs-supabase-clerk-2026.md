---
title: "Architecting an AI SaaS in 2026: Next.js + Supabase + Clerk + OpenAI, the real decisions"
excerpt: "I designed two AI SaaS products this year: LegalPulse (automated legal compliance) and JobTaillor (AI-powered CV tailoring). The architecture I wish I'd found before starting: the real decisions, the traps (RLS with Clerk, quotas, 429s, webhooks) and how to keep the AI bill under control."
translatedAt: "2026-12-06T09:00:00.000Z"
---

You see a lot of “SaaS stacks” that look like lists of logos. What I'm sharing here is the architecture I actually used on two projects, with the non-obvious decisions, the real limits, and what I'd do differently.

## The context: two projects, one shared stack

**LegalPulse AI**: automatic generation of terms of service, legal notices and privacy policies, updated as legislation changes. Target: freelancers and solopreneurs.

**JobTaillor**: tailoring a CV to a specific job posting. The user pastes a job URL and their profile, and the AI generates an optimized CV.

Both share the same stack. That's no accident: when you're alone, every extra technology is a maintenance cost you pay at every incident.

## The stack and why these choices

```
Frontend + Backend : Next.js (App Router, Server Actions)
Database           : Supabase (managed PostgreSQL)
Authentication     : Clerk
AI                 : OpenAI (gpt-4o-mini for most of the volume)
Payments           : Stripe
Email              : Resend
Deployment         : Vercel
```

### Next.js + Server Actions: one repo, no separate REST API

The most structuring decision. With Server Actions, server code lives next to the React components. For one person or a small team, it's a huge complexity saving: one deployment, shared types, no API contract to version.

But watch out for something many people forget: **a Server Action is a public HTTP endpoint**. Anyone can POST to it with arbitrary arguments, without going through your UI. So it must do authentication, authorization and validation itself.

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
  if (!userId) throw new Error('Not authenticated');

  const input = GenerateCVSchema.parse(rawInput);       // 1. validate
  await consumeQuota(userId);                            // 2. limit (atomic, see below)
  const job = await parseJobUrl(input.jobUrl);           // 3. prepare
  const cv = await callLLM(buildCVPrompt(input, job));   // 4. call the LLM (expensive)
  await saveCV(userId, cv, input.jobUrl);                // 5. persist
  return cv;
}
```

Order matters: we validate and decrement the quota **before** the LLM call, by far the most expensive and slowest step.

### Supabase: RLS from day one, and mind the identity with Clerk

What matters in Supabase isn't PostgreSQL (anyone can give you one). It's **Row Level Security**: each user only sees their own rows, and the rule is enforced by the database, not by application code.

The classic mistake: enabling RLS after launch. Every query that used to work starts returning empty arrays, in production. Enable it **before** the first deployment.

The trap specific to this stack: Supabase examples use `auth.uid()`, which assumes Supabase Auth and `uuid` identifiers. With Clerk, the identifier (`user_2abc...`) is a string. You need to configure Clerk as a third-party auth provider on the Supabase side, then write policies on the JWT's `sub` claim:

```sql
create table cvs (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null,                         -- Clerk identifier, not a uuid
  content    jsonb not null,
  job_url    text,
  created_at timestamptz not null default now()
);
create index on cvs (user_id);                       -- RLS filters on it: index it

alter table cvs enable row level security;

create policy "own cvs" on cvs
  for all to authenticated
  using      ((select auth.jwt() ->> 'sub') = user_id)
  with check ((select auth.jwt() ->> 'sub') = user_id);
```

Two details matter: wrapping `auth.jwt()` in `(select ...)` lets Postgres evaluate the call once per query instead of once per row, and the index on `user_id` stops a policy from turning every query into a full scan.

> [!WARNING]
> The `service_role` key **bypasses** RLS. Use it server-side only, never in the browser, and as soon as you use it in a Server Action, it's **your code's** job to filter by `userId`. A `select * from cvs` made with that key returns everyone's CVs.

### Clerk: don't write your own auth system in 2026

I did it once. Only once. JWT, refresh tokens, sessions, OAuth providers, MFA, RBAC: months of work for what an identity provider does in half a day of integration. The free plan lets you validate a product and even monetize it before paying; quotas and prices change, check them when you make your choice.

```typescript
// proxy.ts (named middleware.ts before Next.js 16)
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';

const isProtectedRoute = createRouteMatcher(['/dashboard(.*)', '/api/cv(.*)']);

export default clerkMiddleware(async (auth, req) => {
  if (isProtectedRoute(req)) await auth.protect();
});
```

> [!NOTE]
> This route guard doesn't replace the check inside the Server Action, nor RLS. It's a first layer, not the only one: Server Actions can be called independently of the page hosting them.

### OpenAI: the right model for the right job

For structured tasks (adapting a CV to a posting, producing a legal document from templates), a small model like `gpt-4o-mini` gives most of a large model's quality for a fraction of the price. On JobTaillor I measured on the order of $0.02 per generated CV (long prompt, several calls); on LegalPulse on the order of $0.01 per document. At 500 active users, AI cost stays at the scale of a few tens of dollars per month.

The limit: complex or creative reasoning, where a bigger model or a reasoning model really changes the outcome. But for structured document processing, the small model is enough.

> [!TIP]
> Don't trust my numbers, measure yours: log for each call the input and output token counts, the model and the user. Cost = tokens_in × price_in + tokens_out × price_out, at current rates. Without that log line, you'll discover your real cost on the invoice.

## Layered architecture

```
Browser ─► Edge / CDN ─► Auth (Clerk) ─► API (Server Actions) ─► Supabase (data)
                                                  │
                                                  ├──► LLM (OpenAI)
                                                  └──► Stripe (payments, via webhook)
```

Services are decoupled but all orchestrated by the same Next.js process. No microservices, no message bus: too much complexity for a product that's starting out. An async queue is only justified the day the LLM call exceeds your functions' maximum duration.

The model below sends a request end to end. Simulate a layer outage: everything downstream becomes unreachable. Then enable the cache and the usage limit to see their effect on latency, the bill and the cost of abuse.

[[viz:saas-architecture]]

The takeaway: **most of the latency is in the LLM layer** (several seconds versus a few tens of milliseconds elsewhere), and that's also where the money goes. Any optimization that avoids an LLM call is worth more than any tuning on the other layers.

## The real limits (what nobody tells you)

### Serverless functions: duration and cold starts

An LLM call can last 10 to 60 seconds for a long generation. On a serverless platform, a function's maximum duration depends on the plan and configuration; it's a limit to know before designing the flow.

```typescript
// app/api/generate/route.ts
export const maxDuration = 60; // seconds; capped by your plan
```

Two strategies: **stream** the response (the user sees text arriving, perceived duration drops), or decouple generation (the request creates a job and returns immediately, the client polls for status). On cold starts, the first calls after an idle period are slower, around a second or more depending on configuration; for a paid product, either keep instances warm or deploy an always-on container (that's what I did for this blog).

### Provider rate limits: 429, retry and jitter

The API has request and token limits per minute depending on your usage tier; in early stage you hit them fast on a batch generation. A naive fixed-interval retry makes things worse: every client restarts at the same time. You need **exponential backoff with jitter**, only on retryable errors, honoring `Retry-After` when present.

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
> Never retry a 4xx error other than 429 (invalid request, authentication): you burn quota for nothing. And always set a maximum number of attempts and a timeout per call.

### Usage quotas: atomic, or they can be bypassed

My worst memory: someone generated 200 CVs in one night before I'd set any limit. At $0.02 per CV that was $4; with a prompt ten times longer or a pricier model, the same story costs a hundred times more. Counting must exist from the first commit, and it must be **atomic**: a separate “read, compare, write” can be bypassed by firing ten parallel requests.

```sql
-- Increment only if the quota isn't reached; a single statement, so no race
update usage
   set count = count + 1
 where user_id = $1 and month = $2 and count < $3
returning count;
-- no row returned = quota exceeded
```

On top of that, a **rate** limit (per minute) protects against bursts, independently of the monthly quota:

```typescript
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const ratelimit = new Ratelimit({
  redis: Redis.fromEnv(),
  limiter: Ratelimit.slidingWindow(10, '1 m'),
});

const { success } = await ratelimit.limit(userId);
if (!success) throw new Error('Too many requests, try again in a minute');
```

### Cache: avoid the call, don't just speed it up

Many generations are repeatable: same posting, same profile, same document. A cache keyed on a hash of the normalized input avoids the whole LLM call. Depending on the product, the hit rate can be significant; measure it before rolling it out widely, and plan for invalidation (model change, prompt change, or a legislation change for LegalPulse). Providers also offer caching of the start of a prompt, useful when a long identical prefix precedes each request.

### Storage and webhooks

Generated PDFs go into Supabase's object storage: comfortable up to a few GB, after which dedicated object storage (S3, R2) becomes cheaper.

Stripe webhooks deserve three precautions: verify the signature on the **raw body**, be **idempotent** (Stripe may deliver the same event several times), respond fast.

```typescript
// app/api/webhooks/stripe/route.ts
import { headers } from 'next/headers';

export async function POST(req: Request) {
  const body = await req.text();                                  // raw body, not req.json()
  const sig = (await headers()).get('stripe-signature')!;
  const event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);

  const inserted = await markEventProcessed(event.id);            // insert ... on conflict do nothing
  if (!inserted) return new Response('already processed', { status: 200 });

  // ... handle event.type
  return new Response('ok');
}
```

Locally: `stripe listen --forward-to localhost:3000/api/webhooks/stripe`. But production behavior (certificates, delays, event ordering) differs: test in staging with test cards.

## Security: five non-negotiable layers

```
1. Clerk                → authentication, JWT sessions (don't write your own)
2. proxy / middleware   → first barrier on routes
3. Supabase RLS         → per-user data isolation, inside the database
4. Zod                  → validation of every input (never trust the client)
5. Environment variables → no secret in code or in the client bundle
```

Validation (point 4) is the one you skip in early stage and regret. A malicious user can send anything to your Server Action. Without a schema, that's injection, or outsized API consumption: a 2 MB input in the prompt is money. Bound sizes (`max()`) as much as types.

> [!WARNING]
> For an app that injects third-party content into the prompt (a job posting page, an imported document), that content may contain instructions (**prompt injection**). Treat the model's output as untrusted data: never execute it, never render URLs or HTML without sanitizing, and never put secrets in the context sent to the model.

## What I'd do differently

**Set usage limits from the start.** The counting system should have been there at the first commit, not after the first abuse.

**Monitor the application, not just the infrastructure.** Vercel gives latency and HTTP errors. It doesn't give the generation success rate, duration per generation, failing prompts, or cost per user. Sentry plus a few custom metrics: a day of work, not a week.

**Plan for graceful degradation.** If the LLM provider goes down, the product mustn't go down with it: a clear message, a retry queue, a cache. See the model, outage button on the LLM layer.

## Best practices to remember

> [!IMPORTANT]
> Every LLM call costs money and time. Design the whole architecture around that fact: validate first, limit first, cache, measure afterwards.

1. **RLS enabled before the first deployment**, policies on the right identifier (the JWT `sub` with Clerk), column indexed.
2. **Every Server Action authenticates, authorizes and validates**: it's a public endpoint.
3. **Atomic per-user quota** (a single SQL statement) plus a per-minute rate limit.
4. **Retry with exponential backoff and jitter**, only on 429 and 5xx, with a maximum number of attempts.
5. **Log tokens, model and cost** per call. Alert on daily cost, not only on the invoice.
6. **Cache repeatable generations** and measure the cache hit rate.
7. **Stream or decouple** long generations to stay under the functions' maximum duration.
8. **Webhooks: signature on the raw body, idempotency, fast response.**
9. **No secret on the client side**, the `service_role` key never exposed.
10. **Observe the product**: generation success rate, duration, errors by type.

> [!TIP]
> Before launching, run an “abuse test”: a script that sends 200 parallel requests with a free account. If your bill and your database survive it, you're ready.

---

*If you're building an AI SaaS and have questions about architecture or stack choices, comments are open. Real questions deserve real answers, not happy-path demos.*
