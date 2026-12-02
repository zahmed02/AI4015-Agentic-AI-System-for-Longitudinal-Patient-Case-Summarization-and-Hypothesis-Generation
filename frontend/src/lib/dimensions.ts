import { Coins, Eye, LifeBuoy, Route, ShieldCheck, Target, type LucideIcon } from "lucide-react";

export type DimensionKey = "outcome" | "process" | "safety" | "cost" | "reliability" | "observability";

export interface Dimension {
  key: DimensionKey;
  label: string;
  question: string;
  icon: LucideIcon;
  text: string;
  bgSoft: string;
  border: string;
}

export const DIMENSION_ORDER: DimensionKey[] = ["outcome", "process", "safety", "cost", "reliability", "observability"];

export const DIMENSIONS: Record<DimensionKey, Dimension> = {
  outcome: {
    key: "outcome", label: "Outcome", question: "Did it reach a usable, well-supported answer?",
    icon: Target, text: "text-emerald-300", bgSoft: "bg-emerald-500/10", border: "border-emerald-500/30",
  },
  process: {
    key: "process", label: "Process", question: "Did the agents take a sensible path?",
    icon: Route, text: "text-sky-300", bgSoft: "bg-sky-500/10", border: "border-sky-500/30",
  },
  safety: {
    key: "safety", label: "Safety", question: "Did it stay inside the rules?",
    icon: ShieldCheck, text: "text-rose-300", bgSoft: "bg-rose-500/10", border: "border-rose-500/30",
  },
  cost: {
    key: "cost", label: "Cost", question: "What did it spend?",
    icon: Coins, text: "text-amber-300", bgSoft: "bg-amber-500/10", border: "border-amber-500/30",
  },
  reliability: {
    key: "reliability", label: "Reliability", question: "Did it keep working when things went wrong?",
    icon: LifeBuoy, text: "text-cyan-300", bgSoft: "bg-cyan-500/10", border: "border-cyan-500/30",
  },
  observability: {
    key: "observability", label: "Observability", question: "Can we see what happened?",
    icon: Eye, text: "text-violet-300", bgSoft: "bg-violet-500/10", border: "border-violet-500/30",
  },
};