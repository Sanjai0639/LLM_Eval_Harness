"""Anthropic Claude provider via the official anthropic SDK."""

from __future__ import annotations

import os
import time
from typing import Any

import anthropic

from evalh.providers.base import LLMClient, ProviderError, RateLimitError
from evalh.schemas import LLMResponse


class ClaudeClient(LLMClient):
    """Async Claude client backed by anthropic.AsyncAnthropic."""

    def __init__(
        self,
        model: str = "claude-sonnet-5-6",
        *,
        api_key: str | None = None,
        client: anthropic.AsyncAnthropic | None = None,
    ) -> None:
        self.provider_name = "claude"
        self.model_name = model
        resolved_key = api_key or os.environ.get("ANTHROPIC_API_KEY")
        if client is not None:
            self._client = client
        else:
            if not resolved_key:
                raise ProviderError(
                    "ANTHROPIC_API_KEY is not set in the environment.",
                    retryable=False,
                )
            # Disable SDK internal retries so evalh runner controls retries & API call budget
            self._client = anthropic.AsyncAnthropic(api_key=resolved_key, max_retries=0)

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
        kwargs: dict[str, Any] = {
            "model": self.model_name,
            "max_tokens": max_tokens,
            "messages": [{"role": "user", "content": prompt}],
            "timeout": timeout,
        }
        if system_prompt:
            kwargs["system"] = system_prompt
        if json_schema is not None:
            kwargs["output_config"] = {
                "format": {"type": "json_schema", "schema": json_schema}
            }

        t0 = time.perf_counter()
        try:
            message = await self._client.messages.create(**kwargs)
        except anthropic.RateLimitError as exc:
            raise RateLimitError(f"Anthropic rate limit: {exc}") from exc
        except (anthropic.APIConnectionError, anthropic.APITimeoutError, anthropic.InternalServerError) as exc:
            raise ProviderError(f"Anthropic transient error: {exc}", retryable=True) from exc
        except anthropic.APIStatusError as exc:
            retryable = exc.status_code >= 500 or exc.status_code in (408, 429)
            raise ProviderError(f"Anthropic API error ({exc.status_code}): {exc}", retryable=retryable) from exc
        except anthropic.AnthropicError as exc:
            raise ProviderError(f"Anthropic error: {exc}", retryable=False) from exc

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        text_parts = [
            block.text for block in message.content if getattr(block, "type", None) == "text"
        ]
        usage = getattr(message, "usage", None)
        input_tokens = int(getattr(usage, "input_tokens", 0) or 0)
        output_tokens = int(getattr(usage, "output_tokens", 0) or 0)

        return LLMResponse(
            text="\n".join(text_parts),
            model=self.model_name,
            provider=self.provider_name,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=latency_ms,
        )
