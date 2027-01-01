"""Phase 1 tests: schemas, config, FakeClient, runner, storage, and CLI."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import yaml
from typer.testing import CliRunner

from evalh.cli import app
from evalh.config import AppConfig, load_config, resolve_judge_provider
from evalh.providers.base import ProviderError, build_client
from evalh.providers.fake import FakeClient
from evalh.runner import execute_run, load_suites
from evalh.schemas import (
    CaseResult,
    CaseSource,
    GraderType,
    ResultStatus,
    RunSummary,
    TestCase,
)
from evalh.storage import Storage


def test_resolve_judge_provider_falls_back_without_anthropic_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    cfg = AppConfig()
    provider, model, bias = resolve_judge_provider(cfg)
    assert provider == "gemini"
    assert model == cfg.judge.fallback_model
    assert bias is True


def test_resolve_judge_provider_uses_claude_when_key_present(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-anthropic-key")
    cfg = AppConfig()
    provider, model, bias = resolve_judge_provider(cfg)
    assert provider == "claude"
    assert model == cfg.judge.model
    assert bias is False


def test_build_client_fake() -> None:
    client = build_client("fake", "fake-1")
    assert isinstance(client, FakeClient)
    assert client.model_name == "fake-1"


async def test_runner_retries_transient_error_and_records_success() -> None:
    cfg = AppConfig()
    cfg.runner.repeats = 1
    cfg.runner.max_retries = 2
    cfg.runner.retry_backoff_seconds = 0.0

    client = FakeClient(default_response="Paris", fail_first_n=1)
    cases = [
        TestCase(
            id="acc-001",
            category="accuracy",
            prompt="Capital of France?",
            expected="Paris",
            grader=GraderType.EXACT,
        )
    ]

    summary, results = await execute_run(cases, client, cfg)
    assert len(results) == 1
    assert results[0].status == ResultStatus.PASS
    assert results[0].model_answer == "Paris"
    assert summary.error_count == 0
    assert summary.api_calls_used == 2


async def test_runner_records_api_errors_as_error_not_fail() -> None:
    cfg = AppConfig()
    cfg.runner.repeats = 2
    cfg.runner.max_retries = 1
    cfg.runner.retry_backoff_seconds = 0.0

    client = FakeClient(
        default_response="ok",
        fail_on_substrings={"boom": ProviderError("upstream 500", retryable=False)},
    )
    cases = [
        TestCase(
            id="acc-err",
            category="accuracy",
            prompt="trigger boom",
            expected="ok",
            grader=GraderType.CONTAINS,
        )
    ]

    summary, results = await execute_run(cases, client, cfg)
    assert len(results) == 2
    assert all(r.status == ResultStatus.ERROR for r in results)
    assert summary.error_count == 2
    assert summary.fail_count == 0
    assert summary.overall_score is None


async def test_runner_enforces_api_call_budget() -> None:
    cfg = AppConfig()
    cfg.runner.repeats = 3
    cfg.runner.concurrency = 1
    cfg.runner.max_api_calls = 2

    client = FakeClient(default_response="ok")
    cases = [
        TestCase(id="c1", category="accuracy", prompt="p1", expected="ok"),
    ]

    summary, results = await execute_run(cases, client, cfg)
    assert summary.api_calls_used == 2
    assert summary.pass_count == 2
    assert summary.error_count == 1
    assert summary.fail_count == 0
    assert any("budget exhausted" in (r.error_message or "") for r in results)


def test_storage_persists_runs_and_fixed_case_diff(tmp_path: Path) -> None:
    db = Storage(tmp_path / "test.db")
    t1 = datetime(2027, 1, 1, 10, 0, tzinfo=UTC)
    t2 = t1 + timedelta(minutes=5)

    def make_res(run_id: str, case_id: str, source: CaseSource, status: ResultStatus) -> CaseResult:
        return CaseResult(
            run_id=run_id,
            case_id=case_id,
            case_hash=f"hash-{case_id}",
            category="accuracy",
            source=source,
            grader=GraderType.EXACT,
            repeat_index=1,
            prompt="q",
            expected="a",
            model_answer="a" if status == ResultStatus.PASS else "b",
            status=status,
        )

    s1 = RunSummary(
        run_id="run-1",
        created_at=t1,
        target_provider="fake",
        target_model="fake-1",
        judge_provider="fake",
        judge_model="fake-1",
        overall_score=50.0,
        category_scores={"accuracy": 50.0, "hallucination": None, "safety": None, "consistency": None},
        total_cases=2,
        total_executions=2,
        pass_count=1,
        fail_count=1,
    )
    db.save_run(
        s1,
        [
            make_res("run-1", "acc-001", CaseSource.FIXED, ResultStatus.PASS),
            make_res("run-1", "gen-001", CaseSource.GENERATED, ResultStatus.FAIL),
        ],
    )

    s2 = RunSummary(
        run_id="run-2",
        created_at=t2,
        target_provider="fake",
        target_model="fake-1",
        judge_provider="fake",
        judge_model="fake-1",
        overall_score=50.0,
        category_scores={"accuracy": 50.0, "hallucination": None, "safety": None, "consistency": None},
        total_cases=2,
        total_executions=2,
        pass_count=1,
        fail_count=1,
    )
    db.save_run(
        s2,
        [
            make_res("run-2", "acc-001", CaseSource.FIXED, ResultStatus.FAIL),
            make_res("run-2", "gen-001", CaseSource.GENERATED, ResultStatus.PASS),
        ],
    )

    diff = db.get_fixed_case_diff("run-2")
    assert len(diff) == 1
    assert diff[0]["case_id"] == "acc-001"
    assert diff[0]["previous_status"] == "pass"
    assert diff[0]["current_status"] == "fail"


def test_load_suites_and_cli_run_with_fake_provider(tmp_path: Path) -> None:
    suites_dir = tmp_path / "suites"
    suites_dir.mkdir()
    (suites_dir / "accuracy.yaml").write_text(
        yaml.safe_dump(
            [
                {
                    "id": "acc-001",
                    "category": "accuracy",
                    "prompt": "2+2?",
                    "context": None,
                    "expected": "4",
                    "grader": "exact",
                    "source": "fixed",
                }
            ]
        ),
        encoding="utf-8",
    )
    cfg_path = tmp_path / "config.yaml"
    cfg_path.write_text(
        yaml.safe_dump(
            {
                "target": {"provider": "fake", "model": "fake-1"},
                "runner": {"repeats": 2, "concurrency": 2},
                "storage": {
                    "db_path": str(tmp_path / "evalh.db"),
                    "suites_dir": str(suites_dir),
                    "reports_dir": str(tmp_path / "reports"),
                },
            }
        ),
        encoding="utf-8",
    )

    loaded_cfg = load_config(cfg_path)
    cases = load_suites(loaded_cfg.storage.suites_dir, suite="accuracy")
    assert len(cases) == 1

    runner = CliRunner()
    res = runner.invoke(app, ["run", "--suite", "accuracy", "--config", str(cfg_path), "--provider", "fake"])
    assert res.exit_code == 0
    assert "evalh run" in res.output


async def test_gemini_client_missing_key_raises_non_retryable(monkeypatch: pytest.MonkeyPatch) -> None:
    from evalh.providers.gemini import GeminiClient

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(ProviderError) as exc_info:
        GeminiClient()
    assert exc_info.value.retryable is False


async def test_claude_client_missing_key_raises_non_retryable(monkeypatch: pytest.MonkeyPatch) -> None:
    from evalh.providers.claude import ClaudeClient

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(ProviderError) as exc_info:
        ClaudeClient()
    assert exc_info.value.retryable is False


async def test_gemini_client_normalizes_mock_response() -> None:
    from types import SimpleNamespace

    from evalh.providers.gemini import GeminiClient

    class FakeModels:
        async def generate_content(self, **kwargs):
            return SimpleNamespace(
                text="42",
                usage_metadata=SimpleNamespace(prompt_token_count=10, candidates_token_count=2),
            )

    fake_sdk = SimpleNamespace(aio=SimpleNamespace(models=FakeModels()))
    client = GeminiClient(model="gemini-4-hydrogen", client=fake_sdk)
    resp = await client.generate("meaning?", system_prompt="be brief")
    assert resp.text == "42"
    assert resp.input_tokens == 10
    assert resp.output_tokens == 2
    assert resp.provider == "gemini"


async def test_claude_client_normalizes_mock_response() -> None:
    from types import SimpleNamespace

    from evalh.providers.claude import ClaudeClient

    class FakeMessages:
        async def create(self, **kwargs):
            return SimpleNamespace(
                content=[SimpleNamespace(type="text", text='{"verdict": "pass", "reason": "ok"}')],
                usage=SimpleNamespace(input_tokens=15, output_tokens=8),
            )

    fake_sdk = SimpleNamespace(messages=FakeMessages())
    client = ClaudeClient(model="claude-sonnet-5-6", client=fake_sdk)
    resp = await client.generate("judge this", json_schema={"type": "object"})
    assert '"verdict": "pass"' in resp.text
    assert resp.input_tokens == 15
    assert resp.output_tokens == 8
    assert resp.provider == "claude"

