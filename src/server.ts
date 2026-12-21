import { createWorkersAI } from "workers-ai-provider";
import { callable, routeAgentRequest, type Schedule } from "agents";
import { AIChatAgent, type OnChatMessageOptions } from "@cloudflare/ai-chat";
import {
  convertToModelMessages,
  pruneMessages,
  stepCountIs,
  streamText,
  tool
} from "ai";
import { z } from "zod";
import {
  getActiveIncident,
  initialIncidentAgentState,
  MAX_TIMELINE_EVENTS,
  summarizeIncident,
  type Incident,
  type IncidentAgentState,
  type PastIncidentRow,
  type RunbookRow,
  type TimelineKind
} from "./incident-types";
import { SEED_RUNBOOKS } from "./runbooks";
import { MODEL_ID } from "./model";

export { PostmortemWorkflow } from "./postmortem-workflow";

const SYSTEM_PROMPT = `You are Incident Helper, an experienced on-call SRE assistant. You help an engineer handle a live production incident.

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
Severity guide: SEV1 = full outage or data loss; SEV2 = major feature degraded for many users; SEV3 = minor/partial impact; SEV4 = cosmetic or no user impact.`;

function nowIso() {
  return new Date().toISOString();
}

function words(query: string) {
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
}

function score(haystack: string, query: string) {
  const h = haystack.toLowerCase();
  return words(query).reduce((n, w) => n + (h.includes(w) ? 1 : 0), 0);
}

export class IncidentAgent extends AIChatAgent<Env, IncidentAgentState> {
  maxPersistedMessages = 100;
  chatRecovery = true;
  initialState: IncidentAgentState = initialIncidentAgentState;
  onStart() {
    this.sql`CREATE TABLE IF NOT EXISTS runbooks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      tags TEXT NOT NULL,
      symptoms TEXT NOT NULL,
      steps TEXT NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS past_incidents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      service TEXT,
      severity TEXT NOT NULL,
      summary TEXT NOT NULL,
      resolved_at TEXT NOT NULL
    )`;
    for (const r of SEED_RUNBOOKS) {
      this.sql`INSERT OR IGNORE INTO runbooks (id, title, tags, symptoms, steps)
        VALUES (${r.id}, ${r.title}, ${r.tags}, ${r.symptoms}, ${JSON.stringify(r.steps)})`;
    }
  }

  // --- State helpers -------------------------------------------------------

  private updateActive(fn: (incident: Incident) => Incident): Incident | null {
    const active = getActiveIncident(this.state);
    if (!active) return null;
    const updated = fn(active);
    this.setState({
      ...this.state,
      incidents: this.state.incidents.map((i) =>
        i.id === updated.id ? updated : i
      )
    });
    return updated;
  }

  private withEvent(
    incident: Incident,
    kind: TimelineKind,
    text: string,
    at?: string
  ): Incident {
    const timeline = [
      ...incident.timeline,
      { id: crypto.randomUUID(), at: at ?? nowIso(), kind, text }
    ].slice(-MAX_TIMELINE_EVENTS);
    return { ...incident, timeline };
  }

  private noIncident() {
    return {
      error: "No active incident. Call start_incident first."
    };
  }

  @callable()
  newIncident() {
    // Deselect; the next user message starts a fresh incident.
    this.setState({ ...this.state, activeIncidentId: null });
  }

  @callable()
  selectIncident(id: string) {
    if (this.state.incidents.some((i) => i.id === id)) {
      this.setState({ ...this.state, activeIncidentId: id });
    }
  }

  @callable()
  getRunbooks() {
    return this.sql<RunbookRow>`SELECT * FROM runbooks`.map((r) => ({
      ...r,
      steps: JSON.parse(r.steps) as string[]
    }));
  }

  // --- Postmortem workflow ---------------------------------------------------

  private findByWorkflow(workflowId: string) {
    return this.state.incidents.find(
      (i) => i.postmortemJob?.workflowId === workflowId
    );
  }

  private patchIncident(id: string, fn: (i: Incident) => Incident) {
    this.setState({
      ...this.state,
      incidents: this.state.incidents.map((i) => (i.id === id ? fn(i) : i))
    });
  }

  /** Start the durable postmortem Workflow for an incident. */
  @callable()
  async startPostmortem(incidentId?: string, restart = false) {
    const id = incidentId ?? this.state.activeIncidentId;
    const incident = this.state.incidents.find((i) => i.id === id);
    if (!incident) return { error: "No such incident." };
    if (incident.postmortemJob?.status === "running" && !restart) {
      return { error: "A postmortem is already being generated." };
    }
    const workflowId = await this.runWorkflow("POSTMORTEM_WORKFLOW", {
      incidentId: incident.id
    });
    this.patchIncident(incident.id, (i) => ({
      ...i,
      postmortemJob: { workflowId, status: "running", step: "Queued" }
    }));
    return { workflowId };
  }

  // RPC methods called by PostmortemWorkflow (public so the stub can call them).
  getIncidentSnapshot(incidentId: string): Incident | null {
    return this.state.incidents.find((i) => i.id === incidentId) ?? null;
  }

  setPostmortemStep(incidentId: string, step: string) {
    this.patchIncident(incidentId, (i) =>
      i.postmortemJob
        ? { ...i, postmortemJob: { ...i.postmortemJob, step } }
        : i
    );
  }

  savePostmortem(incidentId: string, markdown: string) {
    this.patchIncident(incidentId, (i) => ({
      ...i,
      postmortem: { markdown, generatedAt: nowIso() },
      postmortemJob: i.postmortemJob
        ? { ...i.postmortemJob, status: "complete", step: "Done" }
        : i.postmortemJob
    }));
  }

  async onWorkflowComplete(workflowName: string, workflowId: string) {
    const incident = this.findByWorkflow(workflowId);
    if (!incident) return;
    this.broadcast(
      JSON.stringify({ type: "postmortem-complete", incidentId: incident.id })
    );
  }

  async onWorkflowError(
    workflowName: string,
    workflowId: string,
    error: string
  ) {
    const incident = this.findByWorkflow(workflowId);
    if (!incident) return;
    this.patchIncident(incident.id, (i) => ({
      ...i,
      postmortemJob: i.postmortemJob
        ? { ...i.postmortemJob, status: "error", error }
        : i.postmortemJob
    }));
    this.broadcast(
      JSON.stringify({
        type: "postmortem-error",
        incidentId: incident.id,
        error
      })
    );
  }

  // --- Chat ----------------------------------------------------------------

  async onChatMessage(_onFinish: unknown, options?: OnChatMessageOptions) {
    const workersai = createWorkersAI({ binding: this.env.AI });
    const active = getActiveIncident(this.state);

    const system = `${SYSTEM_PROMPT}

Current time: ${nowIso()}
${
  active
    ? `Active incident (source of truth, do not contradict): ${summarizeIncident(active)}`
    : "No active incident yet."
}`;

    const result = streamText({
      model: workersai(MODEL_ID, { sessionAffinity: this.sessionAffinity }),
      system,
      // Prune old tool calls and reasoning to save tokens (24k context).
      messages: pruneMessages({
        messages: await convertToModelMessages(this.messages),
        toolCalls: "before-last-2-messages",
        reasoning: "before-last-message"
      }),
      tools: {
        start_incident: tool({
          description:
            "Open a new incident. Use when the user reports a production problem and no incident is active.",
          inputSchema: z.object({
            title: z.string().describe("Short incident title"),
            service: z.string().optional().describe("Affected service")
          }),
          execute: async ({ title, service }) => {
            const n = this.state.nextIncidentNumber;
            const incident: Incident = {
              id: `INC-${n}`,
              title,
              service,
              severity: "unknown",
              status: "investigating",
              startedAt: nowIso(),
              symptoms: [],
              hypotheses: [],
              timeline: []
            };
            this.setState({
              incidents: [
                ...this.state.incidents,
                this.withEvent(incident, "status", `Incident opened: ${title}`)
              ],
              activeIncidentId: incident.id,
              nextIncidentNumber: n + 1
            });
            return { incidentId: incident.id, status: "investigating" };
          }
        }),

        set_severity: tool({
          description: "Set the incident severity with a short reason.",
          inputSchema: z.object({
            severity: z.enum(["SEV1", "SEV2", "SEV3", "SEV4"]),
            reason: z.string().describe("Why this severity")
          }),
          execute: async ({ severity, reason }) => {
            const updated = this.updateActive((i) =>
              this.withEvent(
                { ...i, severity, severityReason: reason },
                "status",
                `Severity set to ${severity}: ${reason}`
              )
            );
            return updated ? { severity } : this.noIncident();
          }
        }),

        update_status: tool({
          description: "Update the incident status.",
          inputSchema: z.object({
            status: z.enum(["investigating", "identified", "mitigated"])
          }),
          execute: async ({ status }) => {
            const active = getActiveIncident(this.state);
            if (!active) return this.noIncident();
            // Once mitigated, a pending escalation reminder is moot.
            if (status === "mitigated" && active.reminder) {
              await this.cancelSchedule(active.reminder.scheduleId);
            }
            this.updateActive((i) =>
              this.withEvent(
                {
                  ...i,
                  status,
                  reminder: status === "mitigated" ? undefined : i.reminder
                },
                "status",
                `Status: ${status}`
              )
            );
            return { status };
          }
        }),

        add_timeline_event: tool({
          description:
            "Log a fact on the incident timeline: an alert, action taken, finding, or communication.",
          inputSchema: z.object({
            kind: z.enum(["alert", "action", "finding", "comms"]),
            text: z.string().describe("What happened")
          }),
          execute: async ({ kind, text }) => {
            const updated = this.updateActive((i) =>
              this.withEvent(i, kind, text)
            );
            return updated ? { logged: true } : this.noIncident();
          }
        }),

        add_hypothesis: tool({
          description: "Record a likely cause with a confidence level.",
          inputSchema: z.object({
            text: z.string().describe("The suspected cause"),
            confidence: z.enum(["low", "med", "high"])
          }),
          execute: async ({ text, confidence }) => {
            const updated = this.updateActive((i) => ({
              ...i,
              hypotheses: [...i.hypotheses, { text, confidence }]
            }));
            return updated ? { recorded: true } : this.noIncident();
          }
        }),

        lookup_runbook: tool({
          description:
            "Search the runbook library by symptoms or keywords. Returns the best matching runbooks with steps.",
          inputSchema: z.object({
            query: z.string().describe("Symptoms or keywords")
          }),
          execute: async ({ query }) => {
            const rows = this.sql<RunbookRow>`SELECT * FROM runbooks`;
            const top = rows
              .map((r) => ({
                r,
                s: score(`${r.title} ${r.tags} ${r.symptoms}`, query)
              }))
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .slice(0, 2)
              .map(({ r }) => ({
                title: r.title,
                steps: JSON.parse(r.steps) as string[]
              }));
            return top.length ? top : { message: "No matching runbook." };
          }
        }),

        search_past_incidents: tool({
          description:
            "Search previously resolved incidents for similar issues.",
          inputSchema: z.object({
            query: z.string().describe("Keywords describing the problem")
          }),
          execute: async ({ query }) => {
            const rows = this
              .sql<PastIncidentRow>`SELECT * FROM past_incidents`;
            const top = rows
              .map((r) => ({
                r,
                s: score(`${r.title} ${r.service ?? ""} ${r.summary}`, query)
              }))
              .filter((x) => x.s > 0)
              .sort((a, b) => b.s - a.s)
              .slice(0, 3)
              .map(({ r }) => r);
            return top.length ? top : { message: "No similar past incidents." };
          }
        }),

        set_escalation_reminder: tool({
          description:
            "Remind the engineer to escalate if the incident is not mitigated after N minutes.",
          inputSchema: z.object({
            minutes: z.number().min(1).max(240),
            note: z.string().describe("Reminder text")
          }),
          execute: async ({ minutes, note }) => {
            const active = getActiveIncident(this.state);
            if (!active) return this.noIncident();
            if (active.reminder) {
              await this.cancelSchedule(active.reminder.scheduleId);
            }
            const schedule = await this.schedule(
              minutes * 60,
              "escalationReminder",
              { incidentId: active.id, note }
            );
            const at = new Date(Date.now() + minutes * 60_000).toISOString();
            this.updateActive((i) =>
              this.withEvent(
                { ...i, reminder: { scheduleId: schedule.id, at, note } },
                "action",
                `Escalation reminder set for ${minutes} min: ${note}`
              )
            );
            return { reminderAt: at };
          }
        }),

        cancel_reminder: tool({
          description: "Cancel the active escalation reminder.",
          inputSchema: z.object({}),
          execute: async () => {
            const active = getActiveIncident(this.state);
            if (!active) return this.noIncident();
            if (!active.reminder) return { message: "No active reminder." };
            await this.cancelSchedule(active.reminder.scheduleId);
            this.updateActive((i) => ({ ...i, reminder: undefined }));
            return { cancelled: true };
          }
        }),

        generate_postmortem: tool({
          description:
            "Generate a postmortem draft for the active incident in the background. Returns immediately; progress shows in the incident panel.",
          inputSchema: z.object({}),
          execute: async () => {
            const active = getActiveIncident(this.state);
            if (!active) return this.noIncident();
            return await this.startPostmortem(active.id);
          }
        }),

        resolve_incident: tool({
          description:
            "Mark the incident resolved. Requires user approval. Use only when the user says the incident is over.",
          inputSchema: z.object({
            summary: z.string().describe("One or two sentences: cause and fix")
          }),
          needsApproval: async () => true,
          execute: async ({ summary }) => {
            const active = getActiveIncident(this.state);
            if (!active) return this.noIncident();
            const resolvedAt = nowIso();
            this.updateActive((i) =>
              this.withEvent(
                {
                  ...i,
                  status: "resolved",
                  resolvedAt,
                  resolutionSummary: summary
                },
                "status",
                `Resolved: ${summary}`
              )
            );
            this.sql`INSERT OR REPLACE INTO past_incidents
              (id, title, service, severity, summary, resolved_at)
              VALUES (${active.id}, ${active.title}, ${active.service ?? null},
                ${active.severity}, ${summary}, ${resolvedAt})`;
            return { resolved: true };
          }
        })
      },
      stopWhen: stepCountIs(8),
      abortSignal: options?.abortSignal
    });

    return result.toUIMessageStreamResponse();
  }

  async escalationReminder(
    payload: { incidentId: string; note: string },
    _task: Schedule<{ incidentId: string; note: string }>
  ) {
    const incident = this.state.incidents.find(
      (i) => i.id === payload.incidentId
    );
    if (!incident) return;
    this.setState({
      ...this.state,
      incidents: this.state.incidents.map((i) =>
        i.id === incident.id
          ? this.withEvent(
              { ...i, reminder: undefined },
              "action",
              `Escalation reminder fired: ${payload.note}`
            )
          : i
      )
    });
    if (incident.status === "mitigated" || incident.status === "resolved") {
      return;
    }
    // broadcast() instead of saveMessages() so the model doesn't see this
    // as new chat context and loop.
    this.broadcast(
      JSON.stringify({
        type: "escalation",
        incidentId: incident.id,
        note: payload.note,
        severity: incident.severity,
        timestamp: nowIso()
      })
    );
  }
}

export default {
  async fetch(request: Request, env: Env) {
    return (
      (await routeAgentRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  }
} satisfies ExportedHandler<Env>;
