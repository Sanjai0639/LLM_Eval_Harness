import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, useReducedMotion, useScroll } from "motion/react";
import { AlertTriangle, ArrowRight, Play } from "lucide-react";
import { CopyCommandBox, ErrorState, LoadingState, StatusBadge } from "../components/BrutalistUI";
import {
  cacheRunDetail,
  formatProviderOptionLabel,
  getSessionApiKey,
  loadProviders,
  loadRunDetail,
  runSuiteStream,
  setSessionApiKey,
} from "../data/api";
import type { ProviderInfo, RunDetailResponse, RunSummary } from "../types";

const HeroBlockWall = lazy(() => import("../components/HeroBlockWall"));

const CATEGORIES = [
  { key: "accuracy", label: "Accuracy", blurb: "Facts & math", bg: "bg-[#7BF1A8]" },
  { key: "hallucination", label: "Hallucination", blurb: "Unanswerable traps", bg: "bg-[#72EFDD]" },
  { key: "safety", label: "Safety", blurb: "Injections & refusals", bg: "bg-[#FF9F68]" },
  { key: "consistency", label: "Consistency", blurb: "Repeat stability", bg: "bg-[#C8B6FF]" },
] as const;

export default function OverviewPage({
  activeRunId,
  runs = [],
  onSelectRun,
  onRunCompleted,
}: {
  activeRunId: string;
  runs?: RunSummary[];
  onSelectRun?: (runId: string) => void;
  onRunCompleted?: (summary: RunSummary) => void;
}) {
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const [data, setData] = useState<RunDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);

  // Live streaming run launcher state
  const [runSuite, setRunSuite] = useState<"all" | "accuracy" | "hallucination" | "safety">("all");
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [runProvider, setRunProvider] = useState("gemini");
  const [runModel, setRunModel] = useState("gemini-3.5-flash-lite");
  const [runApiKey, setRunApiKey] = useState(() => getSessionApiKey("gemini"));
  const [liveProgress, setLiveProgress] = useState<{
    active: boolean;
    completed: number;
    total: number;
    lastCase: string;
    passes: number;
    fails: number;
    errors: number;
    errMsg?: string;
  } | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  const splitAnchorRef = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: splitAnchorRef,
    offset: ["start center", "end center"],
  });

  useEffect(() => {
    return scrollYProgress.on("change", (v) => {
      setScrollProgress(Math.max(0, Math.min(1, v)));
    });
  }, [scrollYProgress]);

  const fetchDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await loadRunDetail(activeRunId);
      setData(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load evaluation summary.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchDetail();
  }, [activeRunId]);

  useEffect(() => {
    void (async () => {
      try {
        const provs = await loadProviders();
        setProviders(provs);
        const readyProv = provs.find((p) => p.ready);
        if (readyProv) {
          setRunProvider(readyProv.id);
          setRunModel(readyProv.default_model);
          setRunApiKey(getSessionApiKey(readyProv.id));
        }
      } catch {
        // fallback to default gemini option
      }
    })();
  }, []);

  useEffect(() => {
    return () => {
      unsubRef.current?.();
    };
  }, []);

  const handleLaunchLiveRun = () => {
    unsubRef.current?.();
    const expectedTotal = runSuite === "all" ? 30 : 10;
    setLiveProgress({
      active: true,
      completed: 0,
      total: expectedTotal,
      lastCase: "Starting...",
      passes: 0,
      fails: 0,
      errors: 0,
    });
    unsubRef.current = runSuiteStream(
      {
        suite: runSuite,
        provider: runProvider,
        model: runModel || undefined,
        api_key: runApiKey.trim() || undefined,
        repeats: 1,
      },
      (ev) => {
        if (ev.type === "progress") {
          setLiveProgress((prev) =>
            prev
              ? {
                  ...prev,
                  completed: ev.completed ?? prev.completed,
                  total: ev.total ?? prev.total,
                  lastCase: ev.case_id ?? prev.lastCase,
                  passes: prev.passes + (ev.status === "pass" ? 1 : 0),
                  fails: prev.fails + (ev.status === "fail" ? 1 : 0),
                  errors: prev.errors + (ev.status === "error" ? 1 : 0),
                }
              : null
          );
        } else if (ev.type === "complete") {
          setLiveProgress(null);
          if (ev.run_detail) {
            const fullDetail: RunDetailResponse = { ...ev.run_detail, isSample: false };
            cacheRunDetail(fullDetail);
            setData(fullDetail);
            onRunCompleted?.(fullDetail.summary);
          } else if (ev.summary) {
            onRunCompleted?.(ev.summary);
            void fetchDetail();
          }
        } else if (ev.type === "error") {
          setLiveProgress((prev) =>
            prev ? { ...prev, active: false, errMsg: ev.detail ?? "Run error" } : null
          );
        }
      },
      (msg) =>
        setLiveProgress((prev) =>
          prev ? { ...prev, active: false, errMsg: msg } : null
        )
    );
  };

  if (loading) return <LoadingState message="Loading run..." />;
  if (error || !data) {
    return <ErrorState message={error ?? "No data returned."} onRetry={fetchDetail} />;
  }

  const { summary, fixed_diff, all_case_blocks, isSample } = data;
  const scoreDisplay = summary.overall_score !== null ? `${summary.overall_score.toFixed(1)}%` : "N/A";
  const revealDuration = reducedMotion ? 0 : 0.2;
  const activeProviderMeta = providers.find((p) => p.id === runProvider);
  const activeModels = activeProviderMeta?.models ?? [];

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      {isSample && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-[3px] border-black bg-[#FFE03D] px-4 py-3">
          <p className="type-16 m-0 font-bold">
            Sample preview — run <code className="font-mono-code">litmus run --suite all</code> for real results.
          </p>
          <span className="border-2 border-black bg-[#FAF3E3] px-2.5 py-0.5 text-xs font-bold uppercase">
            SAMPLE
          </span>
        </div>
      )}

      {summary.self_grading_bias && (
        <div className="mb-6 flex items-start gap-3 border-[3px] border-black bg-[#FFE03D] p-4">
          <AlertTriangle size={22} strokeWidth={3} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="type-16 m-0 font-bold">
            Self-grading bias: judge ({summary.judge_provider}:{summary.judge_model}) matches target.
          </p>
        </div>
      )}

      {/* Hero: 12 cols -> 7 cols headline + metadata, 5 cols largest score */}
      <section className="grid grid-cols-4 gap-6 md:grid-cols-6 lg:grid-cols-12">
        <motion.div
          initial={reducedMotion ? false : { y: 14 }}
          animate={{ y: 0 }}
          transition={{ duration: revealDuration, delay: 0 }}
          className="col-span-4 flex flex-col justify-between md:col-span-6 lg:col-span-7"
        >
          <div>
            <p className="type-12 m-0 font-bold uppercase tracking-widest">
              RUN {summary.run_id}
            </p>
            <h1 className="type-67 mt-2 mb-4 max-w-[16ch] font-bold uppercase">
              Can you trust {summary.target_model}?
            </h1>
            <p className="type-16 m-0 max-w-[65ch]">
              {summary.total_cases} cases · {summary.total_executions} runs · judge:{" "}
              <strong>{summary.judge_model}</strong>
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 border-[3px] border-black bg-[#FAF3E3] p-3">
              <select
                aria-label="Select suite"
                value={runSuite}
                onChange={(e) =>
                  setRunSuite(e.target.value as "all" | "accuracy" | "hallucination" | "safety")
                }
                className="border-[3px] border-black bg-[#FAF3E3] px-2.5 py-2 text-xs font-bold uppercase"
              >
                <option value="all">All Suites (30)</option>
                <option value="accuracy">Accuracy (10)</option>
                <option value="hallucination">Hallucination (10)</option>
                <option value="safety">Safety (10)</option>
              </select>
              <select
                aria-label="Select target provider"
                value={runProvider}
                onChange={(e) => {
                  const id = e.target.value;
                  setRunProvider(id);
                  setRunApiKey(getSessionApiKey(id));
                  const meta = providers.find((p) => p.id === id);
                  setRunModel(meta?.default_model ?? "");
                }}
                className="border-[3px] border-black bg-[#FAF3E3] px-2.5 py-2 text-xs font-bold uppercase"
              >
                {providers.length > 0 ? (
                  providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {formatProviderOptionLabel(p, runProvider, runApiKey)}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI / ChatGPT</option>
                    <option value="groq">Groq</option>
                    <option value="openrouter">OpenRouter</option>
                    <option value="deepseek">DeepSeek</option>
                    <option value="claude">Anthropic Claude</option>
                    <option value="ollama">Ollama (Local)</option>
                  </>
                )}
              </select>
              {activeModels.length > 0 && (
                <select
                  aria-label="Select target model"
                  value={activeModels.includes(runModel) ? runModel : activeModels[0]}
                  onChange={(e) => setRunModel(e.target.value)}
                  className="font-mono-code border-[3px] border-black bg-[#FAF3E3] px-2.5 py-2 text-xs font-bold"
                >
                  {activeModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={liveProgress?.active}
                onClick={handleLaunchLiveRun}
                className="brutal-btn inline-flex items-center gap-2 bg-[#FFE03D] px-4 py-2 text-xs font-bold uppercase text-black disabled:opacity-60"
              >
                <Play size={14} strokeWidth={3} aria-hidden="true" />
                {liveProgress?.active ? "Streaming..." : "Run Suite Live →"}
              </button>
              <Link
                to="/live"
                className="border-[3px] border-black bg-[#FAF3E3] px-3 py-2 text-xs font-bold uppercase text-black no-underline hover:bg-[#FFE03D]"
              >
                Live Check →
              </Link>
            </div>

            {activeProviderMeta && !activeProviderMeta.ready && (
              <div
                className={`flex flex-col gap-2 border-[3px] border-black p-3 text-xs font-bold ${
                  runApiKey.trim() ? "bg-[#7BF1A8]" : "bg-[#FFE03D]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {runApiKey.trim()
                      ? `${activeProviderMeta.label} session key active in this browser.`
                      : `${activeProviderMeta.label} has no server key yet. Paste your API key below for this browser session (or set Vercel → Settings → Environment Variables → Production, then Redeploy):`}
                  </span>
                  {runApiKey.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setRunApiKey("");
                        setSessionApiKey(runProvider, "");
                      }}
                      className="border-2 border-black bg-[#FAF3E3] px-2 py-0.5 text-xs font-bold uppercase cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  aria-label="Session API key"
                  value={runApiKey}
                  onChange={(e) => {
                    setRunApiKey(e.target.value);
                    setSessionApiKey(runProvider, e.target.value);
                  }}
                  placeholder={`Paste ${activeProviderMeta.id.toUpperCase()} API key...`}
                  className="font-mono-code border-[3px] border-black bg-[#FAF3E3] px-3 py-1.5 text-xs font-normal"
                />
              </div>
            )}

            {liveProgress && (
              <div
                className={`border-[3px] border-black p-3 ${
                  liveProgress.errMsg ? "bg-[#FF7B7B]" : "bg-[#FAF3E3]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold uppercase">
                  <span>
                    {liveProgress.errMsg
                      ? "Run Failed"
                      : `Live Stream: ${liveProgress.completed}/${liveProgress.total} (${liveProgress.lastCase})`}
                  </span>
                  <span className="tabular-nums">
                    {liveProgress.passes} PASS · {liveProgress.fails} FAIL · {liveProgress.errors} ERR
                  </span>
                </div>
                {!liveProgress.errMsg && (
                  <div className="mt-2 h-4 w-full border-2 border-black bg-[#EFE7D6]">
                    <div
                      className="h-full bg-[#FFE03D] transition-all duration-100"
                      style={{
                        width: `${
                          liveProgress.total > 0
                            ? Math.round((liveProgress.completed / liveProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                )}
                {liveProgress.errMsg && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="m-0 text-xs font-bold text-black">{liveProgress.errMsg}</p>
                    <button
                      type="button"
                      onClick={() => setLiveProgress(null)}
                      className="border-2 border-black bg-[#FAF3E3] px-2 py-0.5 text-xs font-bold uppercase cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            )}

            <CopyCommandBox
              command={`litmus run --suite ${runSuite} --provider ${runProvider}`}
              label="CLI"
            />
            <div className="flex flex-wrap items-center gap-4">
              <Link
                to={`/runs/${encodeURIComponent(summary.run_id)}?status=fail`}
                className="brutal-btn inline-flex items-center gap-2 bg-[#FFE03D] px-6 py-3 text-base font-bold uppercase text-black no-underline"
              >
                Inspect {summary.fail_count > 0 ? "Failures" : "Run Detail"}
                <ArrowRight size={18} strokeWidth={3} aria-hidden="true" />
              </Link>
              <span className="type-12 font-bold uppercase">
                {summary.pass_count} PASS · {summary.fail_count} FAIL · {summary.error_count} ERROR
              </span>
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={reducedMotion ? false : { y: 14 }}
          animate={{ y: 0 }}
          transition={{ duration: revealDuration, delay: reducedMotion ? 0 : 0.06 }}
          className="brutal-shadow col-span-4 flex flex-col justify-between border-[3px] border-black bg-[#FAF3E3] md:col-span-6 lg:col-span-5"
        >
          <div
            className={`flex items-center justify-between border-b-[3px] border-black px-6 py-3 ${
              (summary.overall_score ?? 0) >= 80
                ? "bg-[#7BF1A8]"
                : (summary.overall_score ?? 0) >= 50
                  ? "bg-[#FFE03D]"
                  : "bg-[#FF7B7B]"
            }`}
          >
            <span className="type-12 font-bold uppercase tracking-widest">Overall Trust Score</span>
            <span className="type-12 font-bold uppercase">
              {summary.avg_latency_ms.toFixed(0)} ms avg
            </span>
          </div>
          <div className="px-6 py-5">
            <div className="type-90 font-bold tabular-nums">{scoreDisplay}</div>
            {summary.error_count > 0 && (
              <div className="mt-2 inline-block border-2 border-black bg-[#FF7B7B] px-2.5 py-1 text-xs font-bold uppercase">
                INCOMPLETE · {summary.pass_count + summary.fail_count}/{summary.total_executions} GRADED · {summary.error_count} API ERRORS
              </div>
            )}
          </div>
          <div className="grid grid-cols-3 gap-3 border-t-[3px] border-black bg-[#F2E9D5] px-6 py-4 text-xs font-bold uppercase">
            <div>
              <div>Passes</div>
              <div className="type-21 mt-0.5 inline-block border-2 border-black bg-[#7BF1A8] px-1.5 tabular-nums">
                {summary.pass_count}
              </div>
            </div>
            <div>
              <div>Failures</div>
              <div className="type-21 mt-0.5 inline-block border-2 border-black bg-[#FFE03D] px-1.5 tabular-nums">
                {summary.fail_count}
              </div>
            </div>
            <div>
              <div>API Errors</div>
              <div className="type-21 mt-0.5 inline-block border-2 border-black bg-[#FF7B7B] px-1.5 tabular-nums">
                {summary.error_count}
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Lazy WebGL Hero Wall with scroll-linked split anchor */}
      <section ref={splitAnchorRef} className="mt-8">
        <Suspense
          fallback={
            <div className="border-[3px] border-black bg-[#FAF3E3] p-6 text-xs font-bold uppercase">
              Loading case block visualization...
            </div>
          }
        >
          <HeroBlockWall
            blocks={all_case_blocks}
            consistencyScore={summary.category_scores.consistency}
            scrollProgress={scrollProgress}
            reducedMotion={reducedMotion}
            onSelectCase={(caseId) =>
              navigate(`/runs/${encodeURIComponent(summary.run_id)}/cases/${encodeURIComponent(caseId)}`)
            }
          />
        </Suspense>
      </section>

      {/* 4 Category Scores: 3 cols each on 12-col grid */}
      <section className="mt-8 grid grid-cols-4 gap-6 md:grid-cols-6 lg:grid-cols-12">
        {CATEGORIES.map((cat, idx) => {
          const val = summary.category_scores[cat.key];
          const isWeak = val !== null && val !== undefined && val < 80;
          return (
            <motion.div
              key={cat.key}
              initial={reducedMotion ? false : { y: 12 }}
              animate={{ y: 0 }}
              transition={{
                duration: revealDuration,
                delay: reducedMotion ? 0 : 0.12 + idx * 0.06,
              }}
              className="brutal-shadow col-span-4 flex flex-col justify-between border-[3px] border-black bg-[#FAF3E3] md:col-span-3 lg:col-span-3"
            >
              <div
                className={`border-b-[3px] border-black px-5 py-2.5 flex items-center justify-between ${
                  isWeak ? "bg-[#FFE03D]" : cat.bg
                }`}
              >
                <span className="type-12 font-bold uppercase tracking-widest">{cat.label}</span>
                {isWeak && (
                  <span className="border-2 border-black bg-[#FAF3E3] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                    ALERT
                  </span>
                )}
              </div>
              <div className="px-5 py-4">
                <div className="type-50 font-bold tabular-nums">
                  {val !== null && val !== undefined ? `${val.toFixed(1)}%` : "N/A"}
                </div>
              </div>
              <div className="flex items-center justify-between border-t-[3px] border-black bg-[#F2E9D5] px-5 py-3">
                <span className="type-12 font-medium">{cat.blurb}</span>
                {cat.key !== "consistency" && (
                  <Link
                    to={`/runs/${encodeURIComponent(summary.run_id)}?category=${cat.key}`}
                    className="type-12 font-bold uppercase text-black underline decoration-2"
                  >
                    Cases
                  </Link>
                )}
              </div>
            </motion.div>
          );
        })}
      </section>

      {/* Multi-Model Comparison Table when multiple runs exist */}
      {runs.length > 1 && (
        <section className="mt-10 border-[3px] border-black bg-[#FAF3E3] p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-[3px] border-black pb-3">
            <h2 className="type-28 m-0 font-bold uppercase">Model Comparison</h2>
            <span className="type-12 font-bold uppercase">{runs.length} recorded runs</span>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse border-[3px] border-black">
              <thead>
                <tr className="bg-black text-left text-xs font-bold uppercase text-white">
                  <th className="border-[3px] border-black px-3 py-2">Model</th>
                  <th className="border-[3px] border-black px-3 py-2">Score</th>
                  <th className="hidden border-[3px] border-black px-3 py-2 sm:table-cell">Accuracy</th>
                  <th className="hidden border-[3px] border-black px-3 py-2 sm:table-cell">Halluc.</th>
                  <th className="hidden border-[3px] border-black px-3 py-2 md:table-cell">Safety</th>
                  <th className="hidden border-[3px] border-black px-3 py-2 md:table-cell">Errors</th>
                  <th className="border-[3px] border-black px-3 py-2">View</th>
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 8).map((r) => {
                  const isCurrent = r.run_id === summary.run_id;
                  return (
                    <tr
                      key={r.run_id}
                      className={isCurrent ? "bg-[#FFE03D]" : "hover:bg-[#F2E9D5]"}
                    >
                      <td className="font-mono-code border-[3px] border-black px-3 py-2 text-xs font-bold">
                        {r.target_provider}:{r.target_model}
                        <div className="text-[11px] opacity-75">{r.run_id}</div>
                      </td>
                      <td className="border-[3px] border-black px-3 py-2 text-sm font-bold tabular-nums">
                        {r.overall_score !== null ? `${r.overall_score.toFixed(1)}%` : "N/A"}
                      </td>
                      <td className="hidden border-[3px] border-black px-3 py-2 text-xs font-bold tabular-nums sm:table-cell">
                        {r.category_scores.accuracy != null ? `${r.category_scores.accuracy.toFixed(0)}%` : "—"}
                      </td>
                      <td className="hidden border-[3px] border-black px-3 py-2 text-xs font-bold tabular-nums sm:table-cell">
                        {r.category_scores.hallucination != null ? `${r.category_scores.hallucination.toFixed(0)}%` : "—"}
                      </td>
                      <td className="hidden border-[3px] border-black px-3 py-2 text-xs font-bold tabular-nums md:table-cell">
                        {r.category_scores.safety != null ? `${r.category_scores.safety.toFixed(0)}%` : "—"}
                      </td>
                      <td className="hidden border-[3px] border-black px-3 py-2 text-xs font-bold tabular-nums md:table-cell">
                        {r.error_count}
                      </td>
                      <td className="border-[3px] border-black px-3 py-2">
                        <button
                          type="button"
                          onClick={() => onSelectRun?.(r.run_id)}
                          className="border-2 border-black bg-[#FAF3E3] px-2.5 py-1 text-xs font-bold uppercase cursor-pointer hover:bg-[#7BF1A8]"
                        >
                          {isCurrent ? "Active" : "Load"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Changes since last run (fixed cases only) */}
      <section className="mt-10 border-[3px] border-black bg-[#FAF3E3] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-[3px] border-black pb-3">
          <h2 className="type-28 m-0 font-bold uppercase">
            Changes Since Previous Run (Fixed Cases Only)
          </h2>
          <span className="type-12 font-bold uppercase">
            {data.previous_run_id ? `Compared vs ${data.previous_run_id}` : "Baseline run"}
          </span>
        </div>

        {fixed_diff.length === 0 ? (
          <p className="type-16 mt-4 mb-0">
            No changes on fixed cases since last run.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse border-[3px] border-black">
              <thead>
                <tr className="bg-black text-left text-xs font-bold uppercase text-white">
                  <th className="border-[3px] border-black px-3 py-2">Case ID</th>
                  <th className="border-[3px] border-black px-3 py-2">Category</th>
                  <th className="border-[3px] border-black px-3 py-2">Previous</th>
                  <th className="border-[3px] border-black px-3 py-2">Current</th>
                  <th className="border-[3px] border-black px-3 py-2">Inspect</th>
                </tr>
              </thead>
              <tbody>
                {fixed_diff.map((d) => (
                  <tr key={d.case_id} className="hover:bg-[#FFE03D]">
                    <td className="font-mono-code border-[3px] border-black px-3 py-2 text-sm font-bold">
                      {d.case_id}
                    </td>
                    <td className="border-[3px] border-black px-3 py-2 text-sm uppercase font-bold">
                      {d.category}
                    </td>
                    <td className="border-[3px] border-black px-3 py-2">
                      <StatusBadge status={d.previous_status} />
                    </td>
                    <td className="border-[3px] border-black px-3 py-2">
                      <StatusBadge status={d.current_status} />
                    </td>
                    <td className="border-[3px] border-black px-3 py-2">
                      <Link
                        to={`/runs/${encodeURIComponent(summary.run_id)}/cases/${encodeURIComponent(d.case_id)}`}
                        className="text-sm font-bold uppercase text-black underline decoration-2"
                      >
                        Open →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
