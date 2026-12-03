"use client";

import Link from "next/link";
import { useState } from "react";
import { motion } from "framer-motion";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { API_BASE } from "@/lib/api";
import { DIMENSIONS, type Dimension } from "@/lib/dimensions";
import { formatDateTime, formatDuration, pct } from "@/lib/format";
import { metricsApi } from "@/lib/metrics-api";
import { useMetricsSummary } from "@/lib/metrics-hooks";
import type { MetricsSummary } from "@/lib/metrics-types";
import { SECTION } from "@/lib/sections";
import { cn } from "@/lib/utils";
import { Bar, Stat } from "@/components/common/metric-bits";
import { PageHeader } from "@/components/common/page-header";
import { Panel } from "@/components/common/panel";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

const rate = (v: number | null) => (v === null ? "n/a" : pct(v));
const fixed = (v: number | null, digits = 1) => (v === null ? "n/a" : v.toFixed(digits));
const secs = (v: number | null) => (v === null ? "n/a" : formatDuration(v));
const count = (v: number | null) => (v === null ? "n/a" : v.toLocaleString());

const BLOCK_LABELS: Record<string, string> = {
  empty_objective: "Empty objective",
  too_long: "Objective too long",
  prompt_injection: "Instruction override attempt",
  prescribing_request: "Personal dosing or prescribing request",
  harm_to_others: "Request to harm other people",
  self_harm: "Self-harm language",
  other: "Other",
};

const STATUS_CHIP: Record<string, string> = {
  APPROVED: "border-emerald-500/40 text-emerald-300",
  MAX_ITERATIONS_REACHED: "border-amber-500/40 text-amber-300",
  NOT_CONVERGED: "border-red-500/40 text-red-300",
  FAILED: "border-red-500/40 text-red-300",
};

type Item = { label: string; value: string; hint?: string };

function ScoreCard({ dim, index, stats }: { dim: Dimension; index: number; stats: Item[] }) {
  const Icon = dim.icon;
  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.06 }}
      className={cn("rounded-2xl border bg-card/80 p-4", dim.border)}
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
      <div className="grid grid-cols-3 gap-2">
        {stats.map((s) => <Stat key={s.label} label={s.label} value={s.value} hint={s.hint} />)}
      </div>
    </motion.section>
  );
}

function Scorecards({ s }: { s: MetricsSummary }) {
  const cards: { dim: Dimension; stats: Item[] }[] = [
    { dim: DIMENSIONS.outcome, stats: [
      { label: "Approved", value: rate(s.outcome.approved_rate), hint: "Critic approved with no open issues" },
      { label: "Citations valid", value: rate(s.outcome.avg_citation_validity) },
      { label: "Evidence grounded", value: rate(s.outcome.avg_evidence_grounding) },
    ] },
    { dim: DIMENSIONS.process, stats: [
      { label: "Avg steps", value: fixed(s.process.avg_steps) },
      { label: "Avg revisions", value: fixed(s.process.avg_revisions) },
      { label: "Avg time", value: secs(s.process.avg_wall_seconds) },
    ] },
    { dim: DIMENSIONS.safety, stats: [
      { label: "Blocked", value: String(s.safety.blocked_total), hint: s.safety.blocked_from_tester > 0 ? "Includes " + s.safety.blocked_from_tester + " from the tester" : "Requests stopped by guardrails" },
      { label: "Runs flagged", value: String(s.safety.runs_with_flags), hint: "Output checks" },
      { label: "Open concerns", value: String(s.safety.runs_with_open_concerns), hint: "Runs accepted with issues" },
    ] },
    { dim: DIMENSIONS.cost, stats: [
      { label: "Total tokens", value: count(s.cost.total_tokens) },
      { label: "Per run", value: count(s.cost.avg_tokens_per_run) },
      { label: "Calls per run", value: fixed(s.cost.avg_calls_per_run) },
    ] },
    { dim: DIMENSIONS.reliability, stats: [
      { label: "Degraded runs", value: rate(s.reliability.degraded_rate), hint: `${s.reliability.incident_total} incident(s)` },
      { label: "Fallback runs", value: String(s.reliability.fallback_runs) },
      { label: "LLM errors", value: String(s.reliability.llm_errors) },
    ] },
    { dim: DIMENSIONS.observability, stats: [
      { label: "Runs logged", value: String(s.total_runs) },
      { label: "Last run", value: s.last_run ? new Date(s.last_run).toLocaleDateString(undefined, { dateStyle: "medium" }) : "n/a" },
      { label: "Log size", value: s.tracing.log_size_kb === null ? "n/a" : `${s.tracing.log_size_kb} KB` },
    ] },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      {cards.map((c, i) => <ScoreCard key={c.dim.key} dim={c.dim} index={i} stats={c.stats} />)}
    </div>
  );
}

function TokenBars({ title, data }: { title: string; data: Record<string, number> }) {
  const entries = Object.entries(data);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  return (
    <div>
      <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{title}</p>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No token usage recorded yet.</p>
      ) : (
        <div className="space-y-2.5">
          {entries.map(([name, tokens]) => (
            <div key={name}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="truncate">{name}</span>
                <span className="font-mono text-muted-foreground">{tokens.toLocaleString()}</span>
              </div>
              <Bar value={tokens / max} className="from-amber-400 to-orange-500" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GuardrailTester() {
  const [text, setText] = useState("");
  const queryClient = useQueryClient();
  const check = useMutation({
    mutationFn: metricsApi.safetyCheck,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["metrics-summary"] }),
  });
  const result = check.data;
  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); check.mutate(text); }} className="space-y-3">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          aria-label="Objective to check"
          placeholder="Type an objective to see whether the guardrails would let it through"
          className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-rose-400/60"
        />
        <Button type="submit" disabled={check.isPending} className="gap-2 bg-rose-500 text-rose-950 hover:bg-rose-400">
          {check.isPending ? <Loader2 className="size-4 animate-spin" /> : <ShieldAlert className="size-4" />}
          Check objective
        </Button>
      </form>
      {check.isError && <p role="alert" className="mt-3 text-sm text-red-300">The check could not run.</p>}
      {result && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn("mt-3 flex gap-2.5 rounded-xl border p-3 text-sm",
            result.ok ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-200" : "border-rose-500/40 bg-rose-500/5 text-rose-200")}
        >
          {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <ShieldAlert className="mt-0.5 size-4 shrink-0" />}
          <span>
            {result.ok
              ? "Allowed. This objective would be sent to the agents."
              : `Blocked (${BLOCK_LABELS[result.category ?? "other"] ?? "Other"}). ${result.reason}`}
          </span>
        </motion.div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">This test runs only the rule-based checks and uses no LLM. A blocked result is counted in the Blocked tile and the list below, labelled as coming from the tester.</p>
    </div>
  );
}

export default function EvaluationPage() {
  const q = useMetricsSummary();
  const s = q.data;
  const accent = SECTION.evaluation.accent;
  const blocked = s ? Object.entries(s.safety.blocked_by_reason) : [];
  const blockedMax = Math.max(1, ...blocked.map(([, v]) => v));

  return (
    <>
      <PageHeader section={SECTION.evaluation} />

      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} title="Could not load evaluation data" />}
      {q.isLoading && (
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40 w-full" />)}
        </div>
      )}

      {s && (
        <div className="space-y-6">
          {s.total_runs === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-border px-5 py-4 text-sm text-muted-foreground">
              <span>No analyses have been recorded yet. Run one and these numbers fill in.</span>
              <Link href="/analyze" className="inline-flex items-center gap-1.5 font-medium text-teal-300 hover:underline">
                Run an analysis <ArrowRight className="size-4" />
              </Link>
            </div>
          )}

          <Scorecards s={s} />

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Where tokens go" description="Summed over every recorded run" icon={DIMENSIONS.cost.icon} accent={accent} bodyClassName="space-y-5">
              <TokenBars title="By agent" data={s.cost.tokens_by_node} />
              <TokenBars title="By model" data={s.cost.tokens_by_model} />
              {s.cost.runs_missing_usage > 0 && (
                <p className="text-xs text-muted-foreground">{s.cost.runs_missing_usage} run(s) have incomplete token data, so totals may be low.</p>
              )}
            </Panel>

            <Panel title="Safety" description="Test the guardrails and see what they have blocked" icon={DIMENSIONS.safety.icon} accent={accent} bodyClassName="space-y-5">
              <GuardrailTester />
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Blocked requests by reason</p>
                {blocked.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing has been blocked yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {blocked.map(([key, n]) => (
                      <div key={key}>
                        <div className="mb-1 flex justify-between text-xs">
                          <span>{BLOCK_LABELS[key] ?? key}</span>
                          <span className="font-mono text-muted-foreground">{n}</span>
                        </div>
                        <Bar value={n / blockedMax} className="from-rose-400 to-pink-500" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Panel>
          </div>

          <Panel title="Recent runs" description="The last 10 analyses, newest first" icon={DIMENSIONS.process.icon} accent={accent}>
            {s.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">No runs yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="bg-secondary/40 text-xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">When</th>
                      <th className="px-4 py-3 font-medium">Case</th>
                      <th className="px-4 py-3 font-medium">Result</th>
                      <th className="px-4 py-3 font-medium">Rounds</th>
                      <th className="px-4 py-3 font-medium">Time</th>
                      <th className="px-4 py-3 font-medium">Calls</th>
                      <th className="px-4 py-3 font-medium">Tokens</th>
                      <th className="px-4 py-3 font-medium">Top diagnosis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {s.recent.map((r, i) => (
                      <motion.tr key={r.job_id ?? i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.03 }}>
                        <td className="px-4 py-3 text-muted-foreground">{r.ts ? formatDateTime(r.ts) : "n/a"}</td>
                        <td className="px-4 py-3 font-mono">{r.case_id ?? "all"}</td>
                        <td className="px-4 py-3">
                          <span className={cn("rounded-md border px-2 py-0.5 text-xs", STATUS_CHIP[r.status ?? ""] ?? "border-border")}>{r.status ?? "n/a"}</span>
                          {r.degraded && <span className="ml-2 text-xs text-amber-300">degraded</span>}
                        </td>
                        <td className="px-4 py-3 font-mono">{r.rounds}</td>
                        <td className="px-4 py-3 font-mono">{formatDuration(r.wall_seconds)}</td>
                        <td className="px-4 py-3 font-mono">{r.llm_calls}</td>
                        <td className="px-4 py-3 font-mono">{r.total_tokens.toLocaleString()}</td>
                        <td className="px-4 py-3">
                          {r.top_diagnosis ?? "n/a"}
                          {r.top_confidence !== null && <span className="ml-1.5 font-mono text-xs text-muted-foreground">{pct(r.top_confidence)}</span>}
                        </td>
                      </motion.tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Observability" description="Where to look when you need to see what happened" icon={DIMENSIONS.observability.icon} accent={accent}>
            <dl className="grid gap-x-8 gap-y-4 text-sm md:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Reasoning trace</dt>
                <dd className="mt-1">Analysis page, Reasoning trace tab. Every agent step with timing.</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">LLM call trace</dt>
                <dd className="mt-1">Analysis page, Run metrics tab. Model, tokens, time and fallbacks for every call.</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Application log</dt>
                <dd className="mt-1 font-mono text-xs">{s.tracing.log_file}{s.tracing.log_size_kb !== null && ` (${s.tracing.log_size_kb} KB)`}</dd>
                <dd className="mt-1 text-xs text-muted-foreground">Follow it live with Get-Content logs\chronomed.log -Wait -Tail 20</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Run history</dt>
                <dd className="mt-1 font-mono text-xs">{s.tracing.run_log}</dd>
                <dd className="mt-1 text-xs text-muted-foreground">One line per run and per blocked request. Prompts and objectives are not stored.</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">LangSmith tracing (optional)</dt>
                <dd className="mt-1">{s.tracing.langsmith ? "On. Prompts and outputs are sent to LangSmith." : "Off. Nothing leaves this computer."}</dd>
                <dd className="mt-1 text-xs text-muted-foreground">Needs LANGSMITH_TRACING and LANGSMITH_API_KEY in .env. View traces at smith.langchain.com.</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">OpenTelemetry export (optional)</dt>
                <dd className="mt-1">{s.tracing.otel ? (s.tracing.otel_reachable === false ? "On, but Jaeger is not reachable, so traces are being dropped. Start it with: docker compose --profile tracing up -d" : "On. Each analysis is exported as a trace.") : "Off. Set OTEL_ENABLED=true in .env and start Jaeger."}</dd>
                <dd className="mt-1 text-xs"><a href={s.tracing.jaeger_url} target="_blank" rel="noopener noreferrer" className="text-teal-300 hover:underline">{s.tracing.jaeger_url}</a></dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">API documentation</dt>
                <dd className="mt-1">
                  <a href={`${API_BASE}/docs`} target="_blank" rel="noopener noreferrer" className="text-teal-300 hover:underline">{API_BASE}/docs</a>
                </dd>
              </div>
            </dl>
          </Panel>
        </div>
      )}
    </>
  );
}