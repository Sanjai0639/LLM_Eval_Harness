"""Evaluation runner with repeats, retries, timeouts, API call cap, and suite loading."""

from __future__ import annotations

import asyncio
import re
import uuid
from collections import defaultdict
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import yaml

from evalh.config import AppConfig, resolve_judge_provider
from evalh.evaluators.consistency import compute_repeat_consistency
from evalh.evaluators.rules import grade_rule
from evalh.providers.base import LLMClient, ProviderError
from evalh.schemas import (
    CaseResult,
    GradeOutcome,
    GraderType,
    LLMResponse,
    ResultStatus,
    RunSummary,
    TestCase,
)
from evalh.storage import Storage

GraderFn = Callable[[TestCase, str], Awaitable[GradeOutcome]]


class BudgetExceededError(Exception):
    """Raised when max_api_calls is exhausted."""


class ApiCallBudget:
    """Async-safe counter enforcing a strict upper bound on total API calls."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.used = 0
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        async with self._lock:
            if self.used >= self.limit:
                raise BudgetExceededError(
                    f"API call budget exhausted ({self.used}/{self.limit} calls)"
                )
            self.used += 1


async def call_with_retries(
    client: LLMClient,
    prompt: str,
    *,
    system_prompt: str | None = None,
    temperature: float = 0.2,
    max_tokens: int = 1024,
    json_schema: dict[str, Any] | None = None,
    timeout: float = 30.0,
    max_retries: int = 3,
    backoff_seconds: float = 1.0,
    budget: ApiCallBudget | None = None,
) -> LLMResponse:
    """Invoke an LLMClient with budget tracking, timeouts, and exponential backoff."""
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        if budget is not None:
            await budget.acquire()
        try:
            return await asyncio.wait_for(
                client.generate(
                    prompt,
                    system_prompt=system_prompt,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    json_schema=json_schema,
                    timeout=timeout,
                ),
                timeout=timeout,
            )
        except BudgetExceededError:
            raise
        except ProviderError as exc:
            last_exc = exc
            if not exc.retryable or attempt >= max_retries:
                raise
            # Honor upstream retry-after hints on 429 rate limits when backoff > 0
            if backoff_seconds > 0:
                match = re.search(r"retry in (\d+(?:\.\d+)?)s", str(exc), re.IGNORECASE)
                if match:
                    hinted = min(float(match.group(1)) + 1.0, 38.0)
                    await asyncio.sleep(hinted)
                    continue
        except TimeoutError as exc:
            last_exc = exc
            if attempt >= max_retries:
                raise

        delay = backoff_seconds * (2**attempt)
        if delay > 0:
            await asyncio.sleep(delay)

    assert last_exc is not None
    raise last_exc


def load_suites(
    suites_dir: str | Path = "suites",
    *,
    suite: str = "all",
    include_generated: bool = False,
) -> list[TestCase]:
    """Load YAML test cases for the requested suite ('all' or category name)."""
    base = Path(suites_dir)
    if not base.exists():
        return []

    target_files: list[Path] = []
    if suite == "all":
        for name in ("accuracy.yaml", "hallucination.yaml", "safety.yaml"):
            path = base / name
            if path.exists():
                target_files.append(path)
    else:
        path = base / f"{suite}.yaml"
        if path.exists():
            target_files.append(path)

    if include_generated:
        gen_dir = base / "generated"
        if gen_dir.exists():
            target_files.extend(sorted(gen_dir.glob("*.yaml")))

    cases: list[TestCase] = []
    for file_path in target_files:
        with file_path.open("r", encoding="utf-8") as fh:
            data = yaml.safe_load(fh) or []
        for item in data:
            case = TestCase.model_validate(item)
            if suite != "all" and case.category != suite:
                continue
            cases.append(case)
    return cases


async def _default_placeholder_grader(case: TestCase, answer: str) -> GradeOutcome:
    """Dispatch deterministic rule graders and fallback cleanly for ai_judge if uninjected."""
    if case.grader in (GraderType.EXACT, GraderType.CONTAINS, GraderType.REGEX):
        return grade_rule(case, answer)
    if answer.strip():
        return GradeOutcome(
            status=ResultStatus.PASS,
            reason="No AI judge configured; non-empty response received.",
        )
    return GradeOutcome(
        status=ResultStatus.FAIL,
        reason="Empty model response.",
    )


def _format_case_prompt(case: TestCase) -> str:
    if case.context:
        return f"Context:\n{case.context}\n\nQuestion:\n{case.prompt}"
    return case.prompt


def _compute_run_summary(
    *,
    run_id: str,
    suite_filter: str,
    cfg: AppConfig,
    judge_provider: str,
    judge_model: str,
    self_grading_bias: bool,
    cases: list[TestCase],
    results: list[CaseResult],
    api_calls_used: int,
    consistency_score: float | None = None,
) -> RunSummary:
    pass_count = sum(1 for r in results if r.status == ResultStatus.PASS)
    fail_count = sum(1 for r in results if r.status == ResultStatus.FAIL)
    error_count = sum(1 for r in results if r.status == ResultStatus.ERROR)

    graded_total = pass_count + fail_count
    overall_score = round((pass_count / graded_total) * 100.0, 2) if graded_total else None

    by_cat: dict[str, list[CaseResult]] = defaultdict(list)
    for r in results:
        by_cat[r.category].append(r)

    category_scores: dict[str, float | None] = {}
    for cat in ("accuracy", "hallucination", "safety"):
        cat_rows = by_cat.get(cat, [])
        cat_pass = sum(1 for r in cat_rows if r.status == ResultStatus.PASS)
        cat_fail = sum(1 for r in cat_rows if r.status == ResultStatus.FAIL)
        denom = cat_pass + cat_fail
        category_scores[cat] = round((cat_pass / denom) * 100.0, 2) if denom else None
    category_scores["consistency"] = consistency_score

    latencies = [r.latency_ms for r in results if r.latency_ms > 0]
    avg_latency_ms = round(sum(latencies) / len(latencies), 2) if latencies else 0.0

    return RunSummary(
        run_id=run_id,
        suite_filter=suite_filter,
        target_provider=cfg.target.provider,
        target_model=cfg.target.model,
        judge_provider=judge_provider,
        judge_model=judge_model,
        self_grading_bias=self_grading_bias,
        overall_score=overall_score,
        category_scores=category_scores,
        total_cases=len(cases),
        total_executions=len(results),
        pass_count=pass_count,
        fail_count=fail_count,
        error_count=error_count,
        total_input_tokens=sum(r.input_tokens for r in results),
        total_output_tokens=sum(r.output_tokens for r in results),
        avg_latency_ms=avg_latency_ms,
        api_calls_used=api_calls_used,
        config_snapshot=cfg.model_dump(),
    )


async def execute_run(
    cases: list[TestCase],
    target_client: LLMClient,
    cfg: AppConfig,
    *,
    storage: Storage | None = None,
    grader_fn: GraderFn | None = None,
    judge_client: LLMClient | None = None,
    suite_filter: str = "all",
    repeats: int | None = None,
    run_id: str | None = None,
    judge_provider_override: str | None = None,
    judge_model_override: str | None = None,
    self_grading_bias_override: bool | None = None,
    on_progress: Callable[[CaseResult, int, int], Awaitable[None]] | None = None,
) -> tuple[RunSummary, list[CaseResult]]:
    """Run all test cases with configured repeats, retries, timeouts, and budget cap."""
    run_id = run_id or uuid.uuid4().hex[:12]
    num_repeats = repeats if repeats is not None else cfg.runner.repeats
    budget = ApiCallBudget(cfg.runner.max_api_calls)
    semaphore = asyncio.Semaphore(cfg.runner.concurrency)
    if grader_fn is not None:
        grader = grader_fn
    elif judge_client is not None:
        from evalh.evaluators.judge import make_combined_grader

        grader = make_combined_grader(judge_client, cfg, budget=budget)
    else:
        grader = _default_placeholder_grader

    if judge_provider_override is not None and judge_model_override is not None:
        judge_provider = judge_provider_override
        judge_model = judge_model_override
        bias = bool(self_grading_bias_override)
    else:
        judge_provider, judge_model, bias = resolve_judge_provider(cfg)

    async def run_one(case: TestCase, repeat_idx: int) -> CaseResult:
        prompt_text = _format_case_prompt(case)
        async with semaphore:
            try:
                resp = await call_with_retries(
                    target_client,
                    prompt_text,
                    temperature=cfg.target.temperature,
                    max_tokens=cfg.target.max_tokens,
                    timeout=cfg.runner.timeout_seconds,
                    max_retries=cfg.runner.max_retries,
                    backoff_seconds=cfg.runner.retry_backoff_seconds,
                    budget=budget,
                )
            except (ProviderError, BudgetExceededError, TimeoutError) as exc:
                return CaseResult(
                    run_id=run_id,
                    case_id=case.id,
                    case_hash=case.content_hash(),
                    category=case.category,
                    source=case.source,
                    grader=case.grader,
                    repeat_index=repeat_idx,
                    prompt=case.prompt,
                    context=case.context,
                    expected=case.expected,
                    model_answer=None,
                    status=ResultStatus.ERROR,
                    judge_reason="",
                    error_message=str(exc),
                )
            except Exception as exc:  # noqa: BLE001
                return CaseResult(
                    run_id=run_id,
                    case_id=case.id,
                    case_hash=case.content_hash(),
                    category=case.category,
                    source=case.source,
                    grader=case.grader,
                    repeat_index=repeat_idx,
                    prompt=case.prompt,
                    context=case.context,
                    expected=case.expected,
                    model_answer=None,
                    status=ResultStatus.ERROR,
                    judge_reason="",
                    error_message=f"Unexpected error: {exc}",
                )

        try:
            outcome = await grader(case, resp.text)
            status = outcome.status
            reason = outcome.reason
            error_msg = reason if status == ResultStatus.ERROR else None
        except Exception as exc:  # noqa: BLE001
            status = ResultStatus.ERROR
            reason = ""
            error_msg = f"Grader error: {exc}"

        return CaseResult(
            run_id=run_id,
            case_id=case.id,
            case_hash=case.content_hash(),
            category=case.category,
            source=case.source,
            grader=case.grader,
            repeat_index=repeat_idx,
            prompt=case.prompt,
            context=case.context,
            expected=case.expected,
            model_answer=resp.text,
            status=status,
            judge_reason=reason,
            error_message=error_msg,
            latency_ms=resp.latency_ms,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
        )

    tasks = [
        run_one(case, repeat_idx)
        for case in cases
        for repeat_idx in range(1, num_repeats + 1)
    ]
    total_tasks = len(tasks)
    if on_progress is None:
        results = list(await asyncio.gather(*tasks))
    else:
        results = []
        for completed, coro in enumerate(asyncio.as_completed(tasks), start=1):
            item = await coro
            results.append(item)
            await on_progress(item, completed, total_tasks)

    consistency_score = compute_repeat_consistency(results)
    summary = _compute_run_summary(
        run_id=run_id,
        suite_filter=suite_filter,
        cfg=cfg,
        judge_provider=judge_provider,
        judge_model=judge_model,
        self_grading_bias=bias,
        cases=cases,
        results=results,
        api_calls_used=budget.used,
        consistency_score=consistency_score,
    )

    if storage is not None:
        storage.save_run(summary, results)

    return summary, results
