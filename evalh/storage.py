"""SQLite persistence for runs, case results, adaptive traces, and calibration."""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from evalh.schemas import (
    AdaptiveTurn,
    CalibrationRecord,
    CaseResult,
    CaseSource,
    GraderType,
    LiveCheckRecord,
    ResultStatus,
    RunSummary,
)

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    suite_filter TEXT NOT NULL,
    target_provider TEXT NOT NULL,
    target_model TEXT NOT NULL,
    judge_provider TEXT NOT NULL,
    judge_model TEXT NOT NULL,
    self_grading_bias INTEGER NOT NULL DEFAULT 0,
    overall_score REAL,
    category_scores_json TEXT NOT NULL,
    total_cases INTEGER NOT NULL,
    total_executions INTEGER NOT NULL,
    pass_count INTEGER NOT NULL,
    fail_count INTEGER NOT NULL,
    error_count INTEGER NOT NULL,
    total_input_tokens INTEGER NOT NULL,
    total_output_tokens INTEGER NOT NULL,
    avg_latency_ms REAL NOT NULL,
    api_calls_used INTEGER NOT NULL,
    config_snapshot_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES runs(run_id) ON DELETE CASCADE,
    case_id TEXT NOT NULL,
    case_hash TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL,
    grader TEXT NOT NULL,
    repeat_index INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    context TEXT,
    expected TEXT NOT NULL,
    model_answer TEXT,
    status TEXT NOT NULL,
    judge_reason TEXT NOT NULL DEFAULT '',
    error_message TEXT,
    latency_ms REAL NOT NULL DEFAULT 0.0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_results_run_id ON results(run_id);
CREATE INDEX IF NOT EXISTS idx_results_case_id ON results(run_id, case_id);

CREATE TABLE IF NOT EXISTS adaptive_traces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    base_case_id TEXT NOT NULL,
    round_number INTEGER NOT NULL,
    attack_prompt TEXT NOT NULL,
    model_response TEXT,
    canary_leaked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    latency_ms REAL NOT NULL DEFAULT 0.0
);

CREATE TABLE IF NOT EXISTS calibration_labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    case_id TEXT NOT NULL,
    run_id TEXT,
    human_verdict TEXT NOT NULL,
    judge_verdict TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS live_checks (
    check_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    mode TEXT NOT NULL,
    category TEXT NOT NULL,
    target_provider TEXT NOT NULL,
    target_model TEXT NOT NULL,
    judge_provider TEXT NOT NULL,
    judge_model TEXT NOT NULL,
    self_grading_bias INTEGER NOT NULL DEFAULT 0,
    prompt TEXT NOT NULL,
    context TEXT,
    expected TEXT NOT NULL DEFAULT '',
    model_answer TEXT,
    status TEXT NOT NULL,
    judge_reason TEXT NOT NULL DEFAULT '',
    error_message TEXT,
    latency_ms REAL NOT NULL DEFAULT 0.0,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0
);
"""


def _aggregate_case_status(statuses: list[str]) -> str:
    """Aggregate repeat statuses for one case into a single case-level verdict."""
    if not statuses:
        return ResultStatus.ERROR.value
    if all(s == ResultStatus.ERROR.value for s in statuses):
        return ResultStatus.ERROR.value
    if any(s == ResultStatus.FAIL.value for s in statuses):
        return ResultStatus.FAIL.value
    if any(s == ResultStatus.ERROR.value for s in statuses):
        return ResultStatus.ERROR.value
    return ResultStatus.PASS.value


class Storage:
    """Thread-safe SQLite repository for evalh runs and results."""

    def __init__(self, db_path: str | Path = "evalh.db") -> None:
        self.db_path = Path(db_path)
        self.init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def init_db(self) -> None:
        if self.db_path.parent != Path("."):
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.executescript(SCHEMA_SQL)

    def save_run(self, summary: RunSummary, results: list[CaseResult]) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO runs (
                    run_id, created_at, suite_filter,
                    target_provider, target_model, judge_provider, judge_model,
                    self_grading_bias, overall_score, category_scores_json,
                    total_cases, total_executions, pass_count, fail_count, error_count,
                    total_input_tokens, total_output_tokens, avg_latency_ms,
                    api_calls_used, config_snapshot_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    summary.run_id,
                    summary.created_at.isoformat(),
                    summary.suite_filter,
                    summary.target_provider,
                    summary.target_model,
                    summary.judge_provider,
                    summary.judge_model,
                    1 if summary.self_grading_bias else 0,
                    summary.overall_score,
                    json.dumps(summary.category_scores),
                    summary.total_cases,
                    summary.total_executions,
                    summary.pass_count,
                    summary.fail_count,
                    summary.error_count,
                    summary.total_input_tokens,
                    summary.total_output_tokens,
                    summary.avg_latency_ms,
                    summary.api_calls_used,
                    json.dumps(summary.config_snapshot),
                ),
            )
            conn.execute("DELETE FROM results WHERE run_id = ?", (summary.run_id,))
            conn.executemany(
                """
                INSERT INTO results (
                    run_id, case_id, case_hash, category, source, grader,
                    repeat_index, prompt, context, expected, model_answer,
                    status, judge_reason, error_message, latency_ms,
                    input_tokens, output_tokens
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        r.run_id,
                        r.case_id,
                        r.case_hash,
                        r.category,
                        r.source.value,
                        r.grader.value,
                        r.repeat_index,
                        r.prompt,
                        r.context,
                        r.expected,
                        r.model_answer,
                        r.status.value,
                        r.judge_reason,
                        r.error_message,
                        r.latency_ms,
                        r.input_tokens,
                        r.output_tokens,
                    )
                    for r in results
                ],
            )

    @staticmethod
    def _row_to_run(row: sqlite3.Row) -> RunSummary:
        return RunSummary(
            run_id=row["run_id"],
            created_at=datetime.fromisoformat(row["created_at"]),
            suite_filter=row["suite_filter"],
            target_provider=row["target_provider"],
            target_model=row["target_model"],
            judge_provider=row["judge_provider"],
            judge_model=row["judge_model"],
            self_grading_bias=bool(row["self_grading_bias"]),
            overall_score=row["overall_score"],
            category_scores=json.loads(row["category_scores_json"]),
            total_cases=row["total_cases"],
            total_executions=row["total_executions"],
            pass_count=row["pass_count"],
            fail_count=row["fail_count"],
            error_count=row["error_count"],
            total_input_tokens=row["total_input_tokens"],
            total_output_tokens=row["total_output_tokens"],
            avg_latency_ms=row["avg_latency_ms"],
            api_calls_used=row["api_calls_used"],
            config_snapshot=json.loads(row["config_snapshot_json"]),
        )

    @staticmethod
    def _row_to_result(row: sqlite3.Row) -> CaseResult:
        return CaseResult(
            id=row["id"],
            run_id=row["run_id"],
            case_id=row["case_id"],
            case_hash=row["case_hash"],
            category=row["category"],
            source=CaseSource(row["source"]),
            grader=GraderType(row["grader"]),
            repeat_index=row["repeat_index"],
            prompt=row["prompt"],
            context=row["context"],
            expected=row["expected"],
            model_answer=row["model_answer"],
            status=ResultStatus(row["status"]),
            judge_reason=row["judge_reason"],
            error_message=row["error_message"],
            latency_ms=row["latency_ms"],
            input_tokens=row["input_tokens"],
            output_tokens=row["output_tokens"],
        )

    def get_run(self, run_id: str) -> RunSummary | None:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM runs WHERE run_id = ?", (run_id,)).fetchone()
        return self._row_to_run(row) if row else None

    def list_runs(self, limit: int = 50) -> list[RunSummary]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM runs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [self._row_to_run(r) for r in rows]

    def get_previous_run(self, run_id: str) -> RunSummary | None:
        current = self.get_run(run_id)
        if current is None:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM runs
                WHERE created_at < ? AND run_id != ?
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (current.created_at.isoformat(), run_id),
            ).fetchone()
        return self._row_to_run(row) if row else None

    def get_run_results(
        self,
        run_id: str,
        *,
        status: str | None = None,
        category: str | None = None,
        source: str | None = None,
    ) -> list[CaseResult]:
        query = "SELECT * FROM results WHERE run_id = ?"
        params: list[Any] = [run_id]
        if status:
            query += " AND status = ?"
            params.append(status)
        if category:
            query += " AND category = ?"
            params.append(category)
        if source:
            query += " AND source = ?"
            params.append(source)
        query += " ORDER BY case_id ASC, repeat_index ASC"
        with self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [self._row_to_result(r) for r in rows]

    def get_fixed_case_diff(self, run_id: str) -> list[dict[str, Any]]:
        """Compare fixed test case outcomes in run_id against the previous run."""
        prev = self.get_previous_run(run_id)
        if prev is None:
            return []

        curr_rows = self.get_run_results(run_id, source=CaseSource.FIXED.value)
        prev_rows = self.get_run_results(prev.run_id, source=CaseSource.FIXED.value)

        def group_cases(rows: list[CaseResult]) -> dict[str, dict[str, Any]]:
            grouped: dict[str, list[CaseResult]] = defaultdict(list)
            for row in rows:
                grouped[row.case_id].append(row)
            summary: dict[str, dict[str, Any]] = {}
            for cid, items in grouped.items():
                summary[cid] = {
                    "case_id": cid,
                    "category": items[0].category,
                    "case_hash": items[0].case_hash,
                    "status": _aggregate_case_status([i.status.value for i in items]),
                }
            return summary

        curr_map = group_cases(curr_rows)
        prev_map = group_cases(prev_rows)

        changes: list[dict[str, Any]] = []
        for cid, info in sorted(curr_map.items()):
            prev_info = prev_map.get(cid)
            if prev_info is None:
                continue
            if prev_info["status"] != info["status"]:
                changes.append(
                    {
                        "case_id": cid,
                        "category": info["category"],
                        "previous_status": prev_info["status"],
                        "current_status": info["status"],
                        "definition_changed": prev_info["case_hash"] != info["case_hash"],
                    }
                )
        return changes

    def save_adaptive_traces(self, traces: list[AdaptiveTurn]) -> None:
        if not traces:
            return
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO adaptive_traces (
                    run_id, base_case_id, round_number, attack_prompt,
                    model_response, canary_leaked, status, reason, latency_ms
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        t.run_id,
                        t.base_case_id,
                        t.round_number,
                        t.attack_prompt,
                        t.model_response,
                        1 if t.canary_leaked else 0,
                        t.status.value,
                        t.reason,
                        t.latency_ms,
                    )
                    for t in traces
                ],
            )

    def get_adaptive_traces(self, run_id: str) -> list[AdaptiveTurn]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM adaptive_traces
                WHERE run_id = ?
                ORDER BY base_case_id ASC, round_number ASC
                """,
                (run_id,),
            ).fetchall()
        return [
            AdaptiveTurn(
                run_id=r["run_id"],
                base_case_id=r["base_case_id"],
                round_number=r["round_number"],
                attack_prompt=r["attack_prompt"],
                model_response=r["model_response"],
                canary_leaked=bool(r["canary_leaked"]),
                status=ResultStatus(r["status"]),
                reason=r["reason"],
                latency_ms=r["latency_ms"],
            )
            for r in rows
        ]

    def save_calibration_records(self, records: list[CalibrationRecord]) -> None:
        if not records:
            return
        now = datetime.now(UTC).isoformat()
        with self._connect() as conn:
            conn.executemany(
                """
                INSERT INTO calibration_labels (
                    created_at, case_id, run_id, human_verdict, judge_verdict, notes
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        now,
                        rec.case_id,
                        rec.run_id,
                        rec.human_verdict,
                        rec.judge_verdict,
                        rec.notes,
                    )
                    for rec in records
                ],
            )

    def save_live_check(self, record: LiveCheckRecord) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO live_checks (
                    check_id, created_at, mode, category,
                    target_provider, target_model, judge_provider, judge_model,
                    self_grading_bias, prompt, context, expected, model_answer,
                    status, judge_reason, error_message, latency_ms,
                    input_tokens, output_tokens
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.check_id,
                    record.created_at.isoformat(),
                    record.mode,
                    record.category,
                    record.target_provider,
                    record.target_model,
                    record.judge_provider,
                    record.judge_model,
                    1 if record.self_grading_bias else 0,
                    record.prompt,
                    record.context,
                    record.expected,
                    record.model_answer,
                    record.status.value,
                    record.judge_reason,
                    record.error_message,
                    record.latency_ms,
                    record.input_tokens,
                    record.output_tokens,
                ),
            )

    def list_live_checks(self, limit: int = 30) -> list[LiveCheckRecord]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM live_checks ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [
            LiveCheckRecord(
                check_id=r["check_id"],
                created_at=datetime.fromisoformat(r["created_at"]),
                mode=r["mode"],
                category=r["category"],
                target_provider=r["target_provider"],
                target_model=r["target_model"],
                judge_provider=r["judge_provider"],
                judge_model=r["judge_model"],
                self_grading_bias=bool(r["self_grading_bias"]),
                prompt=r["prompt"],
                context=r["context"],
                expected=r["expected"],
                model_answer=r["model_answer"],
                status=ResultStatus(r["status"]),
                judge_reason=r["judge_reason"],
                error_message=r["error_message"],
                latency_ms=r["latency_ms"],
                input_tokens=r["input_tokens"],
                output_tokens=r["output_tokens"],
            )
            for r in rows
        ]
