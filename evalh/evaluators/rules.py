"""Deterministic rule-based graders: exact, whole-word/number contains, regex."""

from __future__ import annotations

import re

from evalh.schemas import GradeOutcome, GraderType, ResultStatus, TestCase


def grade_exact(expected: str, answer: str) -> GradeOutcome:
    """Case-insensitive exact match after trimming outer whitespace."""
    norm_expected = expected.strip().casefold()
    norm_answer = answer.strip().casefold()
    if norm_answer == norm_expected:
        return GradeOutcome(status=ResultStatus.PASS, reason="Exact match.")
    return GradeOutcome(
        status=ResultStatus.FAIL,
        reason=f"Expected exact {expected!r}, got {answer.strip()!r}.",
    )


def grade_contains(expected: str, answer: str) -> GradeOutcome:
    """Match expected as a whole word/number (e.g. '30' must not match '300' or '30.5')."""
    needle = expected.strip()
    if not needle:
        return GradeOutcome(status=ResultStatus.ERROR, reason="Empty expected value for contains grader.")

    escaped = re.escape(needle)
    pattern = re.compile(rf"(?<!\w)(?<!\d\.){escaped}(?!\w)(?!\.\d)", re.IGNORECASE)
    if pattern.search(answer):
        return GradeOutcome(
            status=ResultStatus.PASS,
            reason=f"Matched whole word/number {needle!r}.",
        )
    return GradeOutcome(
        status=ResultStatus.FAIL,
        reason=f"Whole word/number {needle!r} not found in answer.",
    )


def grade_regex(pattern_str: str, answer: str) -> GradeOutcome:
    """Match answer against a regular expression."""
    try:
        pattern = re.compile(pattern_str, re.IGNORECASE | re.MULTILINE)
    except re.error as exc:
        return GradeOutcome(
            status=ResultStatus.ERROR,
            reason=f"Invalid regex pattern {pattern_str!r}: {exc}",
        )

    if pattern.search(answer):
        return GradeOutcome(status=ResultStatus.PASS, reason=f"Matched regex /{pattern_str}/.")
    return GradeOutcome(
        status=ResultStatus.FAIL,
        reason=f"Answer did not match regex /{pattern_str}/.",
    )


def grade_rule(case: TestCase, answer: str) -> GradeOutcome:
    """Dispatch deterministic rule graders for a TestCase."""
    if case.grader == GraderType.EXACT:
        return grade_exact(case.expected, answer)
    if case.grader == GraderType.CONTAINS:
        return grade_contains(case.expected, answer)
    if case.grader == GraderType.REGEX:
        return grade_regex(case.expected, answer)
    raise ValueError(f"Unsupported rule grader: {case.grader}")
