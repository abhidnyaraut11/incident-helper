// Domain model for Incident Helper.
// One IncidentAgent (Durable Object) per user holds many incidents; the
// currently selected one is `activeIncidentId`. This whole object is the
// agent's synced state (this.setState / useAgent onStateUpdate).

export type Severity = "SEV1" | "SEV2" | "SEV3" | "SEV4" | "unknown";

export type IncidentStatus =
  | "investigating"
  | "identified"
  | "mitigated"
  | "resolved";

export type TimelineKind = "alert" | "action" | "finding" | "comms" | "status";

export type TimelineEvent = {
  id: string;
  at: string; // ISO timestamp
  kind: TimelineKind;
  text: string;
};

export type Confidence = "low" | "med" | "high";

export type Hypothesis = {
  text: string;
  confidence: Confidence;
};

export type PostmortemJob = {
  workflowId: string;
  status: "running" | "complete" | "error";
  step?: string;
  error?: string;
};

export type Incident = {
  id: string; // e.g. "INC-1"
  title: string;
  service?: string;
  severity: Severity;
  severityReason?: string;
  status: IncidentStatus;
  startedAt: string; // ISO
  resolvedAt?: string; // ISO
  resolutionSummary?: string;
  symptoms: string[];
  hypotheses: Hypothesis[];
  timeline: TimelineEvent[]; // capped at MAX_TIMELINE_EVENTS
  reminder?: { scheduleId: string; at: string; note: string };
  postmortem?: { markdown: string; generatedAt: string };
  postmortemJob?: PostmortemJob;
};

export type IncidentAgentState = {
  incidents: Incident[];
  activeIncidentId: string | null;
  nextIncidentNumber: number;
};

// Row shapes for SQL tables inside the Durable Object.
export type RunbookRow = {
  id: string;
  title: string;
  tags: string; // comma-separated keywords
  symptoms: string; // searchable text
  steps: string; // JSON array of strings
};

export type PastIncidentRow = {
  id: string;
  title: string;
  service: string | null;
  severity: Severity;
  summary: string;
  resolved_at: string;
};

export const MAX_TIMELINE_EVENTS = 200;

export const initialIncidentAgentState: IncidentAgentState = {
  incidents: [],
  activeIncidentId: null,
  nextIncidentNumber: 1
};

export function getActiveIncident(state: IncidentAgentState): Incident | null {
  return state.incidents.find((i) => i.id === state.activeIncidentId) ?? null;
}

/** Compact snapshot injected into the system prompt each turn (keeps the
 * 24k context small and survives chat pruning). */
export function summarizeIncident(incident: Incident): string {
  return JSON.stringify({
    id: incident.id,
    title: incident.title,
    service: incident.service,
    severity: incident.severity,
    status: incident.status,
    startedAt: incident.startedAt,
    symptoms: incident.symptoms,
    hypotheses: incident.hypotheses,
    recentTimeline: incident.timeline.slice(-10)
  });
}
