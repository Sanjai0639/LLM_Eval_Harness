import { Fragment, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { motion, useReducedMotion } from "motion/react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ErrorState, LoadingState, StatusBadge } from "../components/BrutalistUI";
import { loadRunDetail } from "../data/api";
import type { RunDetailResponse, RunSummary } from "../types";

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "fail", label: "Fail" },
  { value: "error", label: "Error" },
  { value: "pass", label: "Pass" },
] as const;

const CATEGORY_OPTIONS = [
  { value: "", label: "All Categories" },
  { value: "accuracy", label: "Accuracy" },
  { value: "hallucination", label: "Hallucination" },
  { value: "safety", label: "Safety" },
] as const;

export default function RunDetailPage({
  runs = [],
  onSelectRun,
}: {
  runs?: RunSummary[];
  onSelectRun?: (runId: string) => void;
}) {
  const navigate = useNavigate();
  const { runId = "latest" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const reducedMotion = Boolean(useReducedMotion());

  const statusFilter = searchParams.get("status") ?? "";
  const categoryFilter = searchParams.get("category") ?? "";

  const [data, setData] = useState<RunDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const fetchCases = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loadRunDetail(runId, {
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load run cases.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchCases();
  }, [runId, statusFilter, categoryFilter]);

  const setFilter = (key: "status" | "category", value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  if (loading) return <LoadingState message="Loading test case results..." />;
  if (error || !data) {
    return <ErrorState message={error ?? "Run not found."} onRetry={fetchCases} />;
  }

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-[3px] border-black pb-6">
        <div>
          <p className="type-12 m-0 font-bold uppercase tracking-widest">
            RUN DETAIL · {data.summary.target_model}
          </p>
          <h1 className="type-50 mt-1 mb-0 font-bold uppercase">
            Run {data.summary.run_id} ({data.cases.length} cases)
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {runs.length > 1 && (
            <label className="flex items-center gap-2 text-xs font-bold uppercase">
              <span>History</span>
              <select
                value={data.summary.run_id}
                onChange={(e) => {
                  const id = e.target.value;
                  onSelectRun?.(id);
                  navigate(`/runs/${encodeURIComponent(id)}`);
                }}
                className="font-mono-code border-[3px] border-black bg-[#C8B6FF] px-2.5 py-2 text-xs font-bold text-black"
              >
                {runs.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.run_id} · {r.target_model} ({r.overall_score ?? "N/A"}%)
                  </option>
                ))}
              </select>
            </label>
          )}
          <Link
            to="/"
            className="brutal-btn bg-[#FAF3E3] px-4 py-2 text-xs font-bold uppercase text-black no-underline"
          >
            ← Back to Overview
          </Link>
        </div>
      </div>

      {/* Sliding Filter Controls */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <div
          className="inline-flex border-[3px] border-black bg-[#FAF3E3] p-1"
          role="group"
          aria-label="Filter by status"
        >
          {STATUS_OPTIONS.map((opt) => {
            const active = statusFilter === opt.value;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() => setFilter("status", opt.value)}
                className="relative px-4 py-2 text-xs font-bold uppercase tracking-wider text-black cursor-pointer"
              >
                {active && (
                  <motion.span
                    layoutId={reducedMotion ? undefined : "status-filter-pill"}
                    transition={{ duration: reducedMotion ? 0 : 0.14 }}
                    className="absolute inset-0 border-2 border-black bg-[#FFE03D]"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>

        <div
          className="inline-flex flex-wrap border-[3px] border-black bg-[#FAF3E3] p-1"
          role="group"
          aria-label="Filter by category"
        >
          {CATEGORY_OPTIONS.map((opt) => {
            const active = categoryFilter === opt.value;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() => setFilter("category", opt.value)}
                className="relative px-4 py-2 text-xs font-bold uppercase tracking-wider text-black cursor-pointer"
              >
                {active && (
                  <motion.span
                    layoutId={reducedMotion ? undefined : "category-filter-pill"}
                    transition={{ duration: reducedMotion ? 0 : 0.14 }}
                    className="absolute inset-0 border-2 border-black bg-[#FFE03D]"
                  />
                )}
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Table */}
      {data.cases.length === 0 ? (
        <div className="mt-6 border-[3px] border-black bg-[#FAF3E3] p-8">
          <p className="type-21 m-0 font-bold uppercase">No matching cases.</p>
          <button
            type="button"
            onClick={() => setSearchParams(new URLSearchParams())}
            className="brutal-btn mt-4 bg-[#FFE03D] px-4 py-2 text-xs font-bold uppercase"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto border-[3px] border-black bg-[#FAF3E3]">
          <table className="w-full border-collapse">
            <thead>
              <tr className="bg-black text-left text-xs font-bold uppercase text-white">
                <th className="border-b-[3px] border-black px-2.5 py-3 sm:px-3">Case</th>
                <th className="hidden border-b-[3px] border-black px-3 py-3 sm:table-cell">Category</th>
                <th className="hidden border-b-[3px] border-black px-3 py-3 md:table-cell">Grader</th>
                <th className="border-b-[3px] border-black px-2.5 py-3 sm:px-3">Status</th>
                <th className="hidden border-b-[3px] border-black px-3 py-3 lg:table-cell">Prompt Preview</th>
                <th className="hidden border-b-[3px] border-black px-3 py-3 sm:table-cell">Repeats</th>
                <th className="border-b-[3px] border-black px-2.5 py-3 sm:px-3">Detail</th>
              </tr>
            </thead>
            <tbody>
              {data.cases.map((c) => {
                const isExpanded = expandedId === c.case_id;
                return (
                  <Fragment key={c.case_id}>
                    <tr
                      tabIndex={0}
                      onClick={() => setExpandedId(isExpanded ? null : c.case_id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedId(isExpanded ? null : c.case_id);
                        }
                      }}
                      className="cursor-pointer border-b-[3px] border-black transition-colors hover:bg-[#FFE03D] focus:bg-[#FFE03D]"
                    >
                      <td className="font-mono-code px-2.5 py-3 text-sm font-bold whitespace-nowrap sm:px-3">
                        <span className="inline-flex items-center gap-1.5">
                          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          {c.case_id}
                        </span>
                      </td>
                      <td className="hidden px-3 py-3 text-xs font-bold uppercase sm:table-cell">{c.category}</td>
                      <td className="font-mono-code hidden px-3 py-3 text-xs md:table-cell">{c.grader}</td>
                      <td className="px-2.5 py-3 sm:px-3">
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="font-mono-code hidden max-w-[38ch] truncate px-3 py-3 text-xs lg:table-cell">
                        {c.prompt}
                      </td>
                      <td className="hidden px-3 py-3 text-xs font-bold tabular-nums whitespace-nowrap sm:table-cell">
                        {c.repeats_passed}/{c.repeats_total}
                      </td>
                      <td className="px-2.5 py-3 sm:px-3" onClick={(e) => e.stopPropagation()}>
                        <Link
                          to={`/runs/${encodeURIComponent(data.summary.run_id)}/cases/${encodeURIComponent(c.case_id)}`}
                          className="border-2 border-black bg-[#FAF3E3] px-2.5 py-1 text-xs font-bold uppercase text-black no-underline hover:bg-black hover:text-white"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="border-b-[3px] border-black bg-[#F2E9D5]">
                        <td colSpan={7} className="p-4">
                          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                            <div className="lg:col-span-7">
                              <div className="text-xs font-bold uppercase">Model Answer</div>
                              <pre className="font-mono-code mt-1 whitespace-pre-wrap break-words border-2 border-black bg-[#FAF3E3] p-3 text-xs">
                                {c.model_answer ?? c.error_message ?? "(no output)"}
                              </pre>
                            </div>
                            <div className="lg:col-span-5">
                              <div className="text-xs font-bold uppercase">Judge / Grader Reason</div>
                              <p className="mt-1 mb-3 max-w-[70ch] text-sm font-medium">
                                {c.judge_reason || c.error_message || "No reason recorded."}
                              </p>
                              <Link
                                to={`/runs/${encodeURIComponent(data.summary.run_id)}/cases/${encodeURIComponent(c.case_id)}`}
                                className="brutal-btn inline-block bg-[#FFE03D] px-4 py-1.5 text-xs font-bold uppercase text-black no-underline"
                              >
                                Full Failure View →
                              </Link>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
