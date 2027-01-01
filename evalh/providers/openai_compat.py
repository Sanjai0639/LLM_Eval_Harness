"""OpenAI-compatible provider (OpenAI / ChatGPT, OpenRouter, Ollama, vLLM) via httpx."""

from __future__ import annotations

import os
import time
from typing import Any

import httpx

from evalh.providers.base import LLMClient, ProviderError, RateLimitError
from evalh.schemas import LLMResponse


class OpenAICompatClient(LLMClient):
    """Async OpenAI-compatible Chat Completions client."""

    def __init__(
        self,
        model: str = "gpt-4o-mini",
        *,
        api_key: str | None = None,
        base_url: str | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.provider_name = "openai"
        self.model_name = model
        self.base_url = (
            base_url or os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1"
        ).rstrip("/")
        resolved_key = api_key or os.environ.get("OPENAI_API_KEY")
        if http_client is None and not resolved_key and "api.openai.com" in self.base_url:
            raise ProviderError(
                "OPENAI_API_KEY is not set in the environment.",
                retryable=False,
            )
        self._api_key = resolved_key or "local-no-key"
        self._external_client = http_client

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
        messages: list[dict[str, str]] = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        payload: dict[str, Any] = {
            "model": self.model_name,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_schema is not None:
            payload["response_format"] = {"type": "json_object"}

        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }

        t0 = time.perf_counter()
        try:
            if self._external_client is not None:
                resp = await self._external_client.post(
                    f"{self.base_url}/chat/completions",
                    json=payload,
                    headers=headers,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    resp = await client.post(
                        f"{self.base_url}/chat/completions",
                        json=payload,
                        headers=headers,
                    )
        except httpx.TimeoutException as exc:
            raise TimeoutError(f"OpenAI-compatible request timed out: {exc}") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"OpenAI-compatible transport error: {exc}", retryable=True) from exc

        if resp.status_code == 429:
            raise RateLimitError(f"OpenAI-compatible rate limit: {resp.text}")
        if resp.status_code >= 500:
            raise ProviderError(
                f"OpenAI-compatible server error ({resp.status_code}): {resp.text}",
                retryable=True,
            )
        if resp.status_code >= 400:
            raise ProviderError(
                f"OpenAI-compatible client error ({resp.status_code}): {resp.text}",
                retryable=False,
            )

        data = resp.json()
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        choices = data.get("choices") or []
        text = ""
        if choices:
            text = (choices[0].get("message") or {}).get("content") or ""
        usage = data.get("usage") or {}

        return LLMResponse(
            text=text,
            model=self.model_name,
            provider=self.provider_name,
            input_tokens=int(usage.get("prompt_tokens") or 0),
            output_tokens=int(usage.get("completion_tokens") or 0),
            latency_ms=latency_ms,
        )
