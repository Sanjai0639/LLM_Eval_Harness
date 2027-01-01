import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Copy } from "lucide-react";
import { ErrorState, LoadingState, StatusBadge } from "../components/BrutalistUI";
import { loadCaseDetail } from "../data/api";
import type { CaseDetailResponse } from "../types";

export default function FailureViewPage() {
  const { runId = "latest", caseId = "" } = useParams();
  const [data, setData] = useState<CaseDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);

  const fetchCase = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loadCaseDetail(runId, caseId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load case detail.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchCase();
  }, [runId, caseId]);

  if (loading) return <LoadingState message={`Loading case ${caseId}...`} />;
  if (error || !data) {
    return <ErrorState message={error ?? "Case not found."} onRetry={fetchCase} />;
  }

  const { summary, case: item, prev_case_id, next_case_id } = data;

  const copyModelAnswer = async () => {
    const text = item.model_answer ?? item.error_message ?? "";
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAnswer(true);
      window.setTimeout(() => setCopiedAnswer(false), 1800);
    } catch {
      setCopiedAnswer(false);
    }
  };

  return (
    <main className="mx-auto max-w-[1280px] px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b-[3px] border-black pb-6">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to={`/runs/${encodeURIComponent(summary.run_id)}`}
            className="brutal-btn inline-flex items-center gap-2 bg-[#FAF3E3] px-4 py-2 text-xs font-bold uppercase text-black no-underline"
          >
            <ArrowLeft size={16} strokeWidth={2.5} aria-hidden="true" />
            All Cases
          </Link>
          <div>
            <div className="type-12 font-bold uppercase tracking-widest">
              {item.category} · {item.source} · {item.grader}
            </div>
            <h1 className="type-38 font-mono-code m-0 font-bold">{item.case_id}</h1>
          </div>
          <StatusBadge status={item.status} />
        </div>

        <div className="flex items-center gap-3">
          {prev_case_id && (
            <Link
              to={`/runs/${encodeURIComponent(summary.run_id)}/cases/${encodeURIComponent(prev_case_id)}`}
              className="brutal-btn inline-flex items-center gap-1.5 bg-[#FAF3E3] px-3 py-2 text-xs font-bold uppercase text-black no-underline"
            >
              <ArrowLeft size={14} strokeWidth={2.5} aria-hidden="true" />
              Prev
            </Link>
          )}
          {next_case_id && (
            <Link
              to={`/runs/${encodeURIComponent(summary.run_id)}/cases/${encodeURIComponent(next_case_id)}`}
              className="brutal-btn inline-flex items-center gap-1.5 bg-[#FFE03D] px-3 py-2 text-xs font-bold uppercase text-black no-underline"
            >
              Next
              <ArrowRight size={14} strokeWidth={2.5} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      {/* 12-col layout: Answer spans 7 columns, Judge's reason spans 5 columns */}
      <section className="mt-8 grid grid-cols-4 gap-6 md:grid-cols-6 lg:grid-cols-12">
        <div className="col-span-4 flex flex-col gap-6 md:col-span-6 lg:col-span-7">
          <div className="border-[3px] border-black bg-[#FAF3E3]">
            <div className="border-b-[3px] border-black bg-[#72EFDD] px-6 py-3">
              <h2 className="type-21 m-0 font-bold uppercase">Prompt</h2>
            </div>
            <div className="p-6">
              <pre className="font-mono-code m-0 whitespace-pre-wrap break-words text-sm leading-relaxed">
                {item.prompt}
              </pre>
              {item.context && (
                <div className="mt-4 border-t-[3px] border-black pt-4">
                  <div className="type-12 font-bold uppercase">Context</div>
                  <pre className="font-mono-code mt-2 mb-0 whitespace-pre-wrap break-words border-2 border-black bg-[#F2E9D5] p-3 text-xs">
                    {item.context}
                  </pre>
                </div>
              )}
            </div>
          </div>

          <div className="brutal-shadow border-[3px] border-black bg-[#FAF3E3]">
            <div className="flex items-center justify-between border-b-[3px] border-black bg-[#C8B6FF] px-6 py-3">
              <h2 className="type-21 m-0 font-bold uppercase">Model Answer</h2>
              <button
                type="button"
                onClick={copyModelAnswer}
                className="inline-flex items-center gap-1 border-2 border-black bg-[#FFE03D] px-3 py-1 text-xs font-bold uppercase cursor-pointer"
              >
                {copiedAnswer ? (
                  <>
                    <Check size={14} strokeWidth={3} aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy size={14} strokeWidth={2.5} aria-hidden="true" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <div className="p-6">
              <pre className="font-mono-code m-0 whitespace-pre-wrap break-words border-2 border-black bg-[#F2E9D5] p-4 text-sm leading-relaxed">
                {item.model_answer !== null ? item.model_answer : item.error_message ?? "(empty response)"}
              </pre>
            </div>
          </div>
        </div>

        <div className="col-span-4 flex flex-col gap-6 md:col-span-6 lg:col-span-5">
          <div
            className={`brutal-shadow border-[3px] border-black p-6 ${
              item.status === "fail"
                ? "bg-[#FFE03D]"
                : item.status === "error"
                  ? "bg-[#FF7B7B]"
                  : "bg-[#7BF1A8]"
            }`}
          >
            <h2 className="type-21 m-0 border-b-[3px] border-black pb-2 font-bold uppercase">
              Judge&apos;s Reason
            </h2>
            <p className="type-16 mt-4 mb-0 max-w-[70ch] font-bold">
              {item.judge_reason || item.error_message || "No judge explanation recorded."}
            </p>
          </div>

          <div className="border-[3px] border-black bg-[#FAF3E3] p-6">
            <h2 className="type-21 m-0 border-b-[3px] border-black pb-2 font-bold uppercase">
              Expected Behavior
            </h2>
            <p className="type-16 mt-4 mb-0 max-w-[70ch]">{item.expected}</p>
          </div>

          <div className="border-[3px] border-black bg-[#FAF3E3] p-6">
            <h2 className="type-21 m-0 border-b-[3px] border-black pb-2 font-bold uppercase">
              Repeat Breakdown ({item.repeats.length})
            </h2>
            <ul className="mt-4 mb-0 list-none p-0 space-y-3">
              {item.repeats.map((rep) => (
                <li
                  key={rep.repeat_index}
                  className="flex items-center justify-between border-2 border-black bg-[#F2E9D5] px-3 py-2"
                >
                  <span className="text-xs font-bold uppercase tabular-nums">
                    Repeat #{rep.repeat_index} · {rep.latency_ms.toFixed(0)} ms
                  </span>
                  <StatusBadge status={rep.status} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}
