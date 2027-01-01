"""Typer CLI entrypoint for evalh."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Annotated

import typer
from rich.console import Console
from rich.table import Table

from evalh.config import load_config
from evalh.providers.base import build_client
from evalh.runner import execute_run, load_suites
from evalh.storage import Storage

app = typer.Typer(
    name="evalh",
    help="Dynamic LLM evaluation harness for hallucination, accuracy, safety, and consistency.",
    no_args_is_help=True,
)
console = Console()


@app.callback()
def main() -> None:
    """evalh CLI entrypoint."""


@app.command()
def run(
    suite: Annotated[
        str,
        typer.Option("--suite", help="Suite to run: all|accuracy|hallucination|safety"),
    ] = "all",
    config: Annotated[
        Path,
        typer.Option("--config", help="Path to config.yaml"),
    ] = Path("config.yaml"),
    repeats: Annotated[
        int | None,
        typer.Option("--repeats", help="Override repeats per case"),
    ] = None,
    provider: Annotated[
        str | None,
        typer.Option("--provider", help="Override target provider (gemini|claude|fake)"),
    ] = None,
    include_generated: Annotated[
        bool,
        typer.Option("--include-generated", help="Also run suites/generated/*.yaml"),
    ] = False,
) -> None:
    """Execute evaluation suites against the configured target model."""
    cfg = load_config(config)
    if provider is not None:
        cfg.target.provider = provider
    cases = load_suites(cfg.storage.suites_dir, suite=suite, include_generated=include_generated)
    if not cases:
        console.print(f"[yellow]No test cases found for suite '{suite}' in {cfg.storage.suites_dir}.[/yellow]")
        raise typer.Exit(code=1)

    target_client = build_client(cfg.target.provider, cfg.target.model)
    storage = Storage(cfg.storage.db_path)

    summary, _ = asyncio.run(
        execute_run(
            cases,
            target_client,
            cfg,
            storage=storage,
            suite_filter=suite,
            repeats=repeats,
        )
    )

    table = Table(title=f"evalh run {summary.run_id}")
    table.add_column("Metric")
    table.add_column("Value")
    table.add_row("Target", f"{summary.target_provider}:{summary.target_model}")
    table.add_row("Cases / Executions", f"{summary.total_cases} / {summary.total_executions}")
    table.add_row("Pass / Fail / Error", f"{summary.pass_count} / {summary.fail_count} / {summary.error_count}")
    table.add_row("Overall Score", f"{summary.overall_score}%" if summary.overall_score is not None else "N/A")
    table.add_row("API Calls Used", str(summary.api_calls_used))
    console.print(table)
