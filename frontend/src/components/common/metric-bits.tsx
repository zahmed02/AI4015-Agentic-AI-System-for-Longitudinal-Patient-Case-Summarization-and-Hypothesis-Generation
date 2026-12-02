"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Tone = "good" | "warn" | "bad" | "neutral";

const TONE_TEXT: Record<Tone, string> = {
  good: "text-emerald-300",
  warn: "text-amber-300",
  bad: "text-rose-300",
  neutral: "text-foreground",
};

export function Stat({
  label, value, hint, tone = "neutral",
}: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-background/50 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("mt-1 break-words font-mono text-lg font-semibold leading-tight", TONE_TEXT[tone])}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Bar({ value, className }: { value: number; className?: string }) {
  const width = `${Math.round(Math.min(Math.max(value, 0), 1) * 100)}%`;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
      <motion.div
        className={cn("h-full rounded-full bg-linear-to-r from-cyan-400 to-sky-500", className)}
        initial={{ width: 0 }}
        animate={{ width }}
        transition={{ duration: 0.7, ease: "easeOut" }}
      />
    </div>
  );
}