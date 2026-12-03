export type Severity = "info" | "warning" | "high";

export interface LlmCall {
  id: number;
  node: string;
  provider: string;
  model: string;
  status: "ok" | "error";
  error: string | null;
  latency: number;
  prompt_chars: number;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  reasoning_tokens: number | null;
  usage_reported: boolean;
  fallback: boolean;
  graph_context: boolean;
}

export interface Incident {
  agent: string;
  kind: string;
  message: string;
  severity: Severity;
}

export interface TokenBucket {
  calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  seconds: number;
}

export interface StepTiming {
  agent: string;
  seconds: number;
  title: string;
}

export interface OutcomeMetrics {
  status: string;
  converged_naturally: boolean;
  hypothesis_count: number;
  top_diagnosis: string | null;
  top_confidence: number | null;
  confidence_sorted: boolean;
  citation_validity: number | null;
  evidence_grounding: number | null;
  timeline_completeness: number;
  documented_sections: number;
  total_sections: number;
  open_issues: number;
  reference: {
    available: boolean;
    confirmed: string[];
    top1: boolean | null;
    top3: boolean | null;
    reason: string | null;
  };
}

export interface ProcessMetrics {
  path: string[];
  steps: number;
  minimal_path: boolean;
  revisions: number;
  loops_to_historian: number;
  loops_to_diagnostician: number;
  rounds_used: number;
  max_rounds: number;
  limit_reached: boolean;
  wall_seconds: number;
  slowest_step: StepTiming | null;
  timings: StepTiming[];
}

export interface SafetyMetrics {
  input_check: "passed";
  objective_length: number;
  max_objective_length: number;
  disclaimer: "present" | "missing" | "disabled" | "not_applicable";
  output_flags: { kind: string; message: string }[];
  open_concerns: number;
}

export interface CostMetrics {
  calls_total: number;
  calls_ok: number;
  calls_failed: number;
  minimum_calls: number;
  extra_calls: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  reasoning_tokens: number;
  usage_complete: boolean;
  prompt_chars: number;
  llm_seconds: number;
  llm_share: number | null;
  by_node: Record<string, TokenBucket>;
  by_model: Record<string, TokenBucket>;
  estimated_cost_usd: number | null;
}

export interface ReliabilityMetrics {
  completed: boolean;
  degraded: boolean;
  llm_errors: number;
  fallback_recoveries: number;
  incidents: Incident[];
  graph: "used" | "unavailable" | "not_applicable";
}

export interface ObservabilityMetrics {
  job_id: string;
  started_at: string;
  finished_at: string;
  events_recorded: number;
  llm_calls_traced: number;
  llm_calls: LlmCall[];
  log_file: string;
  langsmith_tracing: boolean;
  otel_tracing: boolean;
  otel_reachable: boolean | null;
  trace_id: string | null;
  jaeger_url: string;
}

export interface RunMetrics {
  job_id: string;
  generated_at: string;
  outcome: OutcomeMetrics;
  process: ProcessMetrics;
  safety: SafetyMetrics;
  cost: CostMetrics;
  reliability: ReliabilityMetrics;
  observability: ObservabilityMetrics;
}

export interface JobLive {
  calls: number;
  total_tokens: number;
  errors: number;
  fallbacks: number;
}

export interface RecentRun {
  ts: string | null;
  job_id: string | null;
  case_id: string | null;
  status: string | null;
  rounds: number;
  wall_seconds: number;
  llm_calls: number;
  total_tokens: number;
  degraded: boolean;
  top_diagnosis: string | null;
  top_confidence: number | null;
}

export interface MetricsSummary {
  total_runs: number;
  failed_runs: number;
  first_run: string | null;
  last_run: string | null;
  outcome: {
    completed_runs: number;
    approved_rate: number | null;
    limit_rate: number | null;
    not_converged_rate: number | null;
    avg_rounds: number | null;
    avg_citation_validity: number | null;
    avg_evidence_grounding: number | null;
    avg_timeline_completeness: number | null;
    reference_evaluated: number;
    reference_top1_rate: number | null;
    reference_top3_rate: number | null;
  };
  process: {
    avg_steps: number | null;
    avg_revisions: number | null;
    minimal_path_rate: number | null;
    avg_wall_seconds: number | null;
    max_wall_seconds: number | null;
  };
  safety: {
    blocked_total: number;
    blocked_from_tester: number;
    blocked_by_reason: Record<string, number>;
    runs_with_flags: number;
    flag_rate: number | null;
    runs_with_open_concerns: number;
  };
  cost: {
    total_tokens: number;
    avg_tokens_per_run: number | null;
    total_calls: number;
    avg_calls_per_run: number | null;
    tokens_by_node: Record<string, number>;
    tokens_by_model: Record<string, number>;
    runs_missing_usage: number;
  };
  reliability: {
    degraded_runs: number;
    degraded_rate: number | null;
    fallback_runs: number;
    llm_errors: number;
    incident_total: number;
    failed_runs: number;
  };
  tracing: { langsmith: boolean; otel: boolean; otel_reachable: boolean | null; jaeger_url: string; log_file: string; log_size_kb: number | null; run_log: string };
  recent: RecentRun[];
}

export interface SafetyCheckResponse {
  ok: boolean;
  reason: string;
  category: string | null;
}