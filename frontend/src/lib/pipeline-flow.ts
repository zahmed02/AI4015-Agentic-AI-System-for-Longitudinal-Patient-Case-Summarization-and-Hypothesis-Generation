import {
  ClipboardCheck, Database, Gauge, GitBranch, MessageSquare, Monitor, Network, Scale, ScrollText,
  Search, ShieldCheck, Stethoscope, Timer, type LucideIcon,
} from "lucide-react";
import type { ColorKey, Row, Tag } from "@/lib/pipeline-data";

export type NodeId =
  | "request" | "guardrails" | "job" | "retrieve" | "historian" | "diagnostician" | "critic"
  | "router" | "report" | "metrics" | "browser" | "chroma" | "neo4j";

export type EdgeId =
  | "e1" | "e2" | "e3" | "e4" | "e5" | "e6" | "e7" | "e8" | "e9" | "e10" | "e11" | "e12"
  | "reject" | "r1" | "r2";

export interface FlowNode {
  label: string;
  sub: string;
  icon: LucideIcon;
  color: ColorKey;
  tags: Tag[];
  where: string;
  summary: string;
  rows: Row[];
}

export interface FlowStep {
  focus: NodeId;
  title: string;
  nodes: NodeId[];
  edges: EdgeId[];
  caption: string;
}

export const FLOW_NODES: Record<NodeId, FlowNode> = {
  request: {
    label: "Your request", sub: "Browser form", icon: MessageSquare, color: "cyan", tags: [],
    where: "frontend/src/components/analyze/analysis-form.tsx",
    summary: "Everything starts in your browser, on the Analysis page.",
    rows: [
      { label: "Case", value: "Optional. Choosing one limits the search to that case." },
      { label: "Objective", value: "3 to 500 characters, checked in the form before anything is sent." },
      { label: "Revision rounds", value: "1 to 6, default 2." },
      { label: "Sent as", value: "POST /analyze/start" },
    ],
  },
  guardrails: {
    label: "Guardrails", sub: "Plain code, no LLM", icon: ShieldCheck, color: "rose", tags: ["check", "local"],
    where: "src/utils/guardrails.py",
    summary: "Rule-based checks that run before any model is called.",
    rows: [
      { label: "Rejects", value: "Empty text, more than 500 characters, instruction-override attempts, self-harm wording, requests to harm other people, and personal dosing or prescribing questions." },
      { label: "On failure", value: "HTTP 400 with the reason, shown under the form. No model is called." },
      { label: "Counted", value: "Every blocked request is written to the run history and shows on the Evaluation page." },
      { label: "Cost", value: "No LLM and no tokens." },
    ],
  },
  job: {
    label: "Job runner", sub: "Background thread", icon: Timer, color: "amber", tags: ["local", "writes"],
    where: "src/api/jobs.py",
    summary: "Long analyses run in the background so the browser never waits on one request.",
    rows: [
      { label: "Starts", value: "A background thread, and returns a job id at once." },
      { label: "Attaches", value: "A tracker that records every LLM call: agent, model, tokens, time, errors and fallbacks." },
      { label: "Records", value: "One event each time an agent finishes. This is the live reasoning trace." },
      { label: "Polled", value: "By the browser every 2 seconds." },
      { label: "Stored", value: "In server memory, up to 50 jobs. A server restart clears them." },
    ],
  },
  retrieve: {
    label: "Retrieve", sub: "Search + graph", icon: Search, color: "sky", tags: ["reads", "local"],
    where: "src/agents/historian_agent.py (retrieval part)",
    summary: "The first half of the Historian: find the relevant case text.",
    rows: [
      { label: "Embeds", value: "The objective, with all-MiniLM-L6-v2 on your CPU. No tokens are spent." },
      { label: "Searches", value: "ChromaDB for the 8 closest chunks, limited to the chosen case when there is one." },
      { label: "Returns", value: "Chunk text with a distance score. Lower means closer." },
      { label: "Adds", value: "The case's knowledge graph facts from Neo4j, when the case is in the graph." },
      { label: "On a retry", value: "16 chunks and no case filter, after the Critic said retrieval was too thin." },
    ],
  },
  historian: {
    label: "Historian", sub: "Builds timeline", icon: ScrollText, color: "sky", tags: ["llm", "writes"],
    where: "src/agents/historian_agent.py",
    summary: "The second half of the Historian: turn the excerpts into a structured clinical timeline.",
    rows: [
      { label: "Reads", value: "The excerpts, the graph facts and, on a retry, the Critic's feedback." },
      { label: "Prompt", value: "A fixed system prompt with 7 headings. Use only what the excerpts say." },
      { label: "LLM call", value: "1. Gemini first. Groq answers if Gemini fails or takes longer than 90 seconds." },
      { label: "Rule", value: "Write Not documented instead of guessing." },
      { label: "Writes to state", value: "retrieved_chunks and clinical_timeline." },
    ],
  },
  diagnostician: {
    label: "Diagnostician", sub: "Ranks 3 diagnoses", icon: Stethoscope, color: "emerald", tags: ["llm", "writes"],
    where: "src/agents/diagnostician_agent.py",
    summary: "Reads only the timeline and proposes three ranked differential diagnoses.",
    rows: [
      { label: "Reads", value: "The timeline, plus the Critic's feedback and issues on a revision." },
      { label: "LLM call", value: "1. Returns exactly 3 diagnoses as JSON." },
      { label: "Each one has", value: "A confidence from 0 to 1, evidence, reasoning and citations (timeline section names)." },
      { label: "Parsing", value: "Code strips code fences, parses the JSON and sorts by confidence. If parsing fails, the previous answer is kept and the run is flagged." },
      { label: "Writes to state", value: "hypotheses." },
    ],
  },
  critic: {
    label: "Critic", sub: "Reviews claims", icon: Scale, color: "amber", tags: ["llm", "writes"],
    where: "src/agents/critic_agent.py",
    summary: "Checks every claim against the evidence and decides whether the work can stand.",
    rows: [
      { label: "Reads", value: "The timeline, the hypotheses and the retrieved excerpts." },
      { label: "LLM call", value: "1. Checks four things: unsupported claims, contradictions, missing data and overconfidence." },
      { label: "Returns", value: "Approved or not, the issues, feedback and a revision target (Historian, Diagnostician or none)." },
      { label: "Counts", value: "One review round each time it runs." },
      { label: "Last round", value: "Still reviewed. Leftover issues are kept and the report says the iteration limit was reached." },
    ],
  },
  router: {
    label: "Router", sub: "Plain code", icon: GitBranch, color: "violet", tags: ["local"],
    where: "src/graph/workflow.py (route_after_critic)",
    summary: "A small function that reads the Critic's verdict and picks the next step.",
    rows: [
      { label: "Approved", value: "Go to the report." },
      { label: "Rounds used up", value: "Go to the report, with the open issues kept." },
      { label: "Target Historian", value: "Retrieval was too thin. Search wider and rebuild the timeline." },
      { label: "Target Diagnostician", value: "Reasoning or evidence linking was weak. Diagnose again." },
      { label: "Cost", value: "Plain code, no LLM." },
    ],
  },
  report: {
    label: "Report", sub: "Builds the result", icon: ClipboardCheck, color: "cyan", tags: ["local", "writes"],
    where: "src/api/main.py (build_analysis_response)",
    summary: "The final answer that is stored in the job.",
    rows: [
      { label: "Status", value: "Approved, Iteration limit reached or Not converged. A clean approval on the last round still counts as Approved." },
      { label: "Contains", value: "Hypotheses, the timeline, the Critic issues and evidence previews (the first 300 characters of each chunk)." },
      { label: "Safety", value: "The clinical disclaimer is appended to the timeline." },
    ],
  },
  metrics: {
    label: "Metrics", sub: "Scores + traces", icon: Gauge, color: "violet", tags: ["local", "writes"],
    where: "src/api/jobs.py and src/observability/",
    summary: "Measures the run after it finishes. It never changes the report.",
    rows: [
      { label: "Tracker", value: "Every LLM call: agent, model, tokens, time, errors and whether the fallback model finished the work." },
      { label: "Scores", value: "Rule-based checks with no LLM: citation validity, evidence grounding, path, revisions, output wording and quiet agent failures." },
      { label: "Saved to", value: "data/processed/observability.jsonl, for the Evaluation page. Prompts and objectives are not stored." },
      { label: "OpenTelemetry", value: "When switched on, one trace per analysis (analysis, agent steps, LLM calls) goes to Jaeger." },
      { label: "LangSmith", value: "When switched on, the LangGraph run with its prompts and outputs goes to LangSmith." },
    ],
  },
  browser: {
    label: "Browser", sub: "Poll, show, save", icon: Monitor, color: "cyan", tags: ["local", "writes"],
    where: "frontend/src/app/analyze/page.tsx",
    summary: "Where the finished result is shown and kept.",
    rows: [
      { label: "Polls", value: "GET /analyze/jobs/{id} every 2 seconds until the job is completed or failed." },
      { label: "Shows", value: "Hypotheses, timeline, critic review, evidence, reasoning trace and Run metrics tabs." },
      { label: "Saves", value: "The run to your browser history (the last 15), so it can be reopened later." },
    ],
  },
  chroma: {
    label: "ChromaDB", sub: "Vector DB", icon: Database, color: "sky", tags: ["reads"],
    where: "data/knowledge_base/chroma",
    summary: "The vector database the Historian searches.",
    rows: [
      { label: "Holds", value: "Chunks and vectors for every indexed case." },
      { label: "Searched with", value: "The objective, embedded the same way as the chunks." },
      { label: "Returns", value: "The closest chunks with a distance score. Lower means closer." },
    ],
  },
  neo4j: {
    label: "Neo4j", sub: "Graph DB", icon: Network, color: "violet", tags: ["reads"],
    where: "src/retrieval/graph_retriever.py",
    summary: "The knowledge graph that adds structured facts for a case.",
    rows: [
      { label: "Holds", value: "Symptoms, confirmed and considered diagnoses and treatments, per case." },
      { label: "Used for", value: "Extra context for the Historian, only when the case is in the graph." },
      { label: "Labelled", value: "Confirmed diagnoses are marked apart from ones that were only considered." },
      { label: "If it is down", value: "It is skipped quietly and the analysis continues with vector search only." },
    ],
  },
};

export const FLOW_STEPS: FlowStep[] = [
  {
    focus: "request", title: "Describe the case",
    nodes: ["request"], edges: [],
    caption: "You pick a case (or search all cases), write the question and choose how many revision rounds are allowed. The form checks the length and the number of rounds before anything is sent.",
  },
  {
    focus: "guardrails", title: "Safety checks",
    nodes: ["request", "guardrails"], edges: ["e1", "reject"],
    caption: "Plain code checks the text first: empty or oversized, instruction override, self-harm wording, requests to harm other people, and personal dosing questions. A blocked request gets an HTTP 400 with the reason and is counted in the run history. No model is called.",
  },
  {
    focus: "job", title: "Start a background job",
    nodes: ["guardrails", "job"], edges: ["e2"],
    caption: "A job starts in a background thread and its id comes back at once. A tracker is attached to record every LLM call. The browser starts polling the job every 2 seconds.",
  },
  {
    focus: "retrieve", title: "Search the case text",
    nodes: ["job", "retrieve", "chroma"], edges: ["e3", "r1"],
    caption: "The objective is turned into a vector on your own computer (MiniLM, no tokens). ChromaDB returns the 8 closest chunks, limited to the chosen case when there is one, each with a distance score.",
  },
  {
    focus: "neo4j", title: "Add knowledge graph facts",
    nodes: ["retrieve", "neo4j"], edges: ["r2"],
    caption: "When the case is in the graph, its symptoms, treatments and diagnoses are added. Confirmed diagnoses are labelled apart from ones that were only considered, so a ruled-out disease is never shown as a finding. If Neo4j is down this step is skipped quietly.",
  },
  {
    focus: "historian", title: "Write the timeline",
    nodes: ["retrieve", "historian"], edges: ["e4"],
    caption: "The excerpts and graph facts go to the LLM with a fixed prompt. It must fill seven headings and write Not documented rather than guess. Gemini answers first, and Groq takes over if Gemini fails or takes longer than 90 seconds.",
  },
  {
    focus: "diagnostician", title: "Rank three diagnoses",
    nodes: ["historian", "diagnostician"], edges: ["e5"],
    caption: "The Diagnostician reads only the timeline. The LLM returns a JSON list. Code removes any code fences, parses it, sorts by confidence and keeps the evidence, reasoning and citations. If the reply cannot be parsed, the previous answer is kept and the run is flagged.",
  },
  {
    focus: "critic", title: "Review every claim",
    nodes: ["diagnostician", "critic"], edges: ["e6"],
    caption: "The Critic compares the three diagnoses with the timeline and the retrieved excerpts, looking for unsupported claims, contradictions, missing data and overconfidence. One LLM call returns a verdict, the issues, feedback and who should fix it.",
  },
  {
    focus: "router", title: "Choose what happens next",
    nodes: ["critic", "router"], edges: ["e7"],
    caption: "A small function reads the verdict. Approved, or no rounds left, goes to the report. Otherwise the work is sent back to the Diagnostician or the Historian, depending on the revision target.",
  },
  {
    focus: "diagnostician", title: "Loop: revise the diagnoses",
    nodes: ["router", "diagnostician"], edges: ["e8"],
    caption: "When reasoning or evidence linking is weak, the Diagnostician runs again with the Critic's feedback and issues added to its prompt. The Critic then reviews the new answer.",
  },
  {
    focus: "retrieve", title: "Loop: search wider",
    nodes: ["router", "retrieve"], edges: ["e9"],
    caption: "When the evidence itself was too thin, the Historian runs again from the start: 16 chunks instead of 8, no case filter, and the Critic's feedback in the prompt. The Diagnostician and Critic then run again on the new timeline.",
  },
  {
    focus: "critic", title: "The last round is reviewed too",
    nodes: ["critic", "router"], edges: ["e7"],
    caption: "Even on the final allowed round the Critic really reviews the answer. If problems remain, the loop still stops, but the open issues are kept and the report says the iteration limit was reached.",
  },
  {
    focus: "report", title: "Build the report",
    nodes: ["router", "report"], edges: ["e10"],
    caption: "The status is set (Approved, Iteration limit reached or Not converged), the clinical disclaimer is added, and the evidence excerpts are cut to 300 characters for display.",
  },
  {
    focus: "metrics", title: "Score, trace and log",
    nodes: ["report", "metrics"], edges: ["e11"],
    caption: "The tracker's numbers (calls, tokens, time, errors, fallbacks) and rule-based scores are saved to the run history. If switched on, one OpenTelemetry trace goes to Jaeger and the LangGraph run goes to LangSmith. A failure here never changes the report.",
  },
  {
    focus: "browser", title: "Show and save the result",
    nodes: ["metrics", "browser"], edges: ["e12"],
    caption: "The next poll sees the finished job. The browser shows the hypotheses, timeline, critic review, evidence, reasoning trace and Run metrics tabs, and saves the run to your history (the last 15).",
  },
];