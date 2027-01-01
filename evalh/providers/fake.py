"""Deterministic fake LLM client for offline tests and CI."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any

from evalh.providers.base import LLMClient, ProviderError
from evalh.schemas import LLMResponse

Responder = Callable[[str, str | None], str]


class FakeClient(LLMClient):
    """In-memory deterministic LLMClient with programmable responses and errors."""

    def __init__(
        self,
        model: str = "fake-model",
        *,
        responses: dict[str, str] | None = None,
        responder: Responder | None = None,
        default_response: str = "This is a deterministic fake response.",
        fail_on_substrings: dict[str, Exception] | None = None,
        fail_first_n: int = 0,
        latency_seconds: float = 0.0,
    ) -> None:
        self.provider_name = "fake"
        self.model_name = model
        self.responses = responses or {}
        self.responder = responder
        self.default_response = default_response
        self.fail_on_substrings = fail_on_substrings or {}
        self.fail_first_n = fail_first_n
        self.latency_seconds = latency_seconds
        self.calls: list[dict[str, Any]] = []
        self._attempt_counter = 0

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
        self._attempt_counter += 1
        self.calls.append(
            {
                "prompt": prompt,
                "system_prompt": system_prompt,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "json_schema": json_schema,
                "timeout": timeout,
            }
        )
        if self.latency_seconds > 0:
            await asyncio.sleep(min(self.latency_seconds, timeout + 0.05))
            if self.latency_seconds > timeout:
                raise TimeoutError("FakeClient simulated timeout")

        if self._attempt_counter <= self.fail_first_n:
            raise ProviderError("FakeClient transient error", retryable=True)

        for needle, exc in self.fail_on_substrings.items():
            if needle in prompt:
                raise exc

        if prompt in self.responses:
            text = self.responses[prompt]
        elif self.responder is not None:
            text = self.responder(prompt, system_prompt)
        else:
            text = self.default_response

        return LLMResponse(
            text=text,
            model=self.model_name,
            provider=self.provider_name,
            input_tokens=max(1, len(prompt.split())),
            output_tokens=max(1, len(text.split())),
            latency_ms=round(self.latency_seconds * 1000, 2) or 1.0,
        )
