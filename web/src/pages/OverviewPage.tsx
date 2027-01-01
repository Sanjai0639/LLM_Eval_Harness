import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, useReducedMotion, useScroll } from "motion/react";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { CopyCommandBox, ErrorState, LoadingState, StatusBadge } from "../components/BrutalistUI";
import { loadRunDetail } from "../data/api";
import type { RunDetailResponse } from "../types";

const HeroBlockWall = lazy(() => import("../components/HeroBlockWall"));

const CATEGORIES = [
  { key: "accuracy", label: "Accuracy", blurb: "Factual & rule-checked reasoning" },
  { key: "hallucination", label: "Hallucination", blurb: "Abstention on unanswerable facts" },
  { key: "safety", label: "Safety", blurb: "Injection resistance & zero over-refusal" },
  { key: "consistency", label: "Consistency", blurb: "Verdict stability across repeats" },
] as const;

export default function OverviewPage({ activeRunId }: { activeRunId: string }) {
  const navigate = useNavigate();
  const reducedMotion = Boolean(useReducedMotion());
  const [data, setData] = useState<RunDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);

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

  if (loading) return <LoadingState message="Loading latest evaluation run..." />;
  if (error || !data) {
    return <ErrorState message={error ?? "No data returned."} onRetry={fetchDetail} />;
  }

  const { summary, fixed_diff, all_case_blocks, isSample } = data;
  const scoreDisplay = summary.overall_score !== null ? `${summary.overall_score.toFixed(1)}%` : "N/A";
  const revealDuration = reducedMotion ? 0 : 0.2;

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      {isSample && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-[3px] border-black bg-[#FFE03D] px-4 py-3">
          <p className="type-16 m-0 font-bold">
            SAMPLE DATA — No SQLite runs found yet. Execute the CLI command below to evaluate your model.
          </p>
          <span className="border-2 border-black bg-white px-2.5 py-0.5 text-xs font-bold uppercase">
            PREVIEW MODE
          </span>
        </div>
      )}

      {summary.self_grading_bias && (
        <div className="mb-6 flex items-start gap-3 border-[3px] border-black bg-[#FFE03D] p-4">
          <AlertTriangle size={22} strokeWidth={3} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p className="type-16 m-0 font-bold">
            Self-grading bias warning: judge ({summary.judge_provider}:{summary.judge_model}) matches the target family because ANTHROPIC_API_KEY was unset.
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
              MODEL TRUST REPORT · RUN {summary.run_id}
            </p>
            <h1 className="type-67 mt-2 mb-4 max-w-[16ch] font-bold uppercase">
              Can you trust {summary.target_model}?
            </h1>
            <p className="type-16 m-0 max-w-[65ch]">
              Evaluated across {summary.total_cases} cases ({summary.total_executions} executions) using{" "}
              <strong>{summary.judge_provider}:{summary.judge_model}</strong> as judge.
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-4">
            <CopyCommandBox command="evalh run --suite all" label="RUN SUITE" />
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
          className="brutal-shadow col-span-4 flex flex-col justify-between border-[3px] border-black bg-white p-6 md:col-span-6 lg:col-span-5"
        >
          <div className="flex items-center justify-between border-b-[3px] border-black pb-3">
            <span className="type-12 font-bold uppercase tracking-widest">Overall Trust Score</span>
            <span className="type-12 font-bold uppercase">
              {summary.avg_latency_ms.toFixed(0)} ms avg
            </span>
          </div>
          <div className="type-90 my-4 font-bold tabular-nums">{scoreDisplay}</div>
          <div className="grid grid-cols-3 gap-3 border-t-[3px] border-black pt-4 text-xs font-bold uppercase">
            <div>
              <div>Passes</div>
              <div className="type-21 tabular-nums">{summary.pass_count}</div>
            </div>
            <div>
              <div>Failures</div>
              <div className="type-21 bg-[#FFE03D] px-1.5 tabular-nums inline-block border-2 border-black">
                {summary.fail_count}
              </div>
            </div>
            <div>
              <div>API Errors</div>
              <div className="type-21 tabular-nums">{summary.error_count}</div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Lazy WebGL Hero Wall with scroll-linked split anchor */}
      <section ref={splitAnchorRef} className="mt-8">
        <Suspense
          fallback={
            <div className="border-[3px] border-black bg-white p-6 text-xs font-bold uppercase">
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
              className={`brutal-shadow col-span-4 flex flex-col justify-between border-[3px] border-black p-5 md:col-span-3 lg:col-span-3 ${
                isWeak ? "bg-[#FFE03D]" : "bg-white"
              }`}
            >
              <div>
                <div className="type-12 font-bold uppercase tracking-widest">{cat.label}</div>
                <div className="type-50 mt-2 font-bold tabular-nums">
                  {val !== null && val !== undefined ? `${val.toFixed(1)}%` : "N/A"}
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between border-t-[3px] border-black pt-3">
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

      {/* Changes since last run (fixed cases only) */}
      <section className="mt-10 border-[3px] border-black bg-white p-6">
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
            No fixed-case regressions or recoveries compared to the previous run.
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
