import { API_BASE, ApiError } from "@/lib/api";
import type { MetricsSummary, SafetyCheckResponse } from "@/lib/metrics-types";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* keep statusText */
    }
    throw new ApiError(res.status, detail);
  }
  return res.json() as Promise<T>;
}

export const metricsApi = {
  summary: () => call<MetricsSummary>("/metrics/summary"),
  safetyCheck: (objective: string) =>
    call<SafetyCheckResponse>("/safety/check", { method: "POST", body: JSON.stringify({ objective }) }),
};