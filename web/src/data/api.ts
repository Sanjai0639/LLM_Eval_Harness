import type { CaseDetailResponse, RunDetailResponse, RunSummary } from "../types";
import { getSampleCaseDetail, SAMPLE_RUN_DETAIL, SAMPLE_SUMMARY } from "./sampleData";

export class ApiFetchError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new ApiFetchError(`Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

export async function loadRuns(): Promise<{ runs: RunSummary[]; isSample: boolean }> {
  const data = await fetchJson<{ runs: RunSummary[] }>("/api/runs");
  if (data.runs.length === 0) {
    return { runs: [SAMPLE_SUMMARY], isSample: true };
  }
  return { runs: data.runs, isSample: false };
}

export async function loadRunDetail(
  runId: string,
  filters?: { status?: string; category?: string; source?: string }
): Promise<RunDetailResponse> {
  const health = await fetchJson<{ status: string; has_runs: boolean }>("/api/health");
  if (!health.has_runs) {
    let cases = SAMPLE_RUN_DETAIL.cases;
    if (filters?.status) cases = cases.filter((c) => c.status === filters.status);
    if (filters?.category) cases = cases.filter((c) => c.category === filters.category);
    if (filters?.source) cases = cases.filter((c) => c.source === filters.source);
    return { ...SAMPLE_RUN_DETAIL, cases, isSample: true };
  }

  const params = new URLSearchParams();
  if (filters?.status) params.set("status", filters.status);
  if (filters?.category) params.set("category", filters.category);
  if (filters?.source) params.set("source", filters.source);
  const qs = params.toString() ? `?${params.toString()}` : "";
  const detail = await fetchJson<RunDetailResponse>(
    `/api/runs/${encodeURIComponent(runId)}${qs}`
  );
  return { ...detail, isSample: false };
}

export async function loadCaseDetail(
  runId: string,
  caseId: string
): Promise<CaseDetailResponse> {
  const health = await fetchJson<{ status: string; has_runs: boolean }>("/api/health");
  if (!health.has_runs) {
    const sample = getSampleCaseDetail(caseId);
    if (!sample) {
      throw new ApiFetchError(`Sample case '${caseId}' not found`, 404);
    }
    return sample;
  }
  const detail = await fetchJson<CaseDetailResponse>(
    `/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}`
  );
  return { ...detail, isSample: false };
}
