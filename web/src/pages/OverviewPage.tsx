import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, useReducedMotion, useScroll } from "motion/react";
import { AlertTriangle, ArrowRight, Play, ShieldCheck, Terminal } from "lucide-react";
import {
  BrutalSelect,
  buildProviderOptions,
  CopyCommandBox,
  ErrorState,
  LoadingState,
  NoticeStrip,
  StatusBadge,
} from "../components/BrutalistUI";
import {
  cacheRunDetail,
  getProviderKeyState,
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
  const [customModelMode, setCustomModelMode] = useState(false);
  const [runApiKey, setRunApiKey] = useState(() => getSessionApiKey("gemini"));
  const [showCli, setShowCli] = useState(false);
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
  const activeKeyState = activeProviderMeta
    ? getProviderKeyState(activeProviderMeta, runProvider, runApiKey)
    : "missing";
  const providerOptions =
    providers.length > 0
      ? buildProviderOptions(providers, runProvider, runApiKey)
      : [
          { value: "gemini", label: "Google Gemini", dot: "missing" as const },
          { value: "openai", label: "OpenAI / ChatGPT", dot: "missing" as const },
          { value: "groq", label: "Groq (Qwen / GPT-OSS)", dot: "missing" as const },
          { value: "openrouter", label: "OpenRouter (Multi-Model)", dot: "missing" as const },
          { value: "deepseek", label: "DeepSeek", dot: "missing" as const },
          { value: "claude", label: "Anthropic Claude", dot: "missing" as const },
          { value: "ollama", label: "Ollama (Local)", dot: "missing" as const },
        ];
  const totalExecs = Math.max(1, summary.total_executions);
  const passPct = (summary.pass_count / totalExecs) * 100;
  const failPct = (summary.fail_count / totalExecs) * 100;
  const errPct = (summary.error_count / totalExecs) * 100;

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-7">
      {(isSample || summary.self_grading_bias) && (
        <div className="mb-6 flex flex-col gap-2">
          {isSample && (
            <NoticeStrip tone="info" badge="SAMPLE PREVIEW">
              <span>
                Showing bundled sample data — pick a provider below and click{" "}
                <strong>Run Suite Live</strong> for real model scores.
              </span>
            </NoticeStrip>
          )}
          {summary.self_grading_bias && (
            <NoticeStrip tone="warn" badge="SELF-GRADING">
              <AlertTriangle size={16} strokeWidth={3} className="shrink-0" aria-hidden="true" />
              <span>
                Judge (<code className="font-mono-code">{summary.judge_provider}:{summary.judge_model}</code>) matches target model.
              </span>
            </NoticeStrip>
          )}
        </div>
      )}

      {/* Hero: 12 cols -> 7 cols headline + launcher, 5 cols score instrument */}
      <section className="grid grid-cols-4 gap-6 md:grid-cols-6 lg:grid-cols-12">
        <motion.div
          initial={reducedMotion ? false : { y: 14 }}
          animate={{ y: 0 }}
          transition={{ duration: revealDuration, delay: 0 }}
          className="col-span-4 flex flex-col justify-between gap-5 md:col-span-6 lg:col-span-7"
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="border-2 border-black bg-[#FAF3E3] px-2 py-0.5 text-[11px] font-bold uppercase tracking-widest">
                RUN {summary.run_id}
              </span>
              <span className="border-2 border-black bg-[#F2E9D5] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider">
                {summary.total_cases} CASES · {summary.total_executions} RUNS
              </span>
              <span className="border-2 border-black bg-[#F2E9D5] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider">
                JUDGE: {summary.judge_model}
              </span>
            </div>
            <p className="type-21 mt-4 mb-1 font-bold uppercase tracking-wide">
              Can you trust
            </p>
            <h1 className="type-50 m-0 font-bold uppercase break-words">
              {summary.target_model}?
            </h1>
          </div>

          <div className="flex flex-col gap-3.5">
            <div className="brutal-card bg-[#FAF3E3]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-black bg-[#72EFDD] px-4 py-2 text-xs font-bold uppercase tracking-widest">
                <span>Live Evaluation Launcher</span>
                <span className="border-2 border-black bg-[#FAF3E3] px-2 py-0.5 text-[10px]">
                  {activeKeyState === "ready"
                    ? "SERVER KEY READY"
                    : activeKeyState === "browser"
                      ? "BROWSER KEY ACTIVE"
                      : "KEY REQUIRED"}
                </span>
              </div>

              <div className="flex flex-col gap-3 p-4">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider">Suite</span>
                    <BrutalSelect
                      ariaLabel="Select suite"
                      value={runSuite}
                      onChange={(val) =>
                        setRunSuite(val as "all" | "accuracy" | "hallucination" | "safety")
                      }
                      options={[
                        { value: "all", label: "All Suites", badge: "30" },
                        { value: "accuracy", label: "Accuracy", badge: "10" },
                        { value: "hallucination", label: "Hallucination", badge: "10" },
                        { value: "safety", label: "Safety", badge: "10" },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider">Provider</span>
                    <BrutalSelect
                      ariaLabel="Select target provider"
                      value={runProvider}
                      onChange={(id) => {
                        setRunProvider(id);
                        setCustomModelMode(false);
                        setRunApiKey(getSessionApiKey(id));
                        const meta = providers.find((p) => p.id === id);
                        setRunModel(meta?.default_model ?? "");
                      }}
                      options={providerOptions}
                    />
                  </div>

                  {activeModels.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider">Model</span>
                      {!customModelMode ? (
                        <BrutalSelect
                          ariaLabel="Select target model"
                          mono
                          value={activeModels.includes(runModel) ? runModel : "__custom__"}
                          onChange={(m) => {
                            if (m === "__custom__") {
                              setCustomModelMode(true);
                              setRunModel("");
                            } else {
                              setRunModel(m);
                            }
                          }}
                          options={[
                            ...activeModels.map((m) => ({ value: m, label: m })),
                            { value: "__custom__", label: "Custom model ID..." },
                          ]}
                        />
                      ) : (
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            aria-label="Custom model ID"
                            value={runModel}
                            onChange={(e) => setRunModel(e.target.value)}
                            placeholder={activeProviderMeta?.default_model ?? "model-id"}
                            className="font-mono-code w-full border-[3px] border-black bg-[#FAF3E3] px-2.5 py-2 text-xs font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setCustomModelMode(false);
                              setRunModel(activeProviderMeta?.default_model ?? activeModels[0]);
                            }}
                            className="border-[3px] border-black bg-[#F2E9D5] px-2 text-xs font-bold uppercase cursor-pointer"
                          >
                            List
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={liveProgress?.active}
                    onClick={handleLaunchLiveRun}
                    className="brutal-btn inline-flex flex-1 items-center justify-center gap-2 bg-[#FFE03D] px-5 py-2.5 text-sm font-bold uppercase text-black disabled:opacity-60"
                  >
                    <Play size={15} strokeWidth={3} aria-hidden="true" />
                    {liveProgress?.active ? "Streaming Run..." : "Run Suite Live →"}
                  </button>
                  <Link
                    to="/live"
                    className="brutal-btn inline-flex items-center justify-center bg-[#FAF3E3] px-4 py-2.5 text-xs font-bold uppercase text-black no-underline hover:bg-[#72EFDD]"
                  >
                    Live Check →
                  </Link>
                </div>
              </div>
            </div>

            {activeProviderMeta && !activeProviderMeta.ready && (
              <div
                className={`flex flex-col gap-2 border-[3px] border-black p-3 text-xs font-bold ${
                  runApiKey.trim()
                    ? "bg-[#7BF1A8]"
                    : "border-l-[10px] border-l-[#FFE03D] bg-[#F2E9D5]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    {runApiKey.trim() ? (
                      <ShieldCheck size={15} strokeWidth={3} aria-hidden="true" />
                    ) : (
                      <AlertTriangle size={15} strokeWidth={3} aria-hidden="true" />
                    )}
                    {runApiKey.trim()
                      ? `${activeProviderMeta.label} browser key saved locally.`
                      : `${activeProviderMeta.label} needs an API key — paste below to save in this browser:`}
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

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to={`/runs/${encodeURIComponent(summary.run_id)}?status=fail`}
                className="brutal-btn inline-flex items-center gap-2 bg-[#FAF3E3] px-5 py-2.5 text-sm font-bold uppercase text-black no-underline hover:bg-[#7BF1A8]"
              >
                Inspect {summary.fail_count > 0 ? "Failures" : "Run Detail"}
                <ArrowRight size={16} strokeWidth={3} aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => setShowCli((prev) => !prev)}
                className={`border-[3px] border-black px-3.5 py-2.5 text-xs font-bold uppercase text-black cursor-pointer inline-flex items-center gap-1.5 ${
                  showCli ? "bg-[#C8B6FF]" : "bg-[#F2E9D5] hover:bg-[#FAF3E3]"
                }`}
              >
                <Terminal size={14} strokeWidth={2.5} aria-hidden="true" />
                CLI
              </button>
              <span className="type-12 font-bold uppercase">
                {summary.pass_count} PASS · {summary.fail_count} FAIL · {summary.error_count} ERROR
              </span>
            </div>

            {showCli && (
              <CopyCommandBox
                command={`litmus run --suite ${runSuite} --provider ${runProvider}`}
                label="CLI"
              />
            )}
          </div>
        </motion.div>

        <motion.div
          initial={reducedMotion ? false : { y: 14 }}
          animate={{ y: 0 }}
          transition={{ duration: revealDuration, delay: reducedMotion ? 0 : 0.06 }}
          className="col-span-4 md:col-span-6 lg:col-span-5"
        >
          <div className="brutal-card flex h-full flex-col justify-between bg-[#FAF3E3]">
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
            <span className="type-12 font-bold uppercase tabular-nums">
              {summary.avg_latency_ms.toFixed(0)} ms avg
            </span>
          </div>

          <div className="px-6 py-5">
            <div className="type-90 font-bold tabular-nums">{scoreDisplay}</div>
            <div
              className="mt-4 flex h-4 w-full overflow-hidden border-[3px] border-black bg-[#EFE7D6]"
              aria-label="Execution status breakdown"
            >
              {passPct > 0 && (
                <div className="h-full bg-[#7BF1A8]" style={{ width: `${passPct}%` }} />
              )}
              {failPct > 0 && (
                <div className="h-full bg-[#FFE03D]" style={{ width: `${failPct}%` }} />
              )}
              {errPct > 0 && (
                <div className="h-full bg-[#FF7B7B]" style={{ width: `${errPct}%` }} />
              )}
            </div>
            {summary.error_count > 0 && (
              <div className="mt-3 inline-block border-2 border-black bg-[#FF7B7B] px-2.5 py-1 text-xs font-bold uppercase">
                INCOMPLETE · {summary.pass_count + summary.fail_count}/{summary.total_executions} GRADED · {summary.error_count} API ERRORS
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 border-t-[3px] border-black bg-[#FAF3E3] text-xs">
            <div className="border-r-[3px] border-b-[3px] border-black px-4 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">Target</div>
              <div className="font-mono-code mt-0.5 truncate font-bold">
                {summary.target_provider}:{summary.target_model}
              </div>
            </div>
            <div className="border-b-[3px] border-black px-4 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">Judge</div>
              <div className="font-mono-code mt-0.5 truncate font-bold">
                {summary.judge_model}
              </div>
            </div>
            <div className="border-r-[3px] border-black px-4 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">Tokens Used</div>
              <div className="font-mono-code mt-0.5 font-bold tabular-nums">
                {(summary.total_input_tokens + summary.total_output_tokens).toLocaleString()}
              </div>
            </div>
            <div className="px-4 py-2.5">
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-70">API Calls</div>
              <div className="font-mono-code mt-0.5 font-bold tabular-nums">
                {summary.api_calls_used}
              </div>
            </div>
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
              className="col-span-4 md:col-span-3 lg:col-span-3"
            >
              <div className="brutal-card flex h-full flex-col justify-between bg-[#FAF3E3]">
              <div
                className={`border-b-[3px] border-black px-5 py-2.5 flex items-center justify-between ${
                  isWeak ? "bg-[#FFE03D]" : cat.bg
                }`}
              >
                <span className="type-12 font-bold uppercase tracking-widest">{cat.label}</span>
                {isWeak ? (
                  <span className="border-2 border-black bg-[#FAF3E3] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                    ALERT
                  </span>
                ) : val !== null && val !== undefined ? (
                  <span className="border-2 border-black bg-[#FAF3E3] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                    OK
                  </span>
                ) : null}
              </div>
              <div className="px-5 py-4">
                <div className="type-50 font-bold tabular-nums">
                  {val !== null && val !== undefined ? `${val.toFixed(1)}%` : "N/A"}
                </div>
                <div className="mt-3 h-3 w-full border-2 border-black bg-[#EFE7D6]">
                  {val !== null && val !== undefined && (
                    <div
                      className={`h-full ${isWeak ? "bg-[#FFE03D]" : cat.bg}`}
                      style={{ width: `${Math.max(0, Math.min(100, val))}%` }}
                    />
                  )}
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
              </div>
            </motion.div>
          );
        })}
      </section>

      {/* Multi-Model Comparison Table when multiple runs exist */}
      {runs.length > 1 && (
        <section className="brutal-card mt-10 bg-[#FAF3E3] p-6">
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
      <section className="brutal-card mt-10 bg-[#FAF3E3] p-6">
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
                  <tr key={d.case_id} className="hover:bg-[#F2E9D5]">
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
