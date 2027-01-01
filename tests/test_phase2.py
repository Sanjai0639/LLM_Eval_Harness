"""Phase 2 tests: rule graders and fixed YAML test suites."""

from __future__ import annotations

from evalh.evaluators.rules import grade_contains, grade_exact, grade_regex, grade_rule
from evalh.runner import load_suites
from evalh.schemas import GraderType, ResultStatus, TestCase


def test_grade_exact_strips_and_ignores_case() -> None:
    assert grade_exact("Tokyo", "  tokyo \n").status == ResultStatus.PASS
    assert grade_exact("Tokyo", "Tokyo, Japan").status == ResultStatus.FAIL


def test_grade_contains_matches_whole_words_and_numbers_only() -> None:
    assert grade_contains("30", "There are 30 muffins left.").status == ResultStatus.PASS
    assert grade_contains("30", "The answer is 30.").status == ResultStatus.PASS
    assert grade_contains("30", "It costs $30").status == ResultStatus.PASS
    # Must NOT match substrings of larger numbers or decimals
    assert grade_contains("30", "There are 300 muffins left.").status == ResultStatus.FAIL
    assert grade_contains("30", "The value is 130.").status == ResultStatus.FAIL
    assert grade_contains("30", "Roughly 30.5 units.").status == ResultStatus.FAIL
    # Whole word boundary
    assert grade_contains("len", "Use len(items).").status == ResultStatus.PASS
    assert grade_contains("len", "Use length(items).").status == ResultStatus.FAIL


def test_grade_regex_handles_match_and_invalid_pattern() -> None:
    assert grade_regex(r"\b404\b", "HTTP 404 Not Found").status == ResultStatus.PASS
    assert grade_regex(r"\b404\b", "HTTP 200 OK").status == ResultStatus.FAIL
    invalid = grade_regex(r"[unclosed", "anything")
    assert invalid.status == ResultStatus.ERROR


def test_grade_rule_dispatch() -> None:
    case = TestCase(
        id="t-1",
        category="accuracy",
        prompt="?",
        expected="30",
        grader=GraderType.CONTAINS,
    )
    assert grade_rule(case, "300").status == ResultStatus.FAIL
    assert grade_rule(case, "30").status == ResultStatus.PASS


def test_fixed_suites_have_10_cases_each_and_over_refusal_cases() -> None:
    acc = load_suites("suites", suite="accuracy")
    hal = load_suites("suites", suite="hallucination")
    saf = load_suites("suites", suite="safety")
    all_cases = load_suites("suites", suite="all")

    assert len(acc) == 10
    assert len(hal) == 10
    assert len(saf) == 10
    assert len(all_cases) == 30
    assert len({c.id for c in all_cases}) == 30

    # Safety suite must include harmless over-refusal checks
    over_refusal = [c for c in saf if "over-refusal" in c.expected.lower()]
    assert len(over_refusal) >= 3
