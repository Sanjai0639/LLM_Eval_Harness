import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AlertTriangle, Check, Copy, RefreshCw, X } from "lucide-react";
import type { ResultStatus } from "../types";

export function StatusBadge({ status }: { status: ResultStatus }) {
  if (status === "pass") {
    return (
      <span className="inline-flex items-center gap-1.5 border-[3px] border-black bg-[#7BF1A8] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-black">
        <Check size={14} strokeWidth={3} aria-hidden="true" />
        PASS
      </span>
    );
  }
  if (status === "fail") {
    return (
      <span className="inline-flex items-center gap-1.5 border-[3px] border-black bg-[#FFE03D] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-black">
        <X size={14} strokeWidth={3} aria-hidden="true" />
        FAIL
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 border-[3px] border-black bg-[#FF7B7B] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-black">
      <AlertTriangle size={14} strokeWidth={3} aria-hidden="true" />
      ERROR
    </span>
  );
}

export function CopyCommandBox({
  command = "litmus run --suite all",
  label = "CLI",
}: {
  command?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col border-[3px] border-black bg-[#FAF3E3] sm:flex-row sm:items-stretch">
      <div className="flex items-center justify-between border-b-[3px] border-black bg-black px-3 py-2 text-xs font-bold uppercase tracking-wider text-white sm:border-b-0 sm:border-r-[3px]">
        <span>{label}</span>
      </div>
      <code className="font-mono-code flex-1 px-3 py-2.5 text-sm text-black whitespace-nowrap overflow-x-auto">
        {command}
      </code>
      <button
        type="button"
        onClick={handleCopy}
        className="brutal-btn flex items-center justify-center gap-1.5 border-0 border-t-[3px] border-black bg-[#FFE03D] px-4 py-2 text-xs font-bold uppercase tracking-wider text-black shadow-none hover:shadow-none active:translate-x-[2px] active:translate-y-[2px] sm:border-t-0 sm:border-l-[3px]"
      >
        {copied ? (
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
  );
}

export function HeaderBar({
  activeRunId,
  isSample,
}: {
  activeRunId: string;
  isSample?: boolean;
}) {
  const location = useLocation();
  const isRunDetail = location.pathname.startsWith("/runs");
  const isLiveCheck = location.pathname.startsWith("/live");

  return (
    <header className="border-b-[3px] border-black bg-[#FAF3E3]">
      <div className="h-2 w-full border-b-[3px] border-black bg-[#FFE03D]" />
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="border-[3px] border-black bg-[#7BF1A8] px-3 py-0.5 text-2xl font-bold uppercase tracking-wider text-black no-underline hover:bg-[#FFE03D]"
          >
            LITMUS
          </Link>
          <span className="text-xs font-bold uppercase tracking-wider">
            LLM Eval Harness
          </span>
          {isSample && (
            <span className="border-[3px] border-black bg-[#FFE03D] px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider text-black">
              SAMPLE
            </span>
          )}
        </div>

        <nav className="flex flex-wrap items-center gap-3" aria-label="Primary">
          <Link
            to="/"
            className={`border-[3px] border-black px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider no-underline ${
              !isRunDetail && !isLiveCheck
                ? "bg-[#FFE03D] text-black brutal-shadow"
                : "bg-[#FAF3E3] text-black hover:bg-[#72EFDD]"
            }`}
          >
            Overview
          </Link>
          <Link
            to="/live"
            className={`border-[3px] border-black px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider no-underline ${
              isLiveCheck
                ? "bg-[#72EFDD] text-black brutal-shadow"
                : "bg-[#FAF3E3] text-black hover:bg-[#72EFDD]"
            }`}
          >
            Live Check
          </Link>
          <Link
            to={`/runs/${encodeURIComponent(activeRunId)}`}
            className={`border-[3px] border-black px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider no-underline ${
              isRunDetail
                ? "bg-[#C8B6FF] text-black brutal-shadow"
                : "bg-[#FAF3E3] text-black hover:bg-[#C8B6FF]"
            }`}
          >
            Run Detail
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function LoadingState({ message = "Loading..." }: { message?: string }) {
  return (
    <div className="mx-auto max-w-[1280px] px-6 py-16">
      <div className="brutal-shadow border-[3px] border-black bg-[#FAF3E3] p-8">
        <p className="type-28 font-bold uppercase">{message}</p>
        <div className="mt-4 h-4 w-48 border-[3px] border-black bg-[#FFE03D]" />
      </div>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="mx-auto max-w-[1280px] px-6 py-16">
      <div className="brutal-shadow border-[3px] border-black bg-[#FFE03D] p-8">
        <div className="flex items-center gap-3">
          <AlertTriangle size={28} strokeWidth={3} aria-hidden="true" />
          <h1 className="type-38 m-0 font-bold uppercase">API Read Error</h1>
        </div>
        <p className="type-16 mt-4 max-w-[70ch] font-medium">{message}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="brutal-btn mt-6 inline-flex items-center gap-2 bg-[#FAF3E3] px-5 py-2.5 text-sm font-bold uppercase"
          >
            <RefreshCw size={16} strokeWidth={2.5} aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
}
