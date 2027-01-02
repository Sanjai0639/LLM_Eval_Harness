import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { AlertTriangle, Check, ChevronDown, Copy, RefreshCw, X } from "lucide-react";
import { getProviderKeyState } from "../data/api";
import type { ProviderInfo, ResultStatus } from "../types";

export type SelectDotState = "ready" | "browser" | "missing";

export interface BrutalSelectOption<T extends string = string> {
  value: T;
  label: string;
  dot?: SelectDotState;
  badge?: string;
}

const DOT_CLASS: Record<SelectDotState, string> = {
  ready: "bg-[#7BF1A8]",
  browser: "bg-[#72EFDD]",
  missing: "bg-[#FFE03D]",
};

export function BrutalSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  mono = false,
  className = "",
  triggerBg = "bg-[#FAF3E3]",
}: {
  value: T;
  options: BrutalSelectOption<T>[];
  onChange: (next: T) => void;
  ariaLabel?: string;
  mono?: boolean;
  className?: string;
  triggerBg?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2.5 border-[3px] border-black ${triggerBg} px-3 py-2 text-left text-xs font-bold text-black cursor-pointer hover:bg-[#F2E9D5] ${
          mono ? "font-mono-code" : "uppercase"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.dot && (
            <span
              className={`h-2.5 w-2.5 shrink-0 border-2 border-black ${DOT_CLASS[selected.dot]}`}
              aria-hidden="true"
            />
          )}
          <span className="truncate">{selected?.label ?? value}</span>
        </span>
        <ChevronDown
          size={14}
          strokeWidth={3}
          className={`shrink-0 transition-transform duration-100 ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className="brutal-shadow absolute left-0 z-50 mt-1.5 max-h-64 min-w-full w-max max-w-[320px] overflow-y-auto border-[3px] border-black bg-[#FAF3E3] p-1"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-2.5 py-2 text-left text-xs font-bold text-black cursor-pointer ${
                    mono ? "font-mono-code" : "uppercase"
                  } ${
                    isSelected
                      ? "border-2 border-black bg-[#FFE03D]"
                      : "border-2 border-transparent hover:border-black hover:bg-[#F2E9D5]"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {opt.dot && (
                      <span
                        className={`h-2.5 w-2.5 shrink-0 border-2 border-black ${DOT_CLASS[opt.dot]}`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {opt.badge && (
                    <span className="shrink-0 border border-black bg-[#FAF3E3] px-1.5 py-0.5 text-[10px] font-bold uppercase">
                      {opt.badge}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const STATE_BADGE: Record<SelectDotState, string> = {
  ready: "READY",
  browser: "BROWSER",
  missing: "NEEDS KEY",
};

export function buildProviderOptions(
  providers: ProviderInfo[],
  activeProvider?: string,
  activeKey?: string
): BrutalSelectOption[] {
  return providers.map((p) => {
    const state = getProviderKeyState(p, activeProvider, activeKey);
    return {
      value: p.id,
      label: p.label,
      dot: state,
      badge: STATE_BADGE[state],
    };
  });
}

export function NoticeStrip({
  children,
  badge,
  tone = "warn",
}: {
  children: ReactNode;
  badge?: string;
  tone?: "warn" | "info";
}) {
  const accent = tone === "info" ? "border-l-[#72EFDD]" : "border-l-[#FFE03D]";
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-[3px] border-black border-l-[10px] ${accent} bg-[#FAF3E3] px-4 py-2.5 text-xs font-bold`}
    >
      <div className="flex items-center gap-2.5">{children}</div>
      {badge && (
        <span className="border-2 border-black bg-[#F2E9D5] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider">
          {badge}
        </span>
      )}
    </div>
  );
}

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
            className="inline-flex items-center gap-2 border-[3px] border-black bg-[#7BF1A8] px-3 py-1 text-2xl font-bold uppercase tracking-wider text-black no-underline hover:bg-[#FFE03D]"
          >
            <img src="/favicon.svg" alt="" className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>LITMUS</span>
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
