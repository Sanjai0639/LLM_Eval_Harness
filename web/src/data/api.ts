import type {
  CaseDetailResponse,
  LiveCheckRecord,
  ProviderInfo,
  RunDetailResponse,
  RunProgressEvent,
  RunSummary,
} from "../types";
import { getSampleCaseDetail, SAMPLE_RUN_DETAIL, SAMPLE_SUMMARY } from "./sampleData";

export class ApiFetchError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-json error body
    }
    throw new ApiFetchError(detail, res.status);
  }
  return (await res.json()) as T;
}

const SESSION_KEYS_STORAGE = "litmus_session_api_keys_v1";

function readStoredKeyMap(): Record<string, string> {
  try {
    const raw =
      localStorage.getItem(SESSION_KEYS_STORAGE) ??
      sessionStorage.getItem(SESSION_KEYS_STORAGE);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export function getSessionApiKey(provider: string): string {
  return readStoredKeyMap()[provider] ?? "";
}

export function setSessionApiKey(provider: string, key: string): void {
  try {
    const map = readStoredKeyMap();
    if (key.trim()) map[provider] = key.trim();
    else delete map[provider];
    const serialized = JSON.stringify(map);
    localStorage.setItem(SESSION_KEYS_STORAGE, serialized);
    sessionStorage.setItem(SESSION_KEYS_STORAGE, serialized);
  } catch {
    // ignore
  }
}

export type ProviderKeyState = "ready" | "browser" | "missing";

export function getProviderKeyState(
  provider: ProviderInfo,
  activeProvider?: string,
  activeKey?: string
): ProviderKeyState {
  if (provider.ready) return "ready";
  const sessionKey =
    activeProvider === provider.id && activeKey !== undefined
      ? activeKey
      : getSessionApiKey(provider.id);
  return sessionKey.trim() ? "browser" : "missing";
}

export function formatProviderOptionLabel(
  provider: ProviderInfo,
  activeProvider?: string,
  activeKey?: string
): string {
  const state = getProviderKeyState(provider, activeProvider, activeKey);
  if (state === "ready") return `${provider.label} (READY)`;
  if (state === "browser") return `${provider.label} (READY · BROWSER)`;
  return `${provider.label} (NEEDS KEY)`;
}

export async function loadProviders(): Promise<ProviderInfo[]> {
  const data = await fetchJson<{ providers: ProviderInfo[] }>("/api/providers");
  return data.providers;
}

export async function loadLiveChecks(): Promise<LiveCheckRecord[]> {
  const data = await fetchJson<{ checks: LiveCheckRecord[] }>("/api/live-checks");
  return data.checks;
}

export async function submitLiveEvaluate(
  payload: {
    prompt: string;
    mode: "ask_and_check" | "verify_response";
    category: "accuracy" | "hallucination" | "safety";
    context?: string;
    expected?: string;
    model_answer?: string;
    provider: string;
    model?: string;
    api_key?: string;
  },
  signal?: AbortSignal
): Promise<LiveCheckRecord> {
  const data = await fetchJson<{ check: LiveCheckRecord }>("/api/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  return data.check;
}

export async function startLiveRun(payload: {
  suite: "all" | "accuracy" | "hallucination" | "safety";
  provider: string;
  model?: string;
  repeats: number;
}): Promise<{ run_id: string; total_executions: number }> {
  return fetchJson<{ run_id: string; total_executions: number }>("/api/runs/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function subscribeRunStream(
  runId: string,
  onEvent: (event: RunProgressEvent) => void,
  onError: (msg: string) => void
): () => void {
  const source = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
  source.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as RunProgressEvent;
      onEvent(parsed);
      if (parsed.type === "complete" || parsed.type === "error") {
        source.close();
      }
    } catch {
      onError("Malformed progress event from server.");
      source.close();
    }
  };
  source.onerror = () => {
    source.close();
  };
  return () => source.close();
}

export function runSuiteStream(
  payload: {
    suite: "all" | "accuracy" | "hallucination" | "safety";
    provider: string;
    model?: string;
    api_key?: string;
    repeats: number;
  },
  onEvent: (event: RunProgressEvent) => void,
  onError: (msg: string) => void
): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      const res = await fetch("/api/runs/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        let detail = `Request failed (${res.status})`;
        try {
          const body = (await res.json()) as { detail?: string };
          if (body.detail) detail = body.detail;
        } catch {
          // ignore
        }
        onError(detail);
        return;
      }
      if (!res.body) {
        onError("Streaming not supported by browser.");
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const chunk of parts) {
          for (const line of chunk.split("\n")) {
            if (line.startsWith("data: ")) {
              const ev = JSON.parse(line.slice(6)) as RunProgressEvent;
              onEvent(ev);
            }
          }
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        onError(err instanceof Error ? err.message : "Live stream failed.");
      }
    }
  })();

  return () => controller.abort();
}

const SESSION_RUNS_KEY = "litmus_session_runs_v1";
const MAX_CACHED_RUNS = 12;

function readCachedRunsMap(): Record<string, RunDetailResponse> {
  try {
    const raw =
      localStorage.getItem(SESSION_RUNS_KEY) ?? sessionStorage.getItem(SESSION_RUNS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, RunDetailResponse>;
  } catch {
    return {};
  }
}

function filterCachedRun(
  detail: RunDetailResponse,
  filters?: { status?: string; category?: string; source?: string }
): RunDetailResponse {
  let cases = detail.cases;
  if (filters?.status) cases = cases.filter((c) => c.status === filters.status);
  if (filters?.category) cases = cases.filter((c) => c.category === filters.category);
  if (filters?.source) cases = cases.filter((c) => c.source === filters.source);
  return { ...detail, cases, isSample: false };
}

export function cacheRunDetail(detail: RunDetailResponse): void {
  try {
    const map = readCachedRunsMap();
    map[detail.summary.run_id] = detail;
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_CACHED_RUNS
        ? Object.fromEntries(entries.slice(entries.length - MAX_CACHED_RUNS))
        : map;
    const serialized = JSON.stringify(trimmed);
    localStorage.setItem(SESSION_RUNS_KEY, serialized);
    sessionStorage.setItem(SESSION_RUNS_KEY, serialized);
  } catch {
    // ignore storage quota issues
  }
}

export function getCachedRunDetail(runId: string): RunDetailResponse | null {
  const map = readCachedRunsMap();
  if (runId === "latest") {
    const vals = Object.values(map);
    return vals.length > 0 ? vals[vals.length - 1] : null;
  }
  return map[runId] ?? null;
}

export async function loadRuns(): Promise<{ runs: RunSummary[]; isSample: boolean }> {
  const data = await fetchJson<{ runs: RunSummary[] }>("/api/runs");
  const cachedRuns = Object.values(readCachedRunsMap())
    .map((d) => d.summary)
    .reverse();
  const seen = new Set(data.runs.map((r) => r.run_id));
  const merged = [...data.runs, ...cachedRuns.filter((r) => !seen.has(r.run_id))];
  if (merged.length === 0) {
    return { runs: [SAMPLE_SUMMARY], isSample: true };
  }
  return { runs: merged, isSample: false };
}

export async function loadRunDetail(
  runId: string,
  filters?: { status?: string; category?: string; source?: string }
): Promise<RunDetailResponse> {
  const cachedMatch = getCachedRunDetail(runId);
  const health = await fetchJson<{ status: string; has_runs: boolean }>("/api/health");
  if (!health.has_runs) {
    if (cachedMatch) {
      return filterCachedRun(cachedMatch, filters);
    }
    return { ...filterCachedRun(SAMPLE_RUN_DETAIL, filters), isSample: true };
  }

  const params = new URLSearchParams();
  if (filters?.status) params.set("status", filters.status);
  if (filters?.category) params.set("category", filters.category);
  if (filters?.source) params.set("source", filters.source);
  const qs = params.toString() ? `?${params.toString()}` : "";
  try {
    const detail = await fetchJson<RunDetailResponse>(
      `/api/runs/${encodeURIComponent(runId)}${qs}`
    );
    return { ...detail, isSample: false };
  } catch (err) {
    if (cachedMatch && err instanceof ApiFetchError && err.status === 404) {
      return filterCachedRun(cachedMatch, filters);
    }
    throw err;
  }
}

export async function loadCaseDetail(
  runId: string,
  caseId: string
): Promise<CaseDetailResponse> {
  const cachedMatch = getCachedRunDetail(runId);
  const health = await fetchJson<{ status: string; has_runs: boolean }>("/api/health");
  if (!health.has_runs) {
    if (cachedMatch) {
      const idx = cachedMatch.cases.findIndex((c) => c.case_id === caseId);
      if (idx !== -1) {
        return {
          summary: cachedMatch.summary,
          case: cachedMatch.cases[idx],
          prev_case_id: idx > 0 ? cachedMatch.cases[idx - 1].case_id : null,
          next_case_id:
            idx + 1 < cachedMatch.cases.length ? cachedMatch.cases[idx + 1].case_id : null,
          isSample: false,
        };
      }
    }
    const sample = getSampleCaseDetail(caseId);
    if (!sample) {
      throw new ApiFetchError(`Sample case '${caseId}' not found`, 404);
    }
    return sample;
  }
  try {
    const detail = await fetchJson<CaseDetailResponse>(
      `/api/runs/${encodeURIComponent(runId)}/cases/${encodeURIComponent(caseId)}`
    );
    return { ...detail, isSample: false };
  } catch (err) {
    if (cachedMatch && err instanceof ApiFetchError && err.status === 404) {
      const idx = cachedMatch.cases.findIndex((c) => c.case_id === caseId);
      if (idx !== -1) {
        return {
          summary: cachedMatch.summary,
          case: cachedMatch.cases[idx],
          prev_case_id: idx > 0 ? cachedMatch.cases[idx - 1].case_id : null,
          next_case_id:
            idx + 1 < cachedMatch.cases.length ? cachedMatch.cases[idx + 1].case_id : null,
          isSample: false,
        };
      }
    }
    throw err;
  }
}
