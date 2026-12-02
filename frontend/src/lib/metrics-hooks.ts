import { useQuery } from "@tanstack/react-query";
import { metricsApi } from "@/lib/metrics-api";

export const useMetricsSummary = () =>
  useQuery({ queryKey: ["metrics-summary"], queryFn: metricsApi.summary, staleTime: 5_000 });