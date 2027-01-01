"""Read-only FastAPI server exposing evalh SQLite runs and serving the web UI."""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from evalh.schemas import CaseResult, ResultStatus
from evalh.storage import Storage, _aggregate_case_status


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
    db_path: str | Path = "evalh.db",
    static_dir: str | Path | None = None,
) -> FastAPI:
    """Create a read-only FastAPI app backed by the evalh SQLite DB."""
    app = FastAPI(title="evalh Read-Only API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET"],
        allow_headers=["*"],
    )
    storage = Storage(db_path)

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        runs = storage.list_runs(limit=1)
        return {"status": "ok", "has_runs": len(runs) > 0}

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
            candidate = dist_path / full_path
            if full_path and candidate.exists() and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_path / "index.html"))

    return app
