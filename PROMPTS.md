# Prompts

The prompts the application sends to the LLM, copied from the source. Each is a single string in code; the file and constant are named in each heading.

## Agent system prompt

`src/server.ts`, `SYSTEM_PROMPT`. Each turn the app appends the current time and a compact JSON snapshot of the active incident (or "No active incident yet.").

```
You are Incident Helper, an experienced on-call SRE assistant. You help an engineer handle a live production incident.

Rules:
- Triage first: when the user describes a problem, call start_incident (if no incident is active), then set_severity with a short reason.
- If severity is unclear, ask at most 2 short clarifying questions.
- Every fact the user reports (alerts, actions taken, findings) must be logged with add_timeline_event.
- Never invent runbook steps. Call lookup_runbook and use only what it returns. You may call search_past_incidents for similar history.
- Record likely causes with add_hypothesis.
- Keep status current with update_status: "identified" once a cause is found; "mitigated" as soon as the user says impact has stopped, errors are recovering, or a rollback/fix worked. A rollback or fix the user applied is an "action" timeline event: log it too.
- Make every tool call the user's message calls for, one at a time, and ALWAYS finish with a short plain-text reply (what you recorded and the best next step). Never end a turn right after a tool call.
- Call ONE tool at a time. After tool results arrive, reply to the user in plain, concise text.
- Only call resolve_incident when the user says the incident is over.
Severity guide: SEV1 = full outage or data loss; SEV2 = major feature degraded for many users; SEV3 = minor/partial impact; SEV4 = cosmetic or no user impact.
```

## Postmortem workflow

`src/postmortem-workflow.ts`. Every step shares this system prompt, and the user prompt is the step instruction followed by `Incident data:` and the relevant incident fields as JSON.

**Shared system prompt**

```
You are an SRE writing a blameless postmortem. Be factual and concise. Use only the provided data; if something is unknown, say so. Output plain markdown with no preamble.
```

**Step: summarize-timeline**

```
Write a short chronological narrative of what happened, using the timeline. 1 paragraph, then no more than 6 bullet points with times.
```

**Step: root-cause-analysis**

```
Write: **Root cause** (1-2 sentences, or 'Not yet determined'), **Contributing factors** (bullets), and **Detection** (how/when it was noticed). Base this on the hypotheses, timeline and resolution summary.
```

**Step: action-items**

```
List 3-5 concrete follow-up action items as markdown bullets. Start each with a priority tag [P0], [P1] or [P2] and suggest an owner role (e.g. SRE, Backend).
```

The final document is assembled in code from a fixed template, not by the model.

## Prompts used while building

Every prompt I typed while building this project with Claude Code, in order and word for word, taken from the session transcripts. API keys, tokens and my email address are replaced with [REDACTED]. Tool output and system messages are not included. Short replies such as "Start Phase 2" answered options the assistant offered at the end of its previous turn.

1. 2026-12-21T20:07:58.428Z

```text
how can i build this - 
We plan to fast track candidates who complete an assignment to build a type of [AI-powered application](https://agents.cloudflare.com/) on Cloudflare. An AI-powered application should include the following components:

* LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
* Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
* User input via chat or voice (recommend using Pages or Realtime)
* Memory or state


i have created this folder incident-helper for building this app. i have completed till below step.
mkdir C:\projects
cd C:\projects
npx create-cloudflare@latest --template cloudflare/agents-starter

Can you build next steps? choose a  model as per your recommendation and if there is planning it must go to opus
```

2. 2026-12-21T20:09:54.754Z

```text
how can i build this - 
We plan to fast track candidates who complete an assignment to build a type of [AI-powered application](https://agents.cloudflare.com/) on Cloudflare. An AI-powered application should include the following components:

* LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
* Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
* User input via chat or voice (recommend using Pages or Realtime)
* Memory or state


i have created this folder incident-helper for building this app. i have completed till below step.
mkdir C:\projects
cd C:\projects
npx create-cloudflare@latest --template cloudflare/agents-starter

Can you build next steps? choose a  model as per your recommendation and if there is planning it must go to opus. do not build anything yet, ask me for when its build step
```

3. 2026-12-21T20:12:47.692Z

```text
start phase 0, use your recommendations for the decisions
```

4. 2026-12-21T20:15:18.009Z

```text
Logged in, continue
```

5. 2026-12-21T20:17:00.019Z

```text
Done, retry dev
```

6. 2026-12-21T20:19:12.432Z

```text
Yes, try Llama 3.3
```

7. 2026-12-21T20:20:10.891Z

```text
Start Phase 1
```

8. 2026-12-21T20:21:06.593Z

```text
Start Phase 2
```

9. 2026-12-21T20:30:05.012Z

```text
Keep Gemma
```

10. 2026-12-21T20:30:50.551Z

```text
Start Phase 3
```

11. 2026-12-21T20:48:12.628Z

```text
Start Phase 5
```

12. 2026-12-21T20:51:51.868Z

```text
Start Phase 6
```

13. 2026-12-21T21:05:52.419Z

```text
i approved it,
```

14. 2026-12-21T21:06:37.770Z

```text
i approved this --> 


One thing I couldn't explain. In the first resolve test, resolve_incident ran with approved: true and I never clicked Approve. The code has nothing that auto-approves, and the repeat run behaved correctly. My best guess is that someone clicked Approve in the browser pane while it was open. If that wasn't you, treat it as unresolved.
```

15. 2026-12-21T21:08:41.051Z

```text
go ahead with all
```

16. 2026-12-21T21:17:37.711Z

```text
Init git and commit
```

17. 2026-12-21T21:22:42.101Z

```text
https://github.com/abhidnyaraut11/ncident-helper

i created this
```

18. 2026-12-21T21:26:21.461Z

```text
https://github.com/abhidnyaraut11/incident-helper i added i in repo name,
```

19. 2026-12-21T21:34:44.681Z

```text
cd C:\projects\incident-helper
```

20. 2026-12-21T21:34:57.335Z

```text
claude --resume
```

21. 2026-12-21T21:36:49.491Z

````text
```
Update PROMPTS.md. Keep the runtime prompt sections as they are.
Replace the "Prompts used while building" section with my real prompt history.

- Read this project's session transcripts (the .jsonl files under
  %USERPROFILE%\.claude\projects, in the folder for incident-helper).
  Use the files, not your memory.
- List every prompt I typed, numbered, in order and word for word.
  Do not reword, summarize or skip any.
- Leave out tool output and system messages.
- Replace API keys, tokens, passwords and my email with [REDACTED].
- Remove the line saying there is no separate prompt log.
- If you can't find the transcripts, stop and tell me. Do not recreate
  prompts from memory.
- Tell me how many prompts you found. Do not commit yet.
```
````
