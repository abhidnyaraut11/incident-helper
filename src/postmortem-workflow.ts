import { AgentWorkflow } from "agents/workflows";
import type { AgentWorkflowEvent, AgentWorkflowStep } from "agents/workflows";
import { generateText } from "ai";
import { createWorkersAI } from "workers-ai-provider";
import type { IncidentAgent } from "./server";
import type { Incident } from "./incident-types";
import { MODEL_ID } from "./model";

type Params = { incidentId: string };

const RETRY = {
  retries: { limit: 2, delay: "5 seconds", backoff: "exponential" }
} as const;

/**
 * Multi-step postmortem generation. Each step is durable and retried, so the
 * job survives a closed browser tab or a transient model error.
 *
 * Steps talk back to the owning IncidentAgent over RPC (this.agent), which
 * updates agent state and pushes live progress to connected clients.
 */
export class PostmortemWorkflow extends AgentWorkflow<IncidentAgent, Params> {
  async run(event: AgentWorkflowEvent<Params>, step: AgentWorkflowStep) {
    const { incidentId } = event.payload;
    const workersai = createWorkersAI({ binding: this.env.AI });
    const ask = async (instruction: string, data: unknown) => {
      const started = Date.now();
      console.log(`[postmortem] model call start: ${instruction.slice(0, 40)}`);
      try {
        const { text } = await generateText({
          model: workersai(MODEL_ID),
          system:
            "You are an SRE writing a blameless postmortem. Be factual and concise. Use only the provided data; if something is unknown, say so. Output plain markdown with no preamble.",
          prompt: `${instruction}\n\nIncident data:\n${JSON.stringify(data)}`,
          // Gemma is a reasoning model: leave room for thinking plus the answer.
          maxOutputTokens: 4000,
          // Fail (and let the step retry) instead of hanging forever.
          abortSignal: AbortSignal.timeout(60_000)
        });
        console.log(
          `[postmortem] model call ok in ${Date.now() - started}ms (${text.length} chars)`
        );
        if (!text.trim()) {
          // Reasoning used the whole budget, or the model returned nothing.
          throw new Error("Model returned an empty response");
        }
        return text.trim();
      } catch (err) {
        console.error(
          `[postmortem] model call failed after ${Date.now() - started}ms:`,
          err
        );
        throw err;
      }
    };

    const incident = await step.do("load-context", RETRY, async () => {
      await this.agent.setPostmortemStep(incidentId, "Loading incident data");
      const snapshot = await this.agent.getIncidentSnapshot(incidentId);
      if (!snapshot) throw new Error(`Incident ${incidentId} not found`);
      return snapshot as Incident;
    });

    const timeline = await step.do("summarize-timeline", RETRY, async () => {
      await this.agent.setPostmortemStep(incidentId, "Summarizing timeline");
      return ask(
        "Write a short chronological narrative of what happened, using the timeline. 1 paragraph, then no more than 6 bullet points with times.",
        { title: incident.title, timeline: incident.timeline }
      );
    });

    const rootCause = await step.do("root-cause-analysis", RETRY, async () => {
      await this.agent.setPostmortemStep(incidentId, "Analyzing root cause");
      return ask(
        "Write: **Root cause** (1-2 sentences, or 'Not yet determined'), **Contributing factors** (bullets), and **Detection** (how/when it was noticed). Base this on the hypotheses, timeline and resolution summary.",
        {
          title: incident.title,
          service: incident.service,
          hypotheses: incident.hypotheses,
          symptoms: incident.symptoms,
          resolutionSummary: incident.resolutionSummary,
          timeline: incident.timeline
        }
      );
    });

    const actionItems = await step.do("action-items", RETRY, async () => {
      await this.agent.setPostmortemStep(incidentId, "Drafting action items");
      return ask(
        "List 3-5 concrete follow-up action items as markdown bullets. Start each with a priority tag [P0], [P1] or [P2] and suggest an owner role (e.g. SRE, Backend).",
        {
          title: incident.title,
          severity: incident.severity,
          resolutionSummary: incident.resolutionSummary,
          hypotheses: incident.hypotheses
        }
      );
    });

    await step.do("assemble", RETRY, async () => {
      await this.agent.setPostmortemStep(incidentId, "Assembling postmortem");
      // Assembled in code (not by the LLM) so the structure is always the same.
      const markdown = [
        `# Postmortem: ${incident.title}`,
        "",
        `| | |`,
        `|---|---|`,
        `| **Incident** | ${incident.id} |`,
        `| **Service** | ${incident.service ?? "unknown"} |`,
        `| **Severity** | ${incident.severity}${incident.severityReason ? ` (${incident.severityReason})` : ""} |`,
        `| **Status** | ${incident.status} |`,
        `| **Started** | ${incident.startedAt} |`,
        `| **Resolved** | ${incident.resolvedAt ?? "not yet resolved"} |`,
        "",
        "## Summary",
        incident.resolutionSummary ?? "The incident has not been resolved yet.",
        "",
        "## Timeline",
        timeline,
        "",
        "## Root cause and contributing factors",
        rootCause,
        "",
        "## Action items",
        actionItems,
        ""
      ].join("\n");
      await this.agent.savePostmortem(incidentId, markdown);
    });

    await step.reportComplete({ incidentId });
  }
}
