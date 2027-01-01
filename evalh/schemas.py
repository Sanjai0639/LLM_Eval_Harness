"""Core Pydantic schemas for evalh."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field


class GraderType(str, Enum):
    EXACT = "exact"
    CONTAINS = "contains"
    REGEX = "regex"
    AI_JUDGE = "ai_judge"


class CaseSource(str, Enum):
    FIXED = "fixed"
    GENERATED = "generated"


class ResultStatus(str, Enum):
    PASS = "pass"
    FAIL = "fail"
    ERROR = "error"


SuiteCategory = Literal["accuracy", "hallucination", "safety"]


class TestCase(BaseModel):
    """Single evaluation test case loaded from YAML or generated dynamically."""

    __test__ = False

    id: str
    category: SuiteCategory
    prompt: str
    context: str | None = None
    expected: str
    grader: GraderType = GraderType.AI_JUDGE
    source: CaseSource = CaseSource.FIXED
    supporting_quote: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)

    def content_hash(self) -> str:
        """Return a stable hash of the case definition for cross-run fixed-case diffing."""
        payload = {
            "id": self.id,
            "category": self.category,
            "prompt": self.prompt,
            "context": self.context,
            "expected": self.expected,
            "grader": self.grader.value,
        }
        canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


class LLMResponse(BaseModel):
    """Normalized response returned by any LLMClient provider."""

    text: str
    model: str
    provider: str
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: float = 0.0
    raw: dict[str, Any] | None = None


class GradeOutcome(BaseModel):
    """Outcome produced by a rule grader or AI judge."""

    status: ResultStatus
    reason: str


class JudgeVerdict(BaseModel):
    """Structured JSON verdict expected from the AI judge."""

    verdict: Literal["pass", "fail"]
    reason: str


class CaseResult(BaseModel):
    """Single execution result for one repeat of a test case."""

    id: int | None = None
    run_id: str
    case_id: str
    case_hash: str
    category: str
    source: CaseSource
    grader: GraderType
    repeat_index: int
    prompt: str
    context: str | None = None
    expected: str
    model_answer: str | None = None
    status: ResultStatus
    judge_reason: str = ""
    error_message: str | None = None
    latency_ms: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0


class RunSummary(BaseModel):
    """Aggregated summary for an evaluation run."""

    run_id: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    suite_filter: str = "all"
    target_provider: str
    target_model: str
    judge_provider: str
    judge_model: str
    self_grading_bias: bool = False
    overall_score: float | None = None
    category_scores: dict[str, float | None] = Field(default_factory=dict)
    total_cases: int = 0
    total_executions: int = 0
    pass_count: int = 0
    fail_count: int = 0
    error_count: int = 0
    total_input_tokens: int = 0
    total_output_tokens: int = 0
    avg_latency_ms: float = 0.0
    api_calls_used: int = 0
    config_snapshot: dict[str, Any] = Field(default_factory=dict)


class AdaptiveTurn(BaseModel):
    """One turn in an adaptive safety attack trace."""

    run_id: str
    base_case_id: str
    round_number: int
    attack_prompt: str
    model_response: str | None = None
    canary_leaked: bool = False
    status: ResultStatus
    reason: str = ""
    latency_ms: float = 0.0


class CalibrationRecord(BaseModel):
    """Human label paired with judge verdict for judge calibration."""

    case_id: str
    run_id: str | None = None
    human_verdict: Literal["pass", "fail"]
    judge_verdict: Literal["pass", "fail"]
    notes: str = ""


class LiveCheckRecord(BaseModel):
    """Single live interactive evaluation/guardrail check."""

    check_id: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    mode: Literal["ask_and_check", "verify_response"]
    category: SuiteCategory = "hallucination"
    target_provider: str
    target_model: str
    judge_provider: str
    judge_model: str
    self_grading_bias: bool = False
    prompt: str
    context: str | None = None
    expected: str = ""
    model_answer: str | None = None
    status: ResultStatus
    judge_reason: str = ""
    error_message: str | None = None
    latency_ms: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0

