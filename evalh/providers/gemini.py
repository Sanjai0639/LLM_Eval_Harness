"""Google Gemini provider via the official google-genai SDK."""

from __future__ import annotations

import os
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from evalh.providers.base import LLMClient, ProviderError, RateLimitError
from evalh.schemas import LLMResponse


class GeminiClient(LLMClient):
    """Async Gemini client backed by google-genai."""

    def __init__(
        self,
        model: str = "gemini-4-hydrogen",
        *,
        api_key: str | None = None,
        client: genai.Client | None = None,
    ) -> None:
        self.provider_name = "gemini"
        self.model_name = model
        resolved_key = (
            api_key
            or os.environ.get("GEMINI_API_KEY")
            or os.environ.get("GOOGLE_API_KEY")
        )
        if client is not None:
            self._client = client
        else:
            if not resolved_key:
                raise ProviderError(
                    "GEMINI_API_KEY is not set in the environment.",
                    retryable=False,
                )
            self._client = genai.Client(
                api_key=resolved_key,
                http_options=types.HttpOptions(
                    retry_options=types.HttpRetryOptions(attempts=1)
                ),
            )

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
        config_kwargs: dict[str, Any] = {
            "temperature": temperature,
            "max_output_tokens": max_tokens,
            "http_options": types.HttpOptions(
                timeout=max(1000, int(timeout * 1000)),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        }
        if system_prompt:
            config_kwargs["system_instruction"] = system_prompt
        if json_schema is not None:
            config_kwargs["response_mime_type"] = "application/json"
            config_kwargs["response_json_schema"] = json_schema

        config = types.GenerateContentConfig(**config_kwargs)

        t0 = time.perf_counter()
        try:
            response = await self._client.aio.models.generate_content(
                model=self.model_name,
                contents=prompt,
                config=config,
            )
        except genai_errors.ServerError as exc:
            raise ProviderError(f"Gemini server error: {exc}", retryable=True) from exc
        except genai_errors.ClientError as exc:
            code = getattr(exc, "code", None)
            if code == 429:
                raise RateLimitError(f"Gemini rate limit: {exc}") from exc
            raise ProviderError(f"Gemini client error: {exc}", retryable=False) from exc
        except genai_errors.APIError as exc:
            raise ProviderError(f"Gemini API error: {exc}", retryable=True) from exc

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        usage = getattr(response, "usage_metadata", None)
        input_tokens = int(getattr(usage, "prompt_token_count", 0) or 0)
        output_tokens = int(getattr(usage, "candidates_token_count", 0) or 0)

        return LLMResponse(
            text=response.text or "",
            model=self.model_name,
            provider=self.provider_name,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=latency_ms,
        )
