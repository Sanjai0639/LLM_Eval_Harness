"""HTML and Rich console reporting for evalh runs."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from jinja2 import Environment, FileSystemLoader, select_autoescape
from rich.console import Console
from rich.table import Table

from evalh.schemas import CaseResult, ResultStatus, RunSummary
from evalh.storage import Storage

TEMPLATE_DIR = Path(__file__).parent


def render_html_report(
    summary: RunSummary,
    results: list[CaseResult],
    fixed_diff: list[dict[str, Any]],
    output_path: str | Path,
) -> Path:
    """Render an autoescaped standalone HTML report for a run."""
    env = Environment(
        loader=FileSystemLoader(str(TEMPLATE_DIR)),
        autoescape=select_autoescape(["html", "xml"], default=True),
    )
    template = env.get_template("template.html")
    failures = [
        r for r in results if r.status in (ResultStatus.FAIL, ResultStatus.ERROR)
    ]
    html = template.render(
        summary=summary,
        failures=failures,
        fixed_diff=fixed_diff,
    )
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    return out


def print_console_report(
    summary: RunSummary,
    results: list[CaseResult],
    fixed_diff: list[dict[str, Any]],
    console: Console | None = None,
) -> None:
    """Print a concise summary table, fixed-case diffs, and failure details."""
    con = console or Console()

    if summary.self_grading_bias:
        con.print(
            f"[bold yellow]SELF-GRADING BIAS WARNING:[/bold yellow] "
            f"Judge {summary.judge_provider}:{summary.judge_model} shares provider with target."
        )

    table = Table(title=f"Run Report: {summary.run_id}")
    table.add_column("Category / Metric")
    table.add_column("Value")
    table.add_row(
        "Overall Pass Rate",
        f"{summary.overall_score:.1f}%" if summary.overall_score is not None else "N/A",
    )
    for cat in ("accuracy", "hallucination", "safety", "consistency"):
        val = summary.category_scores.get(cat)
        table.add_row(cat.title(), f"{val:.1f}%" if val is not None else "N/A")
    table.add_row("Pass / Fail / Error", f"{summary.pass_count} / {summary.fail_count} / {summary.error_count}")
    table.add_row("Avg Latency", f"{summary.avg_latency_ms:.1f} ms")
    con.print(table)

    if fixed_diff:
        diff_table = Table(title="Fixed Case Changes vs Previous Run")
        diff_table.add_column("Case ID")
        diff_table.add_column("Previous")
        diff_table.add_column("Current")
        for row in fixed_diff:
            diff_table.add_row(row["case_id"], row["previous_status"], row["current_status"])
        con.print(diff_table)

    failures = [r for r in results if r.status in (ResultStatus.FAIL, ResultStatus.ERROR)]
    if failures:
        fail_table = Table(title=f"Failures & Errors ({len(failures)})")
        fail_table.add_column("Case")
        fail_table.add_column("Status")
        fail_table.add_column("Reason")
        for f in failures:
            fail_table.add_row(
                f"{f.case_id} (rep {f.repeat_index})",
                f.status.value.upper(),
                (f.judge_reason or f.error_message or "")[:140],
            )
        con.print(fail_table)


def generate_report_for_run(
    storage: Storage,
    run_id: str,
    reports_dir: str | Path = "reports",
) -> tuple[RunSummary, list[CaseResult], list[dict[str, Any]], Path]:
    """Load run from SQLite, compute fixed-case diff, and write HTML report."""
    if run_id == "latest":
        runs = storage.list_runs(limit=1)
        if not runs:
            raise ValueError("No runs found in database.")
        summary = runs[0]
    else:
        found = storage.get_run(run_id)
        if found is None:
            raise ValueError(f"Run ID not found: {run_id}")
        summary = found

    results = storage.get_run_results(summary.run_id)
    fixed_diff = storage.get_fixed_case_diff(summary.run_id)
    out_path = Path(reports_dir) / f"report_{summary.run_id}.html"
    render_html_report(summary, results, fixed_diff, out_path)
    return summary, results, fixed_diff, out_path
