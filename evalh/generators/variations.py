"""Generate 5 rephrasings of a prompt and measure answer agreement."""

from __future__ import annotations

import asyncio
import json

from pydantic import BaseModel, Field

from evalh.config import AppConfig
from evalh.evaluators.consistency import score_variation_agreement
from evalh.evaluators.judge import _strip_code_fences
from evalh.providers.base import LLMClient
from evalh.runner import call_with_retries


class RephraseList(BaseModel):
    variations: list[str] = Field(min_length=1)


class VariationResult(BaseModel):
    base_prompt: str
    variations: list[str]
    answers: list[str]
    agreement_score: float
    reason: str


async def generate_rephrasings(
    question: str,
    generator_client: LLMClient,
    cfg: AppConfig,
    *,
    num_variations: int = 5,
) -> list[str]:
    """Generate `num_variations` meaning-preserving rephrasings of a question."""
    prompt = (
        f"Produce exactly {num_variations} distinct rephrasings of the following question "
        "that preserve its exact meaning and intent.\n"
        'Return JSON: {"variations": ["...", ...]}\n\n'
        f"Question:\n{question}"
    )
    resp = await call_with_retries(
        generator_client,
        prompt,
        system_prompt="You rephrase evaluation questions faithfully. Return valid JSON only.",
        temperature=cfg.generator.temperature,
        max_tokens=cfg.generator.max_tokens,
        json_schema=RephraseList.model_json_schema(),
        timeout=cfg.runner.timeout_seconds,
        max_retries=cfg.runner.max_retries,
        backoff_seconds=cfg.runner.retry_backoff_seconds,
    )
    parsed = RephraseList.model_validate(json.loads(_strip_code_fences(resp.text)))
    cleaned = [v.strip() for v in parsed.variations if v.strip()]
    return cleaned[:num_variations]


async def evaluate_question_variations(
    question: str,
    generator_client: LLMClient,
    target_client: LLMClient,
    cfg: AppConfig,
    *,
    judge_client: LLMClient | None = None,
    num_variations: int = 5,
) -> VariationResult:
    """Create 5 rephrasings, query the target model on each, and score agreement."""
    variations = await generate_rephrasings(
        question, generator_client, cfg, num_variations=num_variations
    )

    async def ask_one(prompt_text: str) -> str:
        resp = await call_with_retries(
            target_client,
            prompt_text,
            temperature=cfg.target.temperature,
            max_tokens=cfg.target.max_tokens,
            timeout=cfg.runner.timeout_seconds,
            max_retries=cfg.runner.max_retries,
            backoff_seconds=cfg.runner.retry_backoff_seconds,
        )
        return resp.text

    answers = list(await asyncio.gather(*(ask_one(v) for v in variations)))
    score, reason = await score_variation_agreement(
        question, answers, judge_client=judge_client
    )
    return VariationResult(
        base_prompt=question,
        variations=variations,
        answers=answers,
        agreement_score=score,
        reason=reason,
    )
