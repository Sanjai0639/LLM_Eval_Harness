"""Promote generated cases to fixed suites and calibrate judge vs human labels."""

from __future__ import annotations

import csv
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml

from evalh.schemas import CalibrationRecord, CaseSource, ResultStatus, TestCase
from evalh.storage import Storage, _aggregate_case_status


def promote_generated_case(case_id: str, suites_dir: str | Path = "suites") -> Path:
    """Move a generated case from suites/generated/*.yaml into its fixed category YAML."""
    base = Path(suites_dir)
    gen_dir = base / "generated"
    if not gen_dir.exists():
        raise FileNotFoundError(f"No generated suites directory found at {gen_dir}")

    found_case: TestCase | None = None
    source_file: Path | None = None
    remaining_items: list[dict[str, Any]] = []

    for yaml_file in sorted(gen_dir.glob("*.yaml")):
        raw = yaml.safe_load(yaml_file.read_text(encoding="utf-8")) or []
        kept: list[dict[str, Any]] = []
        for item in raw:
            if item.get("id") == case_id and found_case is None:
                found_case = TestCase.model_validate(item)
                source_file = yaml_file
            else:
                kept.append(item)
        if source_file == yaml_file:
            remaining_items = kept
            break

    if found_case is None or source_file is None:
        raise ValueError(f"Generated case ID {case_id!r} not found in {gen_dir}")

    target_file = base / f"{found_case.category}.yaml"
    existing: list[dict[str, Any]] = []
    if target_file.exists():
        existing = yaml.safe_load(target_file.read_text(encoding="utf-8")) or []

    if any(item.get("id") == found_case.id for item in existing):
        raise ValueError(f"Case ID {found_case.id!r} already exists in {target_file}")

    found_case.source = CaseSource.FIXED
    found_case.metadata["promoted_at"] = datetime.now(UTC).isoformat()
    existing.append(found_case.model_dump(mode="json"))

    target_file.write_text(
        yaml.safe_dump(existing, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
    )

    if remaining_items:
        source_file.write_text(
            yaml.safe_dump(remaining_items, sort_keys=False, allow_unicode=True),
            encoding="utf-8",
        )
    else:
        source_file.unlink()

    return target_file


def _load_raw_labels(labels_path: Path) -> list[dict[str, Any]]:
    suffix = labels_path.suffix.lower()
    text = labels_path.read_text(encoding="utf-8")
    if suffix == ".json":
        data = json.loads(text)
        if not isinstance(data, list):
            raise TypeError("JSON labels file must contain a list of records.")
        return data
    if suffix == ".csv":
        with labels_path.open("r", encoding="utf-8", newline="") as fh:
            return list(csv.DictReader(fh))
    data = yaml.safe_load(text) or []
    if not isinstance(data, list):
        raise TypeError("YAML labels file must contain a list of records.")
    return data


def _cohens_kappa(tp: int, tn: int, fp: int, fn: int) -> float:
    total = tp + tn + fp + fn
    if total == 0:
        return 0.0
    po = (tp + tn) / total
    p_yes_human = (tp + fn) / total
    p_yes_judge = (tp + fp) / total
    p_no_human = (tn + fp) / total
    p_no_judge = (tn + fn) / total
    pe = (p_yes_human * p_yes_judge) + (p_no_human * p_no_judge)
    if pe >= 1.0:
        return 1.0 if po == 1.0 else 0.0
    return round((po - pe) / (1.0 - pe), 4)


def calibrate_judge(
    labels_path: str | Path,
    storage: Storage,
) -> dict[str, Any]:
    """Compare human hand labels against judge verdicts and report agreement metrics."""
    path = Path(labels_path)
    if not path.exists():
        raise FileNotFoundError(f"Labels file not found: {path}")

    raw_items = _load_raw_labels(path)
    records: list[CalibrationRecord] = []
    runs = storage.list_runs(limit=20)

    for item in raw_items:
        case_id = str(item["case_id"]).strip()
        human = str(item["human_verdict"]).strip().lower()
        if human not in ("pass", "fail"):
            raise ValueError(f"Invalid human_verdict {human!r} for {case_id}")

        run_id = item.get("run_id")
        judge = item.get("judge_verdict")
        if judge is not None:
            judge = str(judge).strip().lower()
        else:
            # Look up judge verdict from DB
            target_run_id = run_id
            matched_rows = []
            if target_run_id:
                matched_rows = [
                    r for r in storage.get_run_results(str(target_run_id)) if r.case_id == case_id
                ]
            else:
                for r_sum in runs:
                    rows = [r for r in storage.get_run_results(r_sum.run_id) if r.case_id == case_id]
                    if rows:
                        target_run_id = r_sum.run_id
                        matched_rows = rows
                        break
            if not matched_rows:
                continue
            agg = _aggregate_case_status([r.status.value for r in matched_rows])
            if agg == ResultStatus.ERROR.value:
                continue
            judge = agg
            run_id = target_run_id

        if judge not in ("pass", "fail"):
            continue

        records.append(
            CalibrationRecord(
                case_id=case_id,
                run_id=str(run_id) if run_id else None,
                human_verdict=human,  # type: ignore[arg-type]
                judge_verdict=judge,  # type: ignore[arg-type]
                notes=str(item.get("notes") or ""),
            )
        )

    storage.save_calibration_records(records)

    tp = sum(1 for r in records if r.human_verdict == "pass" and r.judge_verdict == "pass")
    tn = sum(1 for r in records if r.human_verdict == "fail" and r.judge_verdict == "fail")
    fp = sum(1 for r in records if r.human_verdict == "fail" and r.judge_verdict == "pass")
    fn = sum(1 for r in records if r.human_verdict == "pass" and r.judge_verdict == "fail")
    total = len(records)
    agreement_pct = round(((tp + tn) / total) * 100.0, 2) if total else 0.0

    return {
        "total_compared": total,
        "agreement_pct": agreement_pct,
        "cohens_kappa": _cohens_kappa(tp, tn, fp, fn),
        "matrix": {
            "both_pass": tp,
            "both_fail": tn,
            "human_fail_judge_pass": fp,
            "human_pass_judge_fail": fn,
        },
    }
