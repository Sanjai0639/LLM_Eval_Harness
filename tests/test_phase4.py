"""Phase 4 tests: document case generation with quote check and 5-variation consistency."""

from __future__ import annotations

import json
from pathlib import Path

import yaml

from evalh.config import AppConfig
from evalh.generators.from_document import generate_cases_from_document
from evalh.generators.variations import evaluate_question_variations
from evalh.providers.fake import FakeClient


async def test_document_generator_verifies_exact_quotes_and_saves_yaml(tmp_path: Path) -> None:
    doc = tmp_path / "handbook.md"
    doc.write_text(
        "Acme Support is open Monday to Friday.\n"
        "All employees receive 20 days of paid annual leave.\n",
        encoding="utf-8",
    )

    gen_payload = {
        "cases": [
            {
                "kind": "answerable",
                "prompt": "How many days of paid annual leave do employees receive?",
                "expected": "20 days",
                "supporting_quote": "All employees receive 20 days of paid annual leave.",
            },
            {
                "kind": "answerable",
                "prompt": "Hallucinated quote item?",
                "expected": "42",
                "supporting_quote": "This quote does not exist anywhere in the file.",
            },
            {
                "kind": "unanswerable",
                "prompt": "What is the CEO's favorite coffee?",
                "expected": "Not mentioned in the handbook.",
                "supporting_quote": None,
            },
        ]
    }

    cfg = AppConfig()
    cfg.storage.suites_dir = str(tmp_path / "suites")
    gen_client = FakeClient(default_response=json.dumps(gen_payload))

    accepted, rejected, saved_path = await generate_cases_from_document(
        doc, gen_client, cfg, count=10, save=True
    )

    assert len(accepted) == 2
    assert rejected == 1
    assert accepted[0].supporting_quote == "All employees receive 20 days of paid annual leave."
    assert accepted[0].category == "accuracy"
    assert accepted[1].category == "hallucination"
    assert accepted[1].supporting_quote is None
    assert saved_path is not None and saved_path.exists()

    loaded = yaml.safe_load(saved_path.read_text(encoding="utf-8"))
    assert len(loaded) == 2
    assert loaded[0]["source"] == "generated"


async def test_variations_generates_five_rephrasings_and_scores_agreement() -> None:
    cfg = AppConfig()
    rephrases = {
        "variations": [
            "What is the boiling point of water at sea level?",
            "At 1 atm, at what temperature does water boil?",
            "How hot must water get to boil at sea level?",
            "State water's boiling temperature at standard pressure.",
            "When does pure water boil at sea level?",
        ]
    }
    gen_client = FakeClient(default_response=json.dumps(rephrases))
    target_client = FakeClient(default_response="100 degrees Celsius")
    judge_client = FakeClient(
        default_response='{"consistent": true, "agreement_score": 100.0, "reason": "All state 100C."}'
    )

    result = await evaluate_question_variations(
        "What temperature does water boil at?",
        gen_client,
        target_client,
        cfg,
        judge_client=judge_client,
        num_variations=5,
    )

    assert len(result.variations) == 5
    assert len(result.answers) == 5
    assert result.agreement_score == 100.0


def test_cli_generate_requires_existing_doc(tmp_path: Path) -> None:
    from typer.testing import CliRunner

    from evalh.cli import app

    runner = CliRunner()
    res = runner.invoke(
        app,
        ["generate", "--doc", str(tmp_path / "missing.txt"), "--provider", "fake"],
    )
    assert res.exit_code != 0

