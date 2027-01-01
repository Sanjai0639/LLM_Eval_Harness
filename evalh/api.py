"""Read-only FastAPI server exposing evalh SQLite runs and serving the web UI."""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from collections import defaultdict
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from evalh.config import load_config
from evalh.live import resolve_clients_for_live, run_live_check
from evalh.runner import execute_run, load_suites
from evalh.schemas import CaseResult, ResultStatus, SuiteCategory
from evalh.storage import Storage, _aggregate_case_status


class EvaluateRequest(BaseModel):
    prompt: str = Field(min_length=1)
    mode: Literal["ask_and_check", "verify_response"] = "ask_and_check"
    category: SuiteCategory = "hallucination"
    context: str | None = None
    expected: str | None = None
    model_answer: str | None = None
    provider: str = "gemini"
    model: str | None = None
    api_key: str | None = None


class StartRunRequest(BaseModel):
    suite: Literal["all", "accuracy", "hallucination", "safety"] = "all"
    provider: str = "gemini"
    model: str | None = None
    api_key: str | None = None
    repeats: int = Field(default=1, ge=1, le=5)
    include_generated: bool = False


def _group_case_summaries(results: list[CaseResult]) -> list[dict[str, Any]]:
    """Group repeat rows into one inspectable case summary per case_id."""
    grouped: dict[str, list[CaseResult]] = defaultdict(list)
    for row in results:
        grouped[row.case_id].append(row)

    cases: list[dict[str, Any]] = []
    for cid, items in sorted(grouped.items()):
        items_sorted = sorted(items, key=lambda r: r.repeat_index)
        agg_status = _aggregate_case_status([r.status.value for r in items_sorted])
        # Pick representative failure/error repeat if any, otherwise first repeat
        rep = next(
            (r for r in items_sorted if r.status == ResultStatus.FAIL),
            next(
                (r for r in items_sorted if r.status == ResultStatus.ERROR),
                items_sorted[0],
            ),
        )
        avg_lat = round(
            sum(r.latency_ms for r in items_sorted) / len(items_sorted), 2
        )
        cases.append(
            {
                "case_id": cid,
                "category": rep.category,
                "source": rep.source.value,
                "grader": rep.grader.value,
                "status": agg_status,
                "prompt": rep.prompt,
                "context": rep.context,
                "expected": rep.expected,
                "model_answer": rep.model_answer,
                "judge_reason": rep.judge_reason,
                "error_message": rep.error_message,
                "avg_latency_ms": avg_lat,
                "repeats_total": len(items_sorted),
                "repeats_passed": sum(1 for r in items_sorted if r.status == ResultStatus.PASS),
                "repeats_failed": sum(1 for r in items_sorted if r.status == ResultStatus.FAIL),
                "repeats_errored": sum(1 for r in items_sorted if r.status == ResultStatus.ERROR),
                "repeats": [r.model_dump(mode="json") for r in items_sorted],
            }
        )
    return cases


def create_app(
    db_path: str | Path | None = None,
    static_dir: str | Path | None = None,
    config_path: str | Path = "config.yaml",
) -> FastAPI:
    """Create the FastAPI app serving SQLite runs, live checks, and SSE streaming runs."""
    app = FastAPI(title="Litmus Live Evaluation API", version="0.3.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )
    resolved_db = db_path if db_path is not None else load_config(config_path).storage.db_path
    storage = Storage(resolved_db)
    live_runs: dict[str, dict[str, Any]] = {}

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        runs = storage.list_runs(limit=1)
        return {"status": "ok", "has_runs": len(runs) > 0}

    @app.get("/api/providers")
    def list_providers() -> dict[str, Any]:
        cfg = load_config(config_path)
        return {
            "providers": [
                {
                    "id": "gemini",
                    "label": "Google Gemini",
                    "default_model": cfg.target.model,
                    "models": [
                        "gemini-3.5-flash-lite",
                        "gemini-3.5-flash",
                        "gemini-4-hydrogen",
                        "gemini-4-neon",
                        "gemma-4-31b-it",
                        "gemma-4-26b-a4b-it",
                    ],
                    "ready": bool(
                        os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
                    ),
                },
                {
                    "id": "openai",
                    "label": "OpenAI / ChatGPT",
                    "default_model": "gpt-4o-mini",
                    "models": [
                        "gpt-4o-mini",
                        "gpt-4o",
                        "gpt-4.1-mini",
                        "o3-mini",
                    ],
                    "ready": bool(os.environ.get("OPENAI_API_KEY") or os.environ.get("OPENAI_BASE_URL")),
                },
                {
                    "id": "groq",
                    "label": "Groq (Llama / Mixtral)",
                    "default_model": "llama-3.3-70b-versatile",
                    "models": [
                        "llama-3.3-70b-versatile",
                        "llama-3.1-8b-instant",
                        "mixtral-8x7b-32768",
                        "gemma2-9b-it",
                    ],
                    "ready": bool(os.environ.get("GROQ_API_KEY")),
                },
                {
                    "id": "openrouter",
                    "label": "OpenRouter (Multi-Model)",
                    "default_model": "meta-llama/llama-3.3-70b-instruct:free",
                    "models": [
                        "meta-llama/llama-3.3-70b-instruct:free",
                        "deepseek/deepseek-chat-v3-0324:free",
                        "qwen/qwen-2.5-72b-instruct",
                        "mistralai/mistral-large",
                    ],
                    "ready": bool(os.environ.get("OPENROUTER_API_KEY")),
                },
                {
                    "id": "deepseek",
                    "label": "DeepSeek",
                    "default_model": "deepseek-chat",
                    "models": [
                        "deepseek-chat",
                        "deepseek-reasoner",
                    ],
                    "ready": bool(os.environ.get("DEEPSEEK_API_KEY")),
                },
                {
                    "id": "claude",
                    "label": "Anthropic Claude",
                    "default_model": cfg.judge.model,
                    "models": [
                        "claude-sonnet-5-6",
                        "claude-opus-5-6",
                        "claude-haiku-5-5",
                    ],
                    "ready": bool(os.environ.get("ANTHROPIC_API_KEY")),
                },
                {
                    "id": "ollama",
                    "label": "Ollama (Local)",
                    "default_model": "llama3.2",
                    "models": [
                        "llama3.2",
                        "qwen2.5:7b",
                        "mistral",
                        "gemma3:4b",
                    ],
                    "ready": bool(os.environ.get("OLLAMA_BASE_URL")),
                },
            ]
        }

    @app.get("/api/live-checks")
    def get_live_checks(limit: int = Query(default=25, ge=1, le=100)) -> dict[str, Any]:
        checks = [
            c for c in storage.list_live_checks(limit=limit) if c.target_provider != "fake"
        ]
        return {"checks": [c.model_dump(mode="json") for c in checks]}

    @app.post("/api/evaluate")
    async def evaluate_live(req: EvaluateRequest) -> dict[str, Any]:
        cfg = load_config(config_path)
        try:
            record = await run_live_check(
                prompt=req.prompt,
                cfg=cfg,
                mode=req.mode,
                category=req.category,
                context=req.context,
                expected=req.expected,
                model_answer=req.model_answer,
                provider=req.provider,
                model=req.model,
                api_key=req.api_key,
                storage=storage,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"check": record.model_dump(mode="json")}

    @app.post("/api/runs/start")
    async def start_live_run(req: StartRunRequest) -> dict[str, Any]:
        cfg = load_config(config_path)
        cases = load_suites(
            cfg.storage.suites_dir,
            suite=req.suite,
            include_generated=req.include_generated,
        )
        if not cases:
            raise HTTPException(
                status_code=404,
                detail=f"No test cases found for suite '{req.suite}'.",
            )

        try:
            (
                target_client,
                target_prov,
                target_mod,
                judge_client,
                jp,
                jm,
                bias,
            ) = resolve_clients_for_live(
                cfg, provider=req.provider, model=req.model, api_key=req.api_key
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        assert target_client is not None
        cfg_run = cfg.model_copy(deep=True)
        cfg_run.target.provider = target_prov
        cfg_run.target.model = target_mod
        run_id = uuid.uuid4().hex[:12]

        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        total_execs = len(cases) * req.repeats
        state: dict[str, Any] = {
            "queue": queue,
            "done": False,
            "total": total_execs,
        }
        live_runs[run_id] = state

        async def on_progress(res: CaseResult, completed: int, total: int) -> None:
            await queue.put(
                {
                    "type": "progress",
                    "run_id": run_id,
                    "completed": completed,
                    "total": total,
                    "case_id": res.case_id,
                    "category": res.category,
                    "status": res.status.value,
                }
            )

        async def runner_task() -> None:
            try:
                summary, _ = await execute_run(
                    cases,
                    target_client,
                    cfg_run,
                    storage=storage,
                    judge_client=judge_client,
                    suite_filter=req.suite,
                    repeats=req.repeats,
                    run_id=run_id,
                    judge_provider_override=jp,
                    judge_model_override=jm,
                    self_grading_bias_override=bias,
                    on_progress=on_progress,
                )
                await queue.put(
                    {
                        "type": "complete",
                        "run_id": run_id,
                        "summary": summary.model_dump(mode="json"),
                    }
                )
            except Exception as exc:  # noqa: BLE001
                await queue.put({"type": "error", "run_id": run_id, "detail": str(exc)})
            finally:
                state["done"] = True
                await queue.put(None)

        asyncio.create_task(runner_task())
        return {"run_id": run_id, "total_executions": total_execs}

    @app.get("/api/runs/{run_id}/stream")
    async def stream_run(run_id: str) -> StreamingResponse:
        state = live_runs.get(run_id)
        if state is None:
            raise HTTPException(status_code=404, detail=f"No active stream for run {run_id!r}")

        async def event_gen() -> AsyncIterator[str]:
            queue: asyncio.Queue[dict[str, Any] | None] = state["queue"]
            while True:
                event = await queue.get()
                if event is None:
                    break
                yield f"data: {json.dumps(event)}\n\n"

        return StreamingResponse(event_gen(), media_type="text/event-stream")

    @app.post("/api/runs/stream")
    async def run_and_stream(req: StartRunRequest) -> StreamingResponse:
        """Single-request SSE stream (works cleanly on both local uvicorn and Vercel serverless)."""
        cfg = load_config(config_path)
        cases = load_suites(
            cfg.storage.suites_dir,
            suite=req.suite,
            include_generated=req.include_generated,
        )
        if not cases:
            raise HTTPException(
                status_code=404,
                detail=f"No test cases found for suite '{req.suite}'.",
            )

        try:
            (
                target_client,
                target_prov,
                target_mod,
                judge_client,
                jp,
                jm,
                bias,
            ) = resolve_clients_for_live(
                cfg, provider=req.provider, model=req.model, api_key=req.api_key
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        assert target_client is not None
        cfg_run = cfg.model_copy(deep=True)
        cfg_run.target.provider = target_prov
        cfg_run.target.model = target_mod
        run_id = uuid.uuid4().hex[:12]

        async def event_gen() -> AsyncIterator[str]:
            queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()

            async def on_progress(res: CaseResult, completed: int, total: int) -> None:
                await queue.put(
                    {
                        "type": "progress",
                        "run_id": run_id,
                        "completed": completed,
                        "total": total,
                        "case_id": res.case_id,
                        "category": res.category,
                        "status": res.status.value,
                    }
                )

            async def worker() -> None:
                try:
                    summary, results = await execute_run(
                        cases,
                        target_client,
                        cfg_run,
                        storage=storage,
                        judge_client=judge_client,
                        suite_filter=req.suite,
                        repeats=req.repeats,
                        run_id=run_id,
                        judge_provider_override=jp,
                        judge_model_override=jm,
                        self_grading_bias_override=bias,
                        on_progress=on_progress,
                    )
                    all_cases = _group_case_summaries(results)
                    prev_run = storage.get_previous_run(summary.run_id)
                    fixed_diff = storage.get_fixed_case_diff(summary.run_id)
                    detail_payload = {
                        "summary": summary.model_dump(mode="json"),
                        "previous_run_id": prev_run.run_id if prev_run else None,
                        "fixed_diff": fixed_diff,
                        "cases": all_cases,
                        "all_case_blocks": [
                            {
                                "case_id": c["case_id"],
                                "category": c["category"],
                                "status": c["status"],
                            }
                            for c in all_cases
                        ],
                    }
                    await queue.put(
                        {
                            "type": "complete",
                            "run_id": run_id,
                            "summary": summary.model_dump(mode="json"),
                            "run_detail": detail_payload,
                        }
                    )
                except Exception as exc:  # noqa: BLE001
                    await queue.put({"type": "error", "run_id": run_id, "detail": str(exc)})
                finally:
                    await queue.put(None)

            task = asyncio.create_task(worker())
            try:
                while True:
                    event = await queue.get()
                    if event is None:
                        break
                    yield f"data: {json.dumps(event)}\n\n"
            finally:
                if not task.done():
                    task.cancel()

        return StreamingResponse(event_gen(), media_type="text/event-stream")

    @app.get("/api/runs")
    def list_runs(limit: int = Query(default=25, ge=1, le=200)) -> dict[str, Any]:
        runs = storage.list_runs(limit=limit)
        return {"runs": [r.model_dump(mode="json") for r in runs]}

    @app.get("/api/runs/{run_id}")
    def get_run_detail(
        run_id: str,
        status: str | None = Query(default=None),
        category: str | None = Query(default=None),
        source: str | None = Query(default=None),
    ) -> dict[str, Any]:
        if run_id == "latest":
            runs = storage.list_runs(limit=1)
            if not runs:
                raise HTTPException(status_code=404, detail="No runs found")
            summary = runs[0]
        else:
            found = storage.get_run(run_id)
            if found is None:
                raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found")
            summary = found

        raw_results = storage.get_run_results(summary.run_id)
        all_cases = _group_case_summaries(raw_results)
        filtered = all_cases
        if status:
            filtered = [c for c in filtered if c["status"] == status]
        if category:
            filtered = [c for c in filtered if c["category"] == category]
        if source:
            filtered = [c for c in filtered if c["source"] == source]

        prev_run = storage.get_previous_run(summary.run_id)
        fixed_diff = storage.get_fixed_case_diff(summary.run_id)

        return {
            "summary": summary.model_dump(mode="json"),
            "previous_run_id": prev_run.run_id if prev_run else None,
            "fixed_diff": fixed_diff,
            "cases": filtered,
            "all_case_blocks": [
                {
                    "case_id": c["case_id"],
                    "category": c["category"],
                    "status": c["status"],
                }
                for c in all_cases
            ],
        }

    @app.get("/api/runs/{run_id}/cases/{case_id}")
    def get_case_detail(run_id: str, case_id: str) -> dict[str, Any]:
        if run_id == "latest":
            runs = storage.list_runs(limit=1)
            if not runs:
                raise HTTPException(status_code=404, detail="No runs found")
            summary = runs[0]
        else:
            found = storage.get_run(run_id)
            if found is None:
                raise HTTPException(status_code=404, detail=f"Run {run_id!r} not found")
            summary = found

        all_cases = _group_case_summaries(storage.get_run_results(summary.run_id))
        target_idx = next((i for i, c in enumerate(all_cases) if c["case_id"] == case_id), None)
        if target_idx is None:
            raise HTTPException(
                status_code=404, detail=f"Case {case_id!r} not found in run {summary.run_id!r}"
            )

        prev_case_id = all_cases[target_idx - 1]["case_id"] if target_idx > 0 else None
        next_case_id = (
            all_cases[target_idx + 1]["case_id"] if target_idx + 1 < len(all_cases) else None
        )

        return {
            "summary": summary.model_dump(mode="json"),
            "case": all_cases[target_idx],
            "prev_case_id": prev_case_id,
            "next_case_id": next_case_id,
        }

    dist_path = (
        Path(static_dir)
        if static_dir is not None
        else Path(__file__).resolve().parent.parent / "web" / "dist"
    )
    if dist_path.exists() and (dist_path / "index.html").exists():
        assets_dir = dist_path / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def spa_fallback(full_path: str) -> FileResponse:
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API route not found")
            candidate = dist_path / full_path
            if full_path and candidate.exists() and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_path / "index.html"))

    return app
