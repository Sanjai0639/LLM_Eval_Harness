"""Abstract LLMClient interface and provider factory."""

from __future__ import annotations

import os
from abc import ABC, abstractmethod
from typing import Any

from evalh.schemas import LLMResponse

OPENAI_COMPAT_PRESETS: dict[str, tuple[str | None, str, str]] = {
    # provider_id: (env_var_name, default_base_url, default_model)
    "groq": ("GROQ_API_KEY", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile"),
    "openrouter": ("OPENROUTER_API_KEY", "https://openrouter.ai/api/v1", "meta-llama/llama-3.3-70b-instruct:free"),
    "deepseek": ("DEEPSEEK_API_KEY", "https://api.deepseek.com/v1", "deepseek-chat"),
    "ollama": (None, "http://localhost:11434/v1", "llama3.2"),
}


class ProviderError(Exception):
    """Error raised when an LLM provider call fails."""

    def __init__(self, message: str, *, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


class RateLimitError(ProviderError):
    """Raised on HTTP 429 / quota throttling."""

    def __init__(self, message: str = "Rate limit exceeded") -> None:
        super().__init__(message, retryable=True)


class LLMClient(ABC):
    """Unified async interface across Gemini, Claude, and Fake providers."""

    provider_name: str
    model_name: str

    @abstractmethod
    async def generate(
        self,
        prompt: str,
        *,
        system_prompt: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 1024,
        json_schema: dict[str, Any] | None = None,
        timeout: float = 30.0,
    ) -> LLMResponse:
        """Generate a completion and return normalized text, tokens, and latency."""


def build_client(
    provider: str,
    model: str,
    **kwargs: Any,
) -> LLMClient:
    """Instantiate an LLMClient for the requested provider."""
    normalized = provider.strip().lower()
    if normalized == "fake":
        from evalh.providers.fake import FakeClient

        return FakeClient(model=model, **kwargs)
    if normalized == "gemini":
        from evalh.providers.gemini import GeminiClient

        return GeminiClient(model=model, **kwargs)
    if normalized == "claude":
        from evalh.providers.claude import ClaudeClient

        return ClaudeClient(model=model, **kwargs)
    if normalized in ("openai", "chatgpt", "openai-compatible"):
        from evalh.providers.openai_compat import OpenAICompatClient

        return OpenAICompatClient(model=model, **kwargs)
    if normalized in OPENAI_COMPAT_PRESETS:
        from evalh.providers.openai_compat import OpenAICompatClient

        env_key, default_url, _ = OPENAI_COMPAT_PRESETS[normalized]
        base_url = kwargs.pop("base_url", None)
        if normalized == "ollama":
            base_url = base_url or os.environ.get("OLLAMA_BASE_URL") or default_url
        else:
            base_url = base_url or default_url

        api_key = kwargs.pop("api_key", None)
        if api_key is None and env_key is not None:
            api_key = os.environ.get(env_key)
            if not api_key:
                raise ProviderError(
                    f"{env_key} is not set in the environment.",
                    retryable=False,
                )
        client = OpenAICompatClient(
            model=model,
            api_key=api_key or "local-no-key",
            base_url=base_url,
            **kwargs,
        )
        client.provider_name = normalized
        return client
    raise ValueError(f"Unsupported provider: {provider!r}")
