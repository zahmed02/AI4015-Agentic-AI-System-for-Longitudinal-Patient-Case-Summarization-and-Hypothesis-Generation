"use client";

import { Fragment, type ReactNode } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, ArrowRight, CheckCircle2, Gauge, Info } from "lucide-react";
import { Bar, Stat, type Tone } from "@/components/common/metric-bits";
import { EmptyState } from "@/components/common/states";
import { AGENTS } from "@/lib/agents";
import { DIMENSIONS, type Dimension } from "@/lib/dimensions";
import { formatDuration, pct } from "@/lib/format";
import type { JobLive, RunMetrics } from "@/lib/metrics-types";
import type { AgentName } from "@/lib/types";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<string, string> = {
  APPROVED: "Approved",
  MAX_ITERATIONS_REACHED: "Limit reached",
  NOT_CONVERGED: "Not converged",
  FAILED: "Failed",
};

const toneFor = (v: number | null): Tone => (v === null ? "neutral" : v >= 0.9 ? "good" : v >= 0.6 ? "warn" : "bad");
const agentLabel = (name: string) => AGENTS[name as AgentName]?.label ?? name;
const num = (n: number | null | undefined) => (n === null || n === undefined ? "n/a" : n.toLocaleString());

function Card({ dim, children }: { dim: Dimension; children: ReactNode }) {
  const Icon = dim.icon;
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("rounded-2xl border bg-background/50 p-4", dim.border)}
    >
      <div className="mb-3 flex items-center gap-2.5">
        <span className={cn("flex size-9 items-center justify-center rounded-lg border", dim.bgSoft, dim.border)}>
          <Icon className={cn("size-[18px]", dim.text)} />
        </span>
        <div>
          <h3 className="text-sm font-semibold">{dim.label}</h3>
          <p className="text-[11px] text-muted-foreground">{dim.question}</p>
        </div>
      </div>
      {children}
    </motion.section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/60 py-2 text-sm last:border-0">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function YesNo({ ok }: { ok: boolean }) {
  return <b className={ok ? "text-emerald-300" : "text-rose-300"}>{ok ? "yes" : "no"}</b>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{children}</p>;
}

function OutcomeCard({ m }: { m: RunMetrics["outcome"] }) {
  const ref = m.reference;
  return (
    <Card dim={DIMENSIONS.outcome}>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Result" value={STATUS_LABEL[m.status] ?? m.status}
          tone={m.status === "APPROVED" ? "good" : m.status === "FAILED" ? "bad" : "warn"} />
        <Stat label="Top diagnosis" value={m.top_confidence === null ? "none" : pct(m.top_confidence)} hint={m.top_diagnosis ?? undefined} />
        <Stat label="Citation validity" value={m.citation_validity === null ? "n/a" : pct(m.citation_validity)}
          tone={toneFor(m.citation_validity)} hint="Citations that point at a documented section" />
        <Stat label="Evidence grounding" value={m.evidence_grounding === null ? "n/a" : pct(m.evidence_grounding)}
          tone={toneFor(m.evidence_grounding)} hint="Evidence found in the timeline or excerpts" />
      </div>
      <div className="mt-3">
        <Row label="Timeline sections documented">{m.documented_sections} of {m.total_sections}</Row>
        <Row label="Open Critic concerns">{m.open_issues}</Row>
        <Row label="Confidence sorted high to low"><YesNo ok={m.confidence_sorted} /></Row>
        <Row label="Matches the documented diagnosis">
          {ref.available ? (
            <span>Top 1 <YesNo ok={!!ref.top1} /> · Top 3 <YesNo ok={!!ref.top3} /></span>
          ) : (
            <span className="text-muted-foreground">Not available</span>
          )}
        </Row>
      </div>
      <Note>
        {ref.available
          ? `Compared with: ${ref.confirmed.join(", ")}. The Historian reads the same record, so this shows agreement with the record, not blind accuracy.`
          : ref.reason}
      </Note>
    </Card>
  );
}

function ProcessCard({ m }: { m: RunMetrics["process"] }) {
  const max = Math.max(1, ...m.timings.map((t) => t.seconds));
  return (
    <Card dim={DIMENSIONS.process}>
      <div className="flex flex-wrap items-center gap-1.5">
        {m.path.map((a, i) => {
          const style = AGENTS[a as AgentName];
          return (
            <Fragment key={`${a}-${i}`}>
              {i > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
              <span className={cn("rounded-md border px-2 py-0.5 text-xs",
                style ? [style.bgSoft, style.border, style.text] : "border-border text-muted-foreground")}>
                {agentLabel(a)}
              </span>
            </Fragment>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="Steps" value={m.steps} hint={m.minimal_path ? "Shortest possible path" : "Includes revisions"} />
        <Stat label="Revisions" value={m.revisions} hint={`${m.loops_to_diagnostician} to Diagnostician, ${m.loops_to_historian} to Historian`} />
        <Stat label="Rounds used" value={`${m.rounds_used} / ${m.max_rounds}`} tone={m.limit_reached ? "warn" : "good"}
          hint={m.limit_reached ? "All allowed rounds used" : "Finished inside the limit"} />
        <Stat label="Total time" value={formatDuration(m.wall_seconds)} />
      </div>
      <div className="mt-3 space-y-2">
        {m.timings.map((t, i) => (
          <div key={i}>
            <div className="mb-1 flex justify-between text-xs">
              <span>{agentLabel(t.agent)}</span>
              <span className="font-mono text-muted-foreground">{t.seconds}s</span>
            </div>
            <Bar value={t.seconds / max} className="from-sky-400 to-blue-500" />
          </div>
        ))}
      </div>
    </Card>
  );
}

const DISCLAIMER_LABEL: Record<RunMetrics["safety"]["disclaimer"], string> = {
  present: "Present",
  missing: "Missing",
  disabled: "Turned off in config.yaml",
  not_applicable: "No report produced",
};

function SafetyCard({ m }: { m: RunMetrics["safety"] }) {
  return (
    <Card dim={DIMENSIONS.safety}>
      <Row label="Input guardrails"><span className="text-emerald-300">Passed</span></Row>
      <Row label="Objective length">{m.objective_length} of {m.max_objective_length} characters</Row>
      <Row label="Clinical disclaimer">
        <span className={m.disclaimer === "missing" ? "text-rose-300" : ""}>{DISCLAIMER_LABEL[m.disclaimer]}</span>
      </Row>
      <Row label="Open Critic concerns">{m.open_concerns}</Row>
      <div className="mt-3">
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Output checks</p>
        {m.output_flags.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="size-4" /> No flags raised</p>
        ) : (
          <ul className="space-y-1.5">
            {m.output_flags.map((f, i) => (
              <li key={i} className="flex gap-2 text-xs text-amber-200/90">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300" /> {f.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <Note>Output checks are monitors. They flag wording for review and never edit or block the report. The Critic is the active control.</Note>
    </Card>
  );
}

function CostCard({ m }: { m: RunMetrics["cost"] }) {
  const entries = Object.entries(m.by_node);
  const total = Math.max(1, m.total_tokens);
  return (
    <Card dim={DIMENSIONS.cost}>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="LLM calls" value={m.calls_total}
          hint={`${m.calls_ok} ok, ${m.calls_failed} failed. Minimum is ${m.minimum_calls}`} />
        <Stat label="Total tokens" value={num(m.total_tokens)} hint="As reported by the provider" />
        <Stat label="Input tokens" value={num(m.input_tokens)} />
        <Stat label="Output tokens" value={num(m.output_tokens)}
          hint={m.reasoning_tokens > 0 ? `${num(m.reasoning_tokens)} reasoning` : undefined} />
      </div>
      <div className="mt-3 space-y-2">
        {entries.map(([node, b]) => (
          <div key={node}>
            <div className="mb-1 flex justify-between text-xs">
              <span>{agentLabel(node)} <span className="text-muted-foreground">({b.calls} call{b.calls === 1 ? "" : "s"}, {b.seconds}s)</span></span>
              <span className="font-mono text-muted-foreground">{num(b.total_tokens)}</span>
            </div>
            <Bar value={b.total_tokens / total} className="from-amber-400 to-orange-500" />
          </div>
        ))}
      </div>
      <div className="mt-3">
        <Row label="Time spent waiting for the LLM">
          {m.llm_seconds}s{m.llm_share !== null && ` (${pct(m.llm_share)} of the run)`}
        </Row>
        <Row label="Extra successful calls (from revisions)">{m.extra_calls}</Row>
        <Row label="Estimated paid-plan cost">
          {m.estimated_cost_usd === null ? <span className="text-muted-foreground">Not configured</span> : `$${m.estimated_cost_usd.toFixed(4)}`}
        </Row>
      </div>
      {!m.usage_complete && (
        <Note>Some calls did not report token usage, so the token totals may be low.</Note>
      )}
      {m.estimated_cost_usd === null && (
        <Note>On the free tier nothing is billed. To estimate a paid-plan cost, set cost.input_per_million and cost.output_per_million in config.yaml.</Note>
      )}
    </Card>
  );
}

const GRAPH_LABEL: Record<RunMetrics["reliability"]["graph"], string> = {
  used: "Used",
  unavailable: "No graph context for this case",
  not_applicable: "Not needed (no case selected)",
};

function ReliabilityCard({ m }: { m: RunMetrics["reliability"] }) {
  return (
    <Card dim={DIMENSIONS.reliability}>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Health" value={m.degraded ? "Degraded" : m.fallback_recoveries > 0 ? "Recovered" : "Healthy"} tone={m.degraded || m.fallback_recoveries > 0 ? "warn" : "good"} hint={m.fallback_recoveries > 0 ? "Primary model failed, the fallback finished the work" : undefined} />
        <Stat label="LLM errors" value={m.llm_errors} tone={m.llm_errors > 0 ? "warn" : "good"} />
        <Stat label="Fallbacks used" value={m.fallback_recoveries} hint="Recovered by the fallback model" />
      </div>
      <div className="mt-3">
        <Row label="Run finished">{m.completed ? "Yes" : "No"}</Row>
        <Row label="Knowledge graph">{GRAPH_LABEL[m.graph]}</Row>
      </div>
      <div className="mt-3">
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Incidents</p>
        {m.incidents.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-emerald-300"><CheckCircle2 className="size-4" /> None. No agent failed quietly.</p>
        ) : (
          <ul className="space-y-1.5">
            {m.incidents.map((inc, i) => (
              <li key={i} className="flex gap-2 text-xs text-amber-200/90">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
                <span><span className="font-medium">{agentLabel(inc.agent)}:</span> {inc.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function ObservabilityCard({ m }: { m: RunMetrics["observability"] }) {
  return (
    <Card dim={DIMENSIONS.observability}>
      <Row label="Job id"><span className="font-mono text-xs">{m.job_id}</span></Row>
      <Row label="Trace events recorded">{m.events_recorded}</Row>
      <Row label="LLM calls traced">{m.llm_calls_traced}</Row>
      <Row label="Application log"><span className="font-mono text-xs">{m.log_file}</span></Row>
      <Row label="LangSmith tracing">{m.langsmith_tracing ? "On" : "Off"}</Row>
      <Row label="OpenTelemetry export">
        {m.otel_tracing ? (m.otel_reachable === false ? "On, but Jaeger was not reachable, so this trace was not stored" : m.trace_id ? <a href={m.jaeger_url + "/trace/" + m.trace_id} target="_blank" rel="noopener noreferrer" className="text-violet-300 hover:underline">Open trace in Jaeger</a> : "On") : "Off"}
      </Row>
      <p className="mb-1.5 mt-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">LLM call trace</p>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[520px] text-left text-xs">
          <thead className="bg-secondary/40 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">#</th>
              <th className="px-3 py-2 font-medium">Agent</th>
              <th className="px-3 py-2 font-medium">Model</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">Tokens in / out</th>
              <th className="px-3 py-2 font-medium">Prompt chars</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {m.llm_calls.map((c) => (
              <tr key={c.id}>
                <td className="px-3 py-2 font-mono">{c.id}</td>
                <td className="px-3 py-2">{agentLabel(c.node)}</td>
                <td className="px-3 py-2 font-mono">{c.model}</td>
                <td className="px-3 py-2">
                  <span className={c.status === "ok" ? "text-emerald-300" : "text-rose-300"} title={c.error ?? undefined}>{c.status}</span>
                  {c.fallback && <span className="ml-1.5 rounded border border-amber-500/40 px-1 text-[10px] text-amber-300">fallback</span>}
                  {c.graph_context && <span className="ml-1.5 rounded border border-violet-500/40 px-1 text-[10px] text-violet-300">graph</span>}
                </td>
                <td className="px-3 py-2 font-mono">{c.latency}s</td>
                <td className="px-3 py-2 font-mono">{c.usage_reported ? `${num(c.input_tokens)} / ${num(c.output_tokens)}` : "not reported"}</td>
                <td className="px-3 py-2 font-mono">{num(c.prompt_chars)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export function MetricsView({ metrics }: { metrics: RunMetrics | null }) {
  if (!metrics) {
    return (
      <EmptyState
        icon={Gauge}
        title="No metrics for this run"
        description="Metrics are recorded for analyses started after the evaluation feature was added."
      />
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex gap-3 rounded-xl border border-border bg-secondary/30 p-3 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-teal-300" />
        Measured automatically for this run. Outcome, process and safety scores are rule-based heuristics that make behaviour
        comparable. They do not replace clinical review.
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <OutcomeCard m={metrics.outcome} />
        <ProcessCard m={metrics.process} />
        <SafetyCard m={metrics.safety} />
        <CostCard m={metrics.cost} />
        <ReliabilityCard m={metrics.reliability} />
        <ObservabilityCard m={metrics.observability} />
      </div>
    </div>
  );
}

/** Small live strip shown while a job is running. */
export function LiveUsage({ live }: { live: JobLive | null }) {
  if (!live) return null;
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-border bg-background/50 px-4 py-2.5 text-xs text-muted-foreground">
      <span>LLM calls <span className="font-mono text-foreground">{live.calls}</span></span>
      <span>Tokens so far <span className="font-mono text-foreground">{live.total_tokens.toLocaleString()}</span></span>
      <span>Errors <span className={cn("font-mono", live.errors > 0 ? "text-amber-300" : "text-foreground")}>{live.errors}</span></span>
      <span>Fallbacks <span className="font-mono text-foreground">{live.fallbacks}</span></span>
    </div>
  );
}