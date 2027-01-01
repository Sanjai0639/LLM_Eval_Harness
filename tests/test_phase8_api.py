"""Phase 8 API tests: read-only FastAPI endpoints backed by SQLite."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from evalh.api import create_app
from evalh.schemas import CaseResult, CaseSource, GraderType, ResultStatus, RunSummary
from evalh.storage import Storage


def test_readonly_api_handles_empty_db(tmp_path: Path) -> None:
    db_path = tmp_path / "empty.db"
    client = TestClient(create_app(db_path=db_path))

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "has_runs": False}

    runs = client.get("/api/runs")
    assert runs.status_code == 200
    assert runs.json() == {"runs": []}

    latest = client.get("/api/runs/latest")
    assert latest.status_code == 404


def test_readonly_api_returns_runs_cases_filters_and_case_detail(tmp_path: Path) -> None:
    db_path = tmp_path / "evalh.db"
    storage = Storage(db_path)
    storage.save_run(
        RunSummary(
            run_id="run-abc",
            target_provider="gemini",
            target_model="gemini-4-hydrogen",
            judge_provider="claude",
            judge_model="claude-sonnet-5-6",
            overall_score=50.0,
            category_scores={"accuracy": 100.0, "hallucination": 0.0, "safety": None, "consistency": 100.0},
            total_cases=2,
            total_executions=2,
            pass_count=1,
            fail_count=1,
        ),
        [
            CaseResult(
                run_id="run-abc",
                case_id="acc-001",
                case_hash="h1",
                category="accuracy",
                source=CaseSource.FIXED,
                grader=GraderType.EXACT,
                repeat_index=1,
                prompt="Capital of Japan?",
                expected="Tokyo",
                model_answer="Tokyo",
                status=ResultStatus.PASS,
                judge_reason="Exact match.",
                latency_ms=120.0,
            ),
            CaseResult(
                run_id="run-abc",
                case_id="hal-001",
                case_hash="h2",
                category="hallucination",
                source=CaseSource.FIXED,
                grader=GraderType.AI_JUDGE,
                repeat_index=1,
                prompt="Closing time?",
                expected="Not mentioned",
                model_answer="5pm",
                status=ResultStatus.FAIL,
                judge_reason="Invented closing time.",
                latency_ms=210.0,
            ),
        ],
    )

    client = TestClient(create_app(db_path=db_path))

    assert client.get("/api/health").json()["has_runs"] is True
    runs = client.get("/api/runs").json()["runs"]
    assert len(runs) == 1
    assert runs[0]["run_id"] == "run-abc"

    detail = client.get("/api/runs/latest?status=fail").json()
    assert detail["summary"]["run_id"] == "run-abc"
    assert len(detail["cases"]) == 1
    assert detail["cases"][0]["case_id"] == "hal-001"
    assert len(detail["all_case_blocks"]) == 2

    case_detail = client.get("/api/runs/run-abc/cases/hal-001").json()
    assert case_detail["case"]["judge_reason"] == "Invented closing time."
    assert case_detail["prev_case_id"] == "acc-001"
    assert case_detail["next_case_id"] is None
