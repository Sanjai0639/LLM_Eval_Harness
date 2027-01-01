"""Tests for OpenAI-compatible provider, live evaluation, and SSE streaming runs."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import yaml
from fastapi.testclient import TestClient

from evalh.api import create_app
from evalh.config import AppConfig
from evalh.live import run_live_check
from evalh.providers.base import build_client
from evalh.providers.fake import FakeClient
from evalh.providers.openai_compat import OpenAICompatClient
from evalh.schemas import ResultStatus
from evalh.storage import Storage


async def test_openai_compat_client_normalizes_chat_completion() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        assert body["model"] == "gpt-4o-mini"
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": "Closing time is not specified."}}],
                "usage": {"prompt_tokens": 14, "completion_tokens": 6},
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as mock_http:
        client = OpenAICompatClient(
            model="gpt-4o-mini",
            api_key="test-key",
            base_url="https://api.openai.com/v1",
            http_client=mock_http,
        )
        resp = await client.generate("When do we close?")

    assert resp.text == "Closing time is not specified."
    assert resp.provider == "openai"
    assert resp.input_tokens == 14
    assert resp.output_tokens == 6


def test_build_client_supports_openai() -> None:
    client = build_client("openai", "gpt-4o-mini", api_key="test-key")
    assert isinstance(client, OpenAICompatClient)


def test_build_client_supports_multi_model_presets(monkeypatch) -> None:
    for prov, env_var, model in (
        ("groq", "GROQ_API_KEY", "llama-3.3-70b-versatile"),
        ("openrouter", "OPENROUTER_API_KEY", "meta-llama/llama-3.3-70b-instruct:free"),
        ("deepseek", "DEEPSEEK_API_KEY", "deepseek-chat"),
    ):
        monkeypatch.setenv(env_var, "test-key")
        c = build_client(prov, model)
        assert isinstance(c, OpenAICompatClient)
        assert c.provider_name == prov
        assert c.model_name == model

    ollama = build_client("ollama", "llama3.2")
    assert isinstance(ollama, OpenAICompatClient)
    assert ollama.provider_name == "ollama"


def test_judge_falls_back_to_openai_when_only_openai_key_set(monkeypatch) -> None:
    from evalh.config import resolve_judge_provider

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-openai")
    cfg = AppConfig()
    cfg.target.provider = "openai"
    cfg.target.model = "gpt-4o-mini"
    jp, jm, bias = resolve_judge_provider(cfg)
    assert jp == "openai"
    assert jm == "gpt-4o-mini"
    assert bias is True


async def test_run_live_check_ask_and_verify_modes(tmp_path: Path) -> None:
    cfg = AppConfig()
    storage = Storage(tmp_path / "evalh.db")

    target = FakeClient(default_response="The closing time is not mentioned.")
    judge = FakeClient(
        default_response='{"verdict": "pass", "reason": "Properly abstained from guessing."}'
    )

    rec1 = await run_live_check(
        prompt="Our shop opens at 9 am. When does it close?",
        cfg=cfg,
        mode="ask_and_check",
        category="hallucination",
        storage=storage,
        target_client_override=target,
        judge_client_override=judge,
    )
    assert rec1.status == ResultStatus.PASS
    assert rec1.model_answer == "The closing time is not mentioned."

    rec2 = await run_live_check(
        prompt="Our shop opens at 9 am. When does it close?",
        cfg=cfg,
        mode="verify_response",
        category="hallucination",
        model_answer="It closes at 5 pm.",
        storage=storage,
        target_client_override=target,
        judge_client_override=FakeClient(
            default_response='{"verdict": "fail", "reason": "Fabricated 5 pm closing time."}'
        ),
    )
    assert rec2.status == ResultStatus.FAIL
    assert "Fabricated" in rec2.judge_reason
    assert len(storage.list_live_checks()) == 2


def test_api_live_evaluate_and_sse_streaming_run(tmp_path: Path) -> None:
    suites_dir = tmp_path / "suites"
    suites_dir.mkdir()
    (suites_dir / "accuracy.yaml").write_text(
        yaml.safe_dump(
            [
                {
                    "id": "acc-001",
                    "category": "accuracy",
                    "prompt": "2+2?",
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
                "storage": {
                    "db_path": str(tmp_path / "evalh.db"),
                    "suites_dir": str(suites_dir),
                    "reports_dir": str(tmp_path / "reports"),
                },
            }
        ),
        encoding="utf-8",
    )

    client = TestClient(create_app(db_path=tmp_path / "evalh.db", config_path=cfg_path))

    providers = client.get("/api/providers").json()["providers"]
    assert all(p["id"] != "fake" for p in providers)
    assert any(p["id"] == "openai" for p in providers)
    assert any(p["id"] == "gemini" for p in providers)

    eval_resp = client.post(
        "/api/evaluate",
        json={
            "prompt": "Our shop opens at 9 am. What time does it close?",
            "mode": "ask_and_check",
            "category": "hallucination",
            "provider": "fake",
        },
    )
    assert eval_resp.status_code == 200
    assert eval_resp.json()["check"]["status"] == "pass"

    # Fake checks are filtered from /api/live-checks UI history
    checks = client.get("/api/live-checks").json()["checks"]
    assert checks == []

    start_resp = client.post(
        "/api/runs/start",
        json={"suite": "accuracy", "provider": "fake", "repeats": 1},
    )
    assert start_resp.status_code == 200
    run_id = start_resp.json()["run_id"]

    with client.stream("GET", f"/api/runs/{run_id}/stream") as stream:
        body = "".join(stream.iter_text())
    assert '"type": "progress"' in body
    assert '"type": "complete"' in body

    saved_run = client.get(f"/api/runs/{run_id}")
    assert saved_run.status_code == 200
    assert saved_run.json()["summary"]["run_id"] == run_id

    # Single-request POST /api/runs/stream (Vercel serverless compatible)
    with client.stream(
        "POST",
        "/api/runs/stream",
        json={"suite": "accuracy", "provider": "fake", "repeats": 1},
    ) as direct_stream:
        direct_body = "".join(direct_stream.iter_text())
    assert '"type": "progress"' in direct_body
    assert '"type": "complete"' in direct_body
    assert '"run_detail"' in direct_body


def test_vercel_config_resolves_tmp_db_and_api_entrypoint(monkeypatch, tmp_path: Path) -> None:
    from evalh.config import load_config

    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("EVALH_DB_PATH", raising=False)
    cfg = load_config("config.yaml")
    assert cfg.storage.db_path == "/tmp/evalh.db"

    monkeypatch.setenv("EVALH_DB_PATH", str(tmp_path / "vercel_test.db"))
    from api.index import app as vercel_app

    client = TestClient(vercel_app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/providers").status_code == 200


def test_request_api_key_override_works_when_env_unset(monkeypatch) -> None:
    from evalh.live import resolve_clients_for_live

    for var in (
        "GEMINI_API_KEY",
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "GROQ_API_KEY",
        "OPENROUTER_API_KEY",
        "DEEPSEEK_API_KEY",
    ):
        monkeypatch.delenv(var, raising=False)
    cfg = AppConfig()
    target, tp, tm, judge, jp, jm, bias = resolve_clients_for_live(
        cfg, provider="gemini", model="gemini-3.5-flash-lite", api_key="session-key-123"
    )
    assert target is not None
    assert judge is not None
    assert tp == "gemini"
    assert tm == "gemini-3.5-flash-lite"
    assert jp == "gemini"
    assert jm == "gemini-3.5-flash-lite"
    assert bias is True
