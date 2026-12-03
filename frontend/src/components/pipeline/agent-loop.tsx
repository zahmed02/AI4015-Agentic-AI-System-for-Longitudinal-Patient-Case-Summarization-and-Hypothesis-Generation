"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TagChip } from "@/components/pipeline/shared";
import { useSystemStatus } from "@/lib/hooks";
import { COLORS, type ColorKey } from "@/lib/pipeline-data";
import { FLOW_NODES, FLOW_STEPS, type EdgeId, type NodeId } from "@/lib/pipeline-flow";
import { cn } from "@/lib/utils";

const GEO: Record<NodeId, { cx: number; cy: number; w: number; h: number }> = {
  request: { cx: 125, cy: 90, w: 150, h: 60 },
  guardrails: { cx: 315, cy: 90, w: 150, h: 60 },
  job: { cx: 505, cy: 90, w: 150, h: 60 },
  report: { cx: 885, cy: 90, w: 150, h: 60 },
  metrics: { cx: 1075, cy: 90, w: 150, h: 60 },
  retrieve: { cx: 125, cy: 270, w: 150, h: 60 },
  historian: { cx: 315, cy: 270, w: 150, h: 60 },
  diagnostician: { cx: 505, cy: 270, w: 150, h: 60 },
  critic: { cx: 695, cy: 270, w: 150, h: 60 },
  router: { cx: 885, cy: 270, w: 120, h: 52 },
  browser: { cx: 1075, cy: 270, w: 150, h: 60 },
  chroma: { cx: 70, cy: 450, w: 116, h: 52 },
  neo4j: { cx: 195, cy: 450, w: 116, h: 52 },
};

const EDGES: Record<EdgeId, { d: string; color: ColorKey }> = {
  e1: { d: "M200 90 H240", color: "cyan" },
  reject: { d: "M315 60 V28", color: "rose" },
  e2: { d: "M390 90 H430", color: "cyan" },
  e3: { d: "M505 120 V185 H125 V240", color: "cyan" },
  e4: { d: "M200 270 H240", color: "sky" },
  e5: { d: "M390 270 H430", color: "sky" },
  e6: { d: "M580 270 H620", color: "emerald" },
  e7: { d: "M770 270 H825", color: "amber" },
  e8: { d: "M865 296 V372 H505 V302", color: "emerald" },
  e9: { d: "M905 296 V410 H185 V302", color: "sky" },
  e10: { d: "M885 244 V122", color: "cyan" },
  e11: { d: "M960 90 H1000", color: "violet" },
  e12: { d: "M1075 120 V240", color: "violet" },
  r1: { d: "M70 424 V302", color: "sky" },
  r2: { d: "M165 424 V382 H120 V302", color: "violet" },
};

const FALLBACK_STEP = Math.max(0, FLOW_STEPS.findIndex((s) => s.focus === "retrieve"));

function Edge({ id, active }: { id: EdgeId; active: boolean }) {
  const reduce = useReducedMotion();
  const { d, color } = EDGES[id];
  const c = COLORS[color];
  return (
    <g>
      <path
        d={d} fill="none" stroke={c}
        strokeOpacity={active ? 0.5 : 0.2} strokeWidth={active ? 2 : 1.5}
        markerEnd={`url(#pl-arrow-${color})`}
      />
      <motion.path
        d={d} fill="none" stroke={c} strokeLinecap="round" strokeDasharray="6 14"
        strokeWidth={active ? 3 : 1.5} strokeOpacity={active ? 1 : 0.35}
        filter={active ? "url(#pl-glow)" : undefined}
        initial={{ strokeDashoffset: 0 }}
        animate={reduce ? undefined : { strokeDashoffset: -40 }}
        transition={{ duration: active ? 0.7 : 2.2, repeat: Infinity, ease: "linear" }}
      />
    </g>
  );
}

function SvgNode({ id, active, onSelect }: { id: NodeId; active: boolean; onSelect: (id: NodeId) => void }) {
  const g = GEO[id];
  const meta = FLOW_NODES[id];
  const c = COLORS[meta.color];
  const Icon = meta.icon;
  const x = g.cx - g.w / 2;
  const y = g.cy - g.h / 2;
  return (
    <motion.g
      role="button"
      tabIndex={0}
      aria-label={`${meta.label}: show details`}
      className="cursor-pointer outline-none"
      onClick={() => onSelect(id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(id);
        }
      }}
      animate={{ opacity: active ? 1 : 0.6 }}
      transition={{ duration: 0.3 }}
    >
      <rect x={x} y={y} width={g.w} height={g.h} rx={14} fill="#0a1320" />
      <motion.rect
        x={x} y={y} width={g.w} height={g.h} rx={14} fill={c} stroke={c}
        strokeDasharray={id === "router" ? "5 4" : undefined}
        filter={active ? "url(#pl-glow)" : undefined}
        animate={{ fillOpacity: active ? 0.16 : 0.05, strokeOpacity: active ? 1 : 0.4, strokeWidth: active ? 2.5 : 1.25 }}
        transition={{ duration: 0.3 }}
      />
      <Icon x={x + 12} y={g.cy - 11} width={22} height={22} color={c} strokeWidth={1.8} />
      <text x={x + 44} y={g.cy - 2} fontSize={13} fontWeight={600} fill="#e4eef6">{meta.label}</text>
      <text x={x + 44} y={g.cy + 14} fontSize={10.5} fill="#8197ad">{meta.sub}</text>
    </motion.g>
  );
}

export function AgentLoop() {
  const reduce = useReducedMotion();
  const { data: status } = useSystemStatus();
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [pin, setPin] = useState<NodeId | null>(null);

  const running = playing && !reduce;

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setStep((s) => (s + 1) % FLOW_STEPS.length), 3000);
    return () => clearInterval(id);
  }, [running]);

  const current = FLOW_STEPS[step];
  const shownId: NodeId = pin ?? current.focus;
  const shown = FLOW_NODES[shownId];
  const shownColor = COLORS[shown.color];
  const ShownIcon = shown.icon;
  const activeNodes = new Set<NodeId>(current.nodes);
  const activeEdges = new Set<EdgeId>(current.edges);

  const selectNode = (id: NodeId) => {
    setPlaying(false);
    const idx = FLOW_STEPS.findIndex((s) => s.focus === id);
    if (idx >= 0) {
      setStep(idx);
      setPin(null);
    } else {
      setStep(FALLBACK_STEP);
      setPin(id);
    }
  };
  const selectStep = (i: number) => {
    setPlaying(false);
    setStep(i);
    setPin(null);
  };
  const togglePlay = () => {
    if (!playing) setPin(null);
    setPlaying((p) => !p);
  };

  const bandLabel = status
    ? `LLM calls · ${status.llm.primary_model}, fallback ${status.llm.fallback_model} · temperature 0`
    : "LLM calls · primary model with automatic fallback · temperature 0";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {!reduce && (
          <Button variant="outline" size="sm" onClick={togglePlay} className="gap-2">
            {running ? <Pause className="size-4" /> : <Play className="size-4" />}
            {running ? "Pause" : "Play"}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">
          Step {step + 1} of {FLOW_STEPS.length}. Click any box or step to read what it does.
        </span>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-background/40">
        <div className="min-w-[1000px] p-3">
          <svg viewBox="0 0 1200 500" className="h-auto w-full" role="img" aria-label="Flow of one analysis run through the agents">
            <defs>
              {(Object.keys(COLORS) as ColorKey[]).map((k) => (
                <marker key={k} id={`pl-arrow-${k}`} viewBox="0 0 10 10" refX="8" refY="5"
                  markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto">
                  <path d="M0 0 L10 5 L0 10 z" fill={COLORS[k]} />
                </marker>
              ))}
              <filter id="pl-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            <rect x={230} y={206} width={550} height={118} rx={20} fill={COLORS.fuchsia} fillOpacity={0.04}
              stroke={COLORS.fuchsia} strokeOpacity={0.35} strokeDasharray="4 5" />
            <text x={768} y={222} textAnchor="end" fontSize={10.5} fill={COLORS.fuchsia} fillOpacity={0.9}>{bandLabel}</text>

            {(Object.keys(EDGES) as EdgeId[]).map((id) => (
              <Edge key={id} id={id} active={activeEdges.has(id)} />
            ))}

            <text x={327} y={46} fontSize={11} fill={COLORS.rose}>Rejected: HTTP 400</text>
            <text x={897} y={190} fontSize={11} fill={COLORS.cyan}>Approved, or no rounds left</text>
            <text x={685} y={365} textAnchor="middle" fontSize={11} fill={COLORS.emerald}>Revise: reasoning or evidence is weak</text>
            <text x={545} y={403} textAnchor="middle" fontSize={11} fill={COLORS.sky}>Search wider: retrieval was too thin</text>

            {(Object.keys(GEO) as NodeId[]).map((id) => (
              <SvgNode key={id} id={id} active={activeNodes.has(id)} onSelect={selectNode} />
            ))}
          </svg>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <span>Glowing box and bright dashes: the current step</span>
        <span>Shaded band: steps that call the LLM</span>
        <span>Dashed box: plain code, no LLM</span>
        <span>All three agents read and write one shared state</span>
      </div>

      <div className="mt-4 flex flex-wrap gap-1.5" role="list" aria-label="Steps of one analysis run">
        {FLOW_STEPS.map((s, i) => (
          <button
            key={`${i}-${s.title}`}
            type="button"
            role="listitem"
            aria-current={i === step && !pin ? "step" : undefined}
            onClick={() => selectStep(i)}
            className={cn(
              "rounded-lg border px-2.5 py-1 text-xs transition-colors",
              i === step && !pin
                ? "border-emerald-400/60 bg-emerald-500/10 text-emerald-200"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="mr-1 font-mono opacity-70">{i + 1}</span>
            {s.title}
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={`${shownId}-${pin ? "pin" : step}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
          className="mt-4 rounded-2xl border bg-background/50 p-5"
          style={{ borderColor: `${shownColor}55`, boxShadow: `0 0 40px -18px ${shownColor}` }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-xl border"
                style={{ borderColor: `${shownColor}66`, background: `${shownColor}1a` }}>
                <ShownIcon className="size-5" style={{ color: shownColor }} />
              </span>
              <div>
                <p className="text-xs text-muted-foreground">
                  {pin ? "Selected box" : `Step ${step + 1} of ${FLOW_STEPS.length}`} · {shown.label}
                </p>
                <h3 className="text-base font-semibold">{pin ? shown.label : current.title}</h3>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {shown.tags.map((t) => (
                <TagChip key={t} tag={t} />
              ))}
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-foreground/90">{pin ? shown.summary : current.caption}</p>
          <p className="mt-3 font-mono text-xs" style={{ color: shownColor }}>{shown.where}</p>
          <dl className="mt-3 grid gap-x-6 gap-y-2.5 sm:grid-cols-[150px_minmax(0,1fr)]">
            {shown.rows.map((row) => (
              <div key={row.label} className="contents">
                <dt className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{row.label}</dt>
                <dd className="text-sm leading-relaxed text-foreground/90">{row.value}</dd>
              </div>
            ))}
          </dl>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}