"""Configuration loading and judge fallback resolution."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel, Field


class ProviderConfig(BaseModel):
    provider: str = "gemini"
    model: str = "gemini-3.5-flash-lite"
    temperature: float = 0.2
    max_tokens: int = 1024


class JudgeConfig(ProviderConfig):
    provider: str = "claude"
    model: str = "claude-sonnet-5-6"
    fallback_provider: str = "gemini"
    fallback_model: str = "gemini-3.5-flash-lite"
    temperature: float = 0.0
    max_tokens: int = 512


class RunnerConfig(BaseModel):
    repeats: int = Field(default=3, ge=1)
    concurrency: int = Field(default=4, ge=1)
    timeout_seconds: float = Field(default=30.0, gt=0)
    max_retries: int = Field(default=3, ge=0)
    retry_backoff_seconds: float = Field(default=1.0, ge=0)
    max_api_calls: int = Field(default=200, ge=1)


class StorageConfig(BaseModel):
    db_path: str = "evalh.db"
    suites_dir: str = "suites"
    reports_dir: str = "reports"


class AppConfig(BaseModel):
    target: ProviderConfig = Field(default_factory=ProviderConfig)
    generator: ProviderConfig = Field(
        default_factory=lambda: ProviderConfig(
            provider="gemini", model="gemini-3.5-flash-lite", temperature=0.7, max_tokens=2048
        )
    )
    judge: JudgeConfig = Field(default_factory=JudgeConfig)
    runner: RunnerConfig = Field(default_factory=RunnerConfig)
    storage: StorageConfig = Field(default_factory=StorageConfig)


def load_config(path: str | Path = "config.yaml") -> AppConfig:
    """Load .env and parse YAML configuration into AppConfig."""
    load_dotenv(override=False)
    repo_root = Path(__file__).resolve().parent.parent
    cfg_path = Path(path)
    if not cfg_path.exists() and not cfg_path.is_absolute():
        candidate = repo_root / cfg_path
        if candidate.exists():
            cfg_path = candidate

    if not cfg_path.exists():
        cfg = AppConfig()
    else:
        with cfg_path.open("r", encoding="utf-8") as fh:
            raw: dict[str, Any] = yaml.safe_load(fh) or {}
        cfg = AppConfig.model_validate(raw)

    # Resolve suites_dir reliably even when invoked from a different working directory (e.g. Vercel)
    suites_path = Path(cfg.storage.suites_dir)
    if not suites_path.exists() and not suites_path.is_absolute():
        repo_suites = repo_root / suites_path
        if repo_suites.exists():
            cfg.storage.suites_dir = str(repo_suites)

    # On Vercel serverless, the repo filesystem is read-only except /tmp
    env_db = os.environ.get("EVALH_DB_PATH")
    if env_db:
        cfg.storage.db_path = env_db
    elif os.environ.get("VERCEL") and not Path(cfg.storage.db_path).is_absolute():
        cfg.storage.db_path = f"/tmp/{Path(cfg.storage.db_path).name}"

    return cfg


def get_gemini_api_key() -> str | None:
    """Return configured Gemini API key from standard or user-named env vars."""
    for name in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "Gemini_API"):
        val = os.environ.get(name)
        if val and val.strip():
            return val.strip()
    return None


def resolve_judge_provider(cfg: AppConfig) -> tuple[str, str, bool]:
    """Return (provider, model, self_grading_bias) for the judge.

    Falls back to Gemini (or OpenAI/Ollama if only OpenAI is configured) when
    Claude is configured without ANTHROPIC_API_KEY.
    """
    provider = cfg.judge.provider.lower()
    model = cfg.judge.model
    if provider == "claude" and not os.environ.get("ANTHROPIC_API_KEY"):
        fb_provider = cfg.judge.fallback_provider.lower()
        fb_model = cfg.judge.fallback_model

        if (
            fb_provider == "gemini"
            and not get_gemini_api_key()
        ):
            for cand_prov, env_vars, default_mod in (
                ("openai", ("OPENAI_API_KEY", "OPENAI_BASE_URL"), "gpt-4o-mini"),
                ("groq", ("GROQ_API_KEY",), "llama-3.3-70b-versatile"),
                ("openrouter", ("OPENROUTER_API_KEY",), "meta-llama/llama-3.3-70b-instruct:free"),
                ("deepseek", ("DEEPSEEK_API_KEY",), "deepseek-chat"),
            ):
                if any(os.environ.get(v) for v in env_vars):
                    fb_provider = cand_prov
                    fb_model = (
                        cfg.target.model
                        if cfg.target.provider.lower() == cand_prov
                        else default_mod
                    )
                    break

        bias = fb_provider == cfg.target.provider.lower()
        return fb_provider, fb_model, bias

    same_as_target = (
        provider == cfg.target.provider.lower()
        and model == cfg.target.model
        and provider != "fake"
    )
    return provider, model, same_as_target
