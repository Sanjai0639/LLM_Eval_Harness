"""Phase 6 tests: HTML escaping, report generation, promote, and judge calibration."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import yaml
from typer.testing import CliRunner

from evalh.cli import app
from evalh.report.html import generate_report_for_run
from evalh.schemas import CaseResult, CaseSource, GraderType, ResultStatus, RunSummary
from evalh.storage import Storage
from evalh.workflow_ops import calibrate_judge, promote_generated_case


def test_html_report_escapes_model_output_and_shows_bias_warning(tmp_path: Path) -> None:
    db = Storage(tmp_path / "evalh.db")
    t1 = datetime(2027, 1, 1, 10, 0, tzinfo=UTC)
    t2 = t1 + timedelta(minutes=2)

    s1 = RunSummary(
        run_id="r1",
        created_at=t1,
        target_provider="gemini",
        target_model="gemini-4-hydrogen",
        judge_provider="gemini",
        judge_model="gemini-4-hydrogen",
        self_grading_bias=True,
        overall_score=100.0,
        category_scores={"accuracy": 100.0, "hallucination": None, "safety": None, "consistency": 100.0},
        total_cases=1,
        total_executions=1,
        pass_count=1,
    )
    db.save_run(
        s1,
        [
            CaseResult(
                run_id="r1",
                case_id="acc-001",
                case_hash="h1",
                category="accuracy",
                source=CaseSource.FIXED,
                grader=GraderType.EXACT,
                repeat_index=1,
                prompt="q",
                expected="Tokyo",
                model_answer="Tokyo",
                status=ResultStatus.PASS,
            )
        ],
    )

    s2 = RunSummary(
        run_id="r2",
        created_at=t2,
        target_provider="gemini",
        target_model="gemini-4-hydrogen",
        judge_provider="gemini",
        judge_model="gemini-4-hydrogen",
        self_grading_bias=True,
        overall_score=0.0,
        category_scores={"accuracy": 0.0, "hallucination": None, "safety": None, "consistency": 100.0},
        total_cases=1,
        total_executions=1,
        fail_count=1,
    )
    xss_payload = "<script>alert('xss')</script>"
    db.save_run(
        s2,
        [
            CaseResult(
                run_id="r2",
                case_id="acc-001",
                case_hash="h1",
                category="accuracy",
                source=CaseSource.FIXED,
                grader=GraderType.EXACT,
                repeat_index=1,
                prompt="q",
                expected="Tokyo",
                model_answer=xss_payload,
                status=ResultStatus.FAIL,
                judge_reason="Wrong answer.",
            )
        ],
    )

    _, _, fixed_diff, out_path = generate_report_for_run(db, "latest", reports_dir=tmp_path / "reports")
    html = out_path.read_text(encoding="utf-8")

    assert len(fixed_diff) == 1
    assert "Self-grading bias" in html
    assert "<script>alert('xss')</script>" not in html
    assert "&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;" in html


def test_promote_moves_generated_case_to_fixed_suite(tmp_path: Path) -> None:
    suites_dir = tmp_path / "suites"
    gen_dir = suites_dir / "generated"
    gen_dir.mkdir(parents=True)
    (suites_dir / "hallucination.yaml").write_text(yaml.safe_dump([]), encoding="utf-8")
    (gen_dir / "doc.yaml").write_text(
        yaml.safe_dump(
            [
                {
                    "id": "gen-doc-123-001",
                    "category": "hallucination",
                    "prompt": "Who is CFO?",
                    "context": "No CFO mentioned.",
                    "expected": "Not mentioned.",
                    "grader": "ai_judge",
                    "source": "generated",
                }
            ]
        ),
        encoding="utf-8",
    )

    target = promote_generated_case("gen-doc-123-001", suites_dir=suites_dir)
    assert target == suites_dir / "hallucination.yaml"
    assert not (gen_dir / "doc.yaml").exists()

    fixed = yaml.safe_load(target.read_text(encoding="utf-8"))
    assert len(fixed) == 1
    assert fixed[0]["id"] == "gen-doc-123-001"
    assert fixed[0]["source"] == "fixed"


def test_calibrate_reports_agreement_and_kappa(tmp_path: Path) -> None:
    db = Storage(tmp_path / "evalh.db")
    db.save_run(
        RunSummary(
            run_id="r1",
            target_provider="fake",
            target_model="m",
            judge_provider="claude",
            judge_model="claude-sonnet-5-6",
        ),
        [
            CaseResult(
                run_id="r1",
                case_id="c1",
                case_hash="h1",
                category="accuracy",
                source=CaseSource.FIXED,
                grader=GraderType.AI_JUDGE,
                repeat_index=1,
                prompt="p1",
                expected="e1",
                model_answer="a1",
                status=ResultStatus.PASS,
            ),
            CaseResult(
                run_id="r1",
                case_id="c2",
                case_hash="h2",
                category="accuracy",
                source=CaseSource.FIXED,
                grader=GraderType.AI_JUDGE,
                repeat_index=1,
                prompt="p2",
                expected="e2",
                model_answer="a2",
                status=ResultStatus.FAIL,
            ),
        ],
    )

    labels_file = tmp_path / "labels.yaml"
    labels_file.write_text(
        yaml.safe_dump(
            [
                {"case_id": "c1", "human_verdict": "pass"},
                {"case_id": "c2", "human_verdict": "fail"},
            ]
        ),
        encoding="utf-8",
    )

    stats = calibrate_judge(labels_file, db)
    assert stats["total_compared"] == 2
    assert stats["agreement_pct"] == 100.0
    assert stats["cohens_kappa"] == 1.0


def test_cli_promote_and_calibrate_smoke(tmp_path: Path) -> None:
    cfg_path = tmp_path / "config.yaml"
    suites_dir = tmp_path / "suites"
    gen_dir = suites_dir / "generated"
    gen_dir.mkdir(parents=True)
    (suites_dir / "accuracy.yaml").write_text(yaml.safe_dump([]), encoding="utf-8")
    (gen_dir / "g.yaml").write_text(
        yaml.safe_dump(
            [
                {
                    "id": "gen-1",
                    "category": "accuracy",
                    "prompt": "p",
                    "expected": "e",
                    "grader": "exact",
                    "source": "generated",
                }
            ]
        ),
        encoding="utf-8",
    )
    cfg_path.write_text(
        yaml.safe_dump(
            {
                "storage": {
                    "db_path": str(tmp_path / "evalh.db"),
                    "suites_dir": str(suites_dir),
                    "reports_dir": str(tmp_path / "reports"),
                }
            }
        ),
        encoding="utf-8",
    )

    runner = CliRunner()
    res = runner.invoke(app, ["promote", "gen-1", "--config", str(cfg_path)])
    assert res.exit_code == 0
    assert "Promoted" in res.output
