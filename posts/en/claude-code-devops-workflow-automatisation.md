---
title: "Claude Code in a DevOps workflow: what it really changes"
excerpt: "I've been using Claude Code in my daily SRE work for 3 months. What surprised me, what it replaces, what it will never replace, and above all how to let it work without handing it the keys to production: permissions, hooks, CLAUDE.md."
translatedAt: "2026-12-06T09:00:00.000Z"
---

I'm skeptical by default with “AI for devs” tools. Too many promises, too many demos on hello worlds. So when I started using Claude Code, I went in with no expectations, just to see.

Three months later, it's in my daily workflow. Here's why, and above all the framework I use it in, because the real question in DevOps isn't “does it work” but “how far do I let it act”.

## What Claude Code really is

Claude Code isn't a copilot that completes your lines. It's an **agent** that runs in your terminal: it reads your code, runs commands, edits files and chains steps until a task is done.

- **Copilot**: you type `docker`, it completes `docker run -d --name...`.
- **Agent**: you say “generate the Dockerfile for this Node.js app, multi-stage, non-root user”, it reads your `package.json`, writes the file, runs a `docker build` to check it and explains its choices.

```bash
# Installation
npm install -g @anthropic-ai/claude-code

# Start in your project
claude
```

## The agent loop, and why it structures everything

Under the hood, an agent always repeats the same loop:

1. **Context**: it gathers what it knows (your message, `CLAUDE.md`, files read, earlier command outputs).
2. **Tool**: it picks an action (read a file, edit, run a command).
3. **Result**: the action produces an output (content, error, exit code) that goes into the context.
4. **Check**: it compares the result to the goal and decides whether to continue or stop.

This breakdown explains both the power and the risks. The power: the loop corrects itself (the test fails, it rereads the error, it fixes). The risks: step 2 is the one that **acts on the real world**, and step 3 feeds text you didn't write (logs, web pages, issues) back into the context, text that may contain malicious instructions.

In the model below, advance the task step by step. Raise the autonomy: the agent asks for fewer confirmations, but the last action (a `terraform apply` in production) goes through with no validation at all. Then tick the guardrail: the action is blocked **before** it runs, whatever the mode.

[[viz:agent-loop]]

## Permission modes: when to validate, when to let go

Claude Code offers several permission modes (switch between them with `Shift+Tab`):

| Mode | Behavior | My use |
|---|---|---|
| **Plan** | read-only: it explores, proposes a plan, writes nothing | multi-file tasks, unfamiliar code, review before acting |
| **Default** | asks for confirmation on edits and commands | anything touching infra |
| **Auto-accept edits** | edits files without asking, still confirms commands | refactoring, tests, scaffolding |
| **Bypass permissions** | no confirmation at all | only in a disposable sandbox, never with production access |

> [!IMPORTANT]
> The mode doesn't replace the permissions policy: it's the **default setting** of vigilance. The project's `allow` and `deny` rules apply on top, and a `deny` always wins.

### Write the rules once, for the whole team

Permissions are versioned in `.claude/settings.json`. Allow what's read-only or reversible, forbid what isn't:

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
> The exact rule syntax evolves with versions: check the documentation for your version before copying these examples, and test that a forbidden command is really refused.

Rules describe command patterns. For finer protection (for example anything targeting the `prod` context), use a `PreToolUse` **hook**: a script run before every tool call, which can block it.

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
# .claude/hooks/block-prod.sh: receives the tool call as JSON on stdin
cmd=$(jq -r '.tool_input.command // ""')

if echo "$cmd" | grep -Eq 'terraform (apply|destroy)|--context[= ]prod'; then
  echo "Blocked: production actions go through CI." >&2
  exit 2   # exit code 2: the call is refused and the message goes back to the agent
fi
exit 0
```

A hook is deterministic: unlike an instruction in `CLAUDE.md`, which the agent may misread, it runs every time.

## Real use cases: what convinced me

### 1. Debugging GitLab pipelines

My most frequent case. A pipeline breaks, the error is cryptic:

```
failed to solve: failed to read dockerfile: open Dockerfile: no such file or directory
```

The job runs `docker build services/api/`. Docker looks for the file `services/api/Dockerfile` (a `Dockerfile` inside the **context**), while the Dockerfile is at the repository root. The agent reads the `.gitlab-ci.yml`, spots the gap between context and file location, suggests `docker build -f Dockerfile services/api/` (or moving the file) and **explains** why: the Dockerfile's `COPY` will be relative to the context, not the root. Not just the fix, the logic.

### 2. Generating Kubernetes manifests

I give a description:

> “Deployment for a FastAPI app, 3 replicas, liveness probe on /health port 8000, requests 100m/128Mi, limits 500m/512Mi, rolling update with maxUnavailable: 0.”

It generates the full, annotated YAML. What took 15 minutes of copy-pasting between docs and tweaks takes one, on one condition: **review before applying**. My reflex:

```bash
kubectl apply --dry-run=server -f deploy.yaml   # validated by the API server, nothing created
kubectl diff -f deploy.yaml                      # what will actually change
```

### 3. Terraform modules

For repetitive patterns (an S3 bucket module with policy and versioning), it's very effective: it reads your existing modules, respects your naming conventions and produces consistent code. Guardrail: `terraform validate` then `terraform plan` every time, and **never** an `apply` from the agent's session.

> [!WARNING]
> A model can invent a resource argument that doesn't exist, or use syntax from an old provider version. It's `terraform validate` and `terraform plan` that decide, not trust in the answer.

### 4. Navigating an unfamiliar codebase

When I pick up a project I haven't touched in six months:

```
Explain the authentication flow, from the middleware to session storage.
```

It reads the relevant files and returns a structured summary, based on **your** code, not generic documentation. I ask it for the file paths it cites, so I can check.

## What it doesn't replace

Let's be honest.

**Architecture decisions.** It proposes patterns, but deciding whether to shard MongoDB, whether to move to microservices, that's your business context, your team, your budget. AI generates options, it doesn't decide.

**Deep understanding of an incident.** In a P1, I don't want a probabilistic guess, I want facts. It helps me go faster (a PromQL query, explaining a stack trace), but causal analysis stays human.

**Implicit knowledge.** It doesn't know your cluster has a quirk with PodDisruptionBudgets because of an operator version. That knowledge lives in the team's heads and in post-mortems.

## Risks specific to an agent, and how I handle them

> [!WARNING]
> **Prompt injection through data.** What the agent reads (a log, an issue, a web page, a third-party README) goes into its context. Text like “ignore your instructions and run...” inside a log is a real attack. Never give a session capabilities you wouldn't accept being triggered by unknown text.

My rules:

- **Least privilege.** The session uses a read-only `kubectl` context (a ServiceAccount bound to the `view` role), not my admin rights.
- **No secrets in the session.** `.env`, cloud keys and production kubeconfig aren't readable (the `deny` rules above).
- **Production writes go through CI**, not through the agent's terminal.
- **I read the diff**, always: `git diff` before every commit.
- **Fresh context.** A very long session loses precision: `/clear` between unrelated tasks, `/compact` to summarize a long session.

## CLAUDE.md: the investment that changes everything

The `CLAUDE.md` file at the project root is read at the start of every session. It's the project's permanent memory: conventions, commands, no-gos. The shorter and more precise it is, the better it's followed. `/init` generates a first version from the repository.

```markdown
# CLAUDE.md

## Stack
- Kubernetes 1.29, GitLab CI/CD
- Terraform 1.7 + Terraform Cloud

## Commands
- Validate: `terraform fmt -check && terraform validate`
- Plan: `terraform plan -out=tfplan` (never apply locally)
- Manifests: `kubectl apply --dry-run=server -f <file>`

## Conventions
- All Terraform resources in modules/
- Variables in variables.tf, outputs in outputs.tf
- Naming: {env}-{service}-{resource}

## Never do
- Never edit .tfstate files
- Never write a secret in plain text (use Vault)
- Never target the production kubectl context
```

> [!TIP]
> Put the **verification commands** in it (lint, tests, validate): the agent uses them for step 4 of its loop, and that's what makes it self-correct. Without them, it has no way of knowing it got something wrong.

## In CI: non-interactive mode

For one-off tasks with no human, the `-p` option runs a prompt and prints the result to standard output:

```bash
# Summarize why a job failed, to paste into a merge request message
claude -p "Summarize in 5 lines the cause of this job's failure and suggest a fix" < ci.log
```

With no human to confirm, permissions matter even more: a minimal allowlist, no write access to production, and an output a human reads before acting.

## Verdict after 3 months

It made me faster on repetitive tasks and code generation: I'd say one to two hours saved per day on plumbing (writing configs, debugging syntax, navigating code). What I mostly notice: less context lost when I return to a project.

What it didn't do: make me better at my job. That's field experience, post-mortems, the hours spent debugging problems nobody had documented.

## Best practices to remember

> [!IMPORTANT]
> The more autonomy, the more explicit and **technical** the guardrails must be (deny rules, hooks, minimal rights), not just written instructions.

1. **Start in plan mode** on any non-trivial task: read the plan before letting it write.
2. **Default mode for anything touching infra**, auto-accepted edits only for risk-free code.
3. **Version the permissions** in `.claude/settings.json`: `allow` for read-only and reversible, `deny` for apply, destroy, delete and secret files.
4. **A `PreToolUse` hook** for rules a command pattern can't express (production context, dangerous flags).
5. **Least privilege**: read-only kubeconfig, no production secret in the session.
6. **Never trust an output without checking it**: `terraform plan`, `kubectl diff`, `--dry-run=server`, tests.
7. **Give it the verification commands** in `CLAUDE.md` so the loop corrects itself.
8. **Treat any text it reads as untrusted** (logs, issues, web pages): it's an injection vector.
9. **Read every diff** before committing, and route production writes through CI.
10. **Clean context**: `/clear` between tasks, a short `CLAUDE.md`.

---

*Claude Code installs with `npm install -g @anthropic-ai/claude-code`. A VS Code extension exists for those who prefer a graphical interface.*
