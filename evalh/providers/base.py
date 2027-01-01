"""Abstract LLMClient interface and provider factory."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from evalh.schemas import LLMResponse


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
    raise ValueError(f"Unsupported provider: {provider!r}")
