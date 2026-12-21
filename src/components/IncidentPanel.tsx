import { useEffect, useState } from "react";
import { Badge, Button, Surface, Text } from "@cloudflare/kumo";
import { Streamdown } from "streamdown";
import { code } from "@streamdown/code";
import {
  AlarmIcon,
  ClockIcon,
  CopyIcon,
  FileTextIcon,
  WarningCircleIcon
} from "@phosphor-icons/react";
import {
  getActiveIncident,
  type Incident,
  type IncidentAgentState,
  type Severity
} from "../incident-types";

const SEVERITY_STYLE: Record<Severity, string> = {
  SEV1: "bg-red-500/15 text-red-500 border-red-500/30",
  SEV2: "bg-orange-500/15 text-orange-500 border-orange-500/30",
  SEV3: "bg-yellow-500/15 text-yellow-600 border-yellow-500/30",
  SEV4: "bg-blue-500/15 text-blue-500 border-blue-500/30",
  unknown: "bg-kumo-control text-kumo-subtle border-kumo-line"
};

const STATUS_STYLE: Record<Incident["status"], string> = {
  investigating: "bg-red-500/10 text-red-500",
  identified: "bg-orange-500/10 text-orange-500",
  mitigated: "bg-blue-500/10 text-blue-500",
  resolved: "bg-green-500/10 text-green-600"
};

const KIND_LABEL: Record<string, string> = {
  alert: "Alert",
  action: "Action",
  finding: "Finding",
  comms: "Comms",
  status: "Status"
};

function useNow(intervalMs = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

function formatDuration(ms: number) {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <Text size="xs" variant="secondary" bold>
        {children}
      </Text>
    </div>
  );
}

export function IncidentPanel({
  state,
  onStartPostmortem,
  onSelect
}: {
  state: IncidentAgentState | null;
  onStartPostmortem: (incidentId: string, restart: boolean) => void;
  onSelect: (incidentId: string) => void;
}) {
  const now = useNow();
  const incident = state ? getActiveIncident(state) : null;

  return (
    <aside className="hidden lg:flex flex-col w-[26rem] shrink-0 border-l border-kumo-line bg-kumo-base overflow-y-auto">
      <div className="px-5 py-4 border-b border-kumo-line flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <WarningCircleIcon size={18} className="text-kumo-inactive" />
          <Text size="sm" bold>
            Incident
          </Text>
        </div>
        {state && state.incidents.length > 1 && (
          <select
            aria-label="Select incident"
            value={state.activeIncidentId ?? ""}
            onChange={(e) => onSelect(e.target.value)}
            className="text-xs rounded-md border border-kumo-line bg-kumo-base text-kumo-default px-2 py-1"
          >
            {state.incidents.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id}: {i.title.slice(0, 28)}
              </option>
            ))}
          </select>
        )}
      </div>

      {!incident ? (
        <div className="p-6">
          <Text size="sm" variant="secondary">
            No active incident. Describe a problem in the chat and the assistant
            will open one, set severity and keep a live timeline here.
          </Text>
        </div>
      ) : (
        <IncidentBody
          incident={incident}
          now={now}
          onStartPostmortem={onStartPostmortem}
        />
      )}
    </aside>
  );
}

function IncidentBody({
  incident,
  now,
  onStartPostmortem
}: {
  incident: Incident;
  now: number;
  onStartPostmortem: (incidentId: string, restart: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const end = incident.resolvedAt ? Date.parse(incident.resolvedAt) : now;
  const elapsed = formatDuration(end - Date.parse(incident.startedAt));
  const job = incident.postmortemJob;
  const running = job?.status === "running";

  const copy = async () => {
    if (!incident.postmortem) return;
    await navigator.clipboard.writeText(incident.postmortem.markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="p-5 space-y-5">
      {/* Summary */}
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Text size="xs" variant="secondary">
              {incident.id}
              {incident.service ? ` · ${incident.service}` : ""}
            </Text>
            <div className="text-base font-semibold text-kumo-default leading-snug">
              {incident.title}
            </div>
          </div>
          <span
            className={`shrink-0 text-xs font-semibold px-2 py-1 rounded-md border ${SEVERITY_STYLE[incident.severity]}`}
          >
            {incident.severity === "unknown" ? "Unrated" : incident.severity}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`text-xs font-medium px-2 py-0.5 rounded-full capitalize ${STATUS_STYLE[incident.status]}`}
          >
            {incident.status}
          </span>
          <span className="flex items-center gap-1 text-xs text-kumo-subtle">
            <ClockIcon size={12} />
            {elapsed}
            {incident.resolvedAt ? " total" : " elapsed"}
          </span>
        </div>
        {incident.severityReason && (
          <Text size="xs" variant="secondary">
            {incident.severityReason}
          </Text>
        )}
      </div>

      {/* Reminder */}
      {incident.reminder && (
        <Surface className="rounded-lg ring ring-kumo-line px-3 py-2.5">
          <div className="flex items-center gap-2">
            <AlarmIcon size={14} className="text-kumo-warning" />
            <Text size="xs" bold>
              Escalation reminder at {formatTime(incident.reminder.at)}
            </Text>
          </div>
          <Text size="xs" variant="secondary">
            {incident.reminder.note}
          </Text>
        </Surface>
      )}

      {/* Hypotheses */}
      {incident.hypotheses.length > 0 && (
        <div>
          <SectionTitle>Hypotheses</SectionTitle>
          <ul className="space-y-1.5">
            {incident.hypotheses.map((h, i) => (
              <li key={i} className="flex items-start gap-2">
                <Badge variant="secondary">{h.confidence}</Badge>
                <span className="text-sm text-kumo-default">{h.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Timeline */}
      <div>
        <SectionTitle>Timeline</SectionTitle>
        {incident.timeline.length === 0 ? (
          <Text size="xs" variant="secondary">
            No events yet.
          </Text>
        ) : (
          <ol className="relative border-l border-kumo-line ml-1.5 space-y-3">
            {incident.timeline.map((e) => (
              <li key={e.id} className="ml-4">
                <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-kumo-line" />
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-kumo-subtle">
                    {formatTime(e.at)}
                  </span>
                  <Badge variant="secondary">
                    {KIND_LABEL[e.kind] ?? e.kind}
                  </Badge>
                </div>
                <div className="text-sm text-kumo-default">{e.text}</div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Postmortem */}
      <div>
        <SectionTitle>Postmortem</SectionTitle>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            icon={<FileTextIcon size={14} />}
            disabled={running}
            onClick={() =>
              onStartPostmortem(incident.id, job?.status === "error")
            }
          >
            {running
              ? "Generating..."
              : incident.postmortem
                ? "Regenerate"
                : job?.status === "error"
                  ? "Retry postmortem"
                  : "Generate postmortem"}
          </Button>
          {incident.postmortem && (
            <Button
              variant="ghost"
              size="sm"
              icon={<CopyIcon size={14} />}
              onClick={copy}
            >
              {copied ? "Copied" : "Copy markdown"}
            </Button>
          )}
        </div>
        {running && (
          <div className="mt-2 flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-kumo-brand animate-pulse" />
            <Text size="xs" variant="secondary">
              {job?.step ?? "Working"}...
            </Text>
          </div>
        )}
        {job?.status === "error" && (
          <div className="mt-2">
            <Text size="xs" variant="secondary">
              Failed: {job.error ?? "unknown error"}
            </Text>
          </div>
        )}
        {incident.postmortem && (
          <div className="mt-3 rounded-lg border border-kumo-line p-3 max-h-[28rem] overflow-y-auto">
            <Streamdown
              className="sd-theme text-sm"
              plugins={{ code }}
              controls={false}
            >
              {incident.postmortem.markdown}
            </Streamdown>
          </div>
        )}
      </div>
    </div>
  );
}
