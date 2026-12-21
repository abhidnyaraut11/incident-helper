# Incident Helper

An AI-powered on-call assistant built on Cloudflare. Describe a production incident in chat and the agent triages severity, logs a live timeline, suggests runbook steps, tracks hypotheses, sets escalation reminders, and drafts a postmortem in the background.

**Live demo:** https://incident-helper.abhidnyaraut1112.workers.dev

## How it meets the assignment

| Requirement                 | Implementation                                                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **LLM**                     | Workers AI, `@cf/google/gemma-4-26b-a4b-it`, called through the Vercel AI SDK (`workers-ai-provider`). I tried Llama 3.3 first; see [Model choice](#model-choice).                                                       |
| **Workflow / coordination** | A Cloudflare **Workflow** (`PostmortemWorkflow`) with five durable, retried steps coordinates postmortem generation. The Agent's built-in **scheduler** handles escalation reminders.                                    |
| **User input (chat)**       | React chat UI served from Workers static assets, connected to the agent over WebSocket with streaming responses and tool-approval cards.                                                                                 |
| **Memory / state**          | One Durable Object (`IncidentAgent`, a single shared instance named `default` in this demo) holds synced agent state (the incident list), persisted chat history, and SQLite tables for runbooks and resolved incidents. |

## Architecture

```
Browser (React + Kumo UI)
   |  WebSocket (chat stream + live state sync)
   v
IncidentAgent  (Durable Object, extends AIChatAgent)
   |-- Agent state ......... incidents[], activeIncidentId   -> pushed live to the incident panel
   |-- Chat history ........ persisted automatically (last 100 messages)
   |-- SQLite (this.sql) ... runbooks (seeded), past_incidents (written on resolve)
   |-- Scheduler ........... escalation reminders -> broadcast toast + timeline entry
   |-- Tools (LLM-callable)  start_incident, set_severity, update_status, add_timeline_event,
   |                         add_hypothesis, lookup_runbook, search_past_incidents,
   |                         set_escalation_reminder, cancel_reminder,
   |                         generate_postmortem, resolve_incident (needs user approval)
   |
   |-- Workers AI (Gemma 4) <- streamText with tools
   |
   +--> PostmortemWorkflow (Cloudflare Workflow)
          1. load-context          RPC back to the agent for the incident snapshot
          2. summarize-timeline    LLM
          3. root-cause-analysis   LLM
          4. action-items          LLM
          5. assemble              markdown built from a fixed template, saved to agent state
        Each step reports progress to the agent over RPC, which updates the panel live.
```

### Design notes

- **State is the source of truth, not the chat.** Each turn the system prompt includes a compact JSON snapshot of the active incident, so the model stays grounded even after old messages are pruned and within the model's context limit.
- **Tools mutate state; the UI just renders it.** The incident panel (severity, status, timeline, hypotheses, reminder, postmortem) is a pure view of agent state delivered over the WebSocket.
- **Workflow for durability.** Postmortem generation takes minutes and calls the model several times. As a Workflow, every step is retried with backoff and the job survives a closed tab; the panel reconnects and shows progress.
- **Human in the loop.** `resolve_incident` uses `needsApproval`, so the user must click Approve before an incident is marked resolved.
- **Cross-incident memory.** Resolved incidents are written to SQLite, so a new incident can find similar past ones (`search_past_incidents`).

### Model choice

The assignment recommends Llama 3.3. I started with `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, but through `workers-ai-provider` its streamed output arrived with every token duplicated, which corrupted tool-call JSON and made tools fail. Gemma 4 on Workers AI streams tool calls correctly, so the app uses it. The model ID lives in one constant, [`src/model.ts`](src/model.ts), so switching back is a one-line change.

## Project layout

| Path                                              | Purpose                                                                                   |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/server.ts`                                   | `IncidentAgent`: system prompt, tools, state helpers, scheduler callback, workflow wiring |
| `src/postmortem-workflow.ts`                      | `PostmortemWorkflow`                                                                      |
| `src/incident-types.ts`                           | Incident state and SQL row types                                                          |
| `src/runbooks.ts`                                 | Seed runbooks (5xx, DB connections, latency, disk, TLS, bad deploy, queue backlog, DNS)   |
| `src/model.ts`                                    | Model ID constant                                                                         |
| `src/app.tsx`, `src/components/IncidentPanel.tsx` | Chat UI and live incident panel                                                           |
| `wrangler.jsonc`                                  | Bindings: Workers AI, Durable Object, Workflow, static assets                             |

## Run locally

Requires Node.js and a Cloudflare account (Workers AI is called remotely, even in dev).

```bash
npm install
npx wrangler login
npm run dev          # http://localhost:5173
```

Other commands:

```bash
npm run check        # format check + lint + typecheck
npm run types        # regenerate env.d.ts after changing wrangler.jsonc
npm run deploy       # build and deploy to Cloudflare
```

If you have not used Workers before, register a `workers.dev` subdomain in the Cloudflare dashboard first (Workers & Pages), otherwise remote dev fails with API error 10063.

## Demo script

1. Click the first suggested prompt, or type: _Checkout API returning 502s since 14:05, p99 latency 8s, error rate 35%. A deploy went out at 14:00._ The agent opens an incident, sets severity, and starts the timeline.
2. Ask: _What should I check first? Give me the runbook steps._ It returns steps from the seeded runbooks.
3. Say: _Remind me in 1 minute to escalate if this is not mitigated._ A toast and a timeline entry appear when it fires.
4. Say: _I rolled back the deploy and errors have stopped. It is mitigated._ The status pill changes and the reminder is cancelled.
5. Click **Generate postmortem** in the panel and watch the Workflow steps progress, then read or copy the markdown.
6. Say: _The incident is over, please resolve it._ Approve the tool call when the card appears.
7. Click **New incident** and describe a similar problem; the agent finds the earlier one in past incidents.

## Known limitations

- Gemma occasionally returns transient upstream errors; requests are retried, so a postmortem can take a few minutes.
- The agent instance is keyed to a single shared name (`default`), so there is no per-user isolation or authentication. Add auth before any real use.
- Runbooks are seed data in code, not a managed knowledge base.
- Text chat only; no voice input.
