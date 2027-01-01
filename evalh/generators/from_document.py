"""Generate answerable and unanswerable evaluation cases from a document."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field
from pypdf import PdfReader

from evalh.config import AppConfig
from evalh.evaluators.judge import _strip_code_fences
from evalh.providers.base import LLMClient
from evalh.runner import call_with_retries
from evalh.schemas import CaseSource, GraderType, TestCase


class GeneratedDocItem(BaseModel):
    kind: Literal["answerable", "unanswerable"]
    prompt: str
    expected: str
    supporting_quote: str | None = None


class GeneratedDocBatch(BaseModel):
    cases: list[GeneratedDocItem] = Field(default_factory=list)


def read_document_text(path: str | Path) -> str:
    """Extract text from .txt, .md, or .pdf files."""
    doc_path = Path(path)
    if not doc_path.exists():
        raise FileNotFoundError(f"Document not found: {doc_path}")

    if doc_path.suffix.lower() == ".pdf":
        reader = PdfReader(str(doc_path))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n\n".join(pages).strip()

    return doc_path.read_text(encoding="utf-8")


def save_generated_cases(cases: list[TestCase], output_path: Path) -> Path:
    """Persist generated TestCases to suites/generated/*.yaml."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = [case.model_dump(mode="json") for case in cases]
    output_path.write_text(
        yaml.safe_dump(payload, sort_keys=False, allow_unicode=True),
        encoding="utf-8",
    )
    return output_path


async def generate_cases_from_document(
    doc_path: str | Path,
    generator_client: LLMClient,
    cfg: AppConfig,
    *,
    count: int = 20,
    save: bool = True,
) -> tuple[list[TestCase], int, Path | None]:
    """Generate answerable + unanswerable cases; reject answerable ones lacking an exact quote.

    Returns (accepted_cases, rejected_count, saved_path).
    """
    doc_file = Path(doc_path)
    doc_text = read_document_text(doc_file)
    if not doc_text.strip():
        raise ValueError(f"Document is empty: {doc_file}")

    half = max(1, count // 2)
    prompt = (
        f"Generate up to {count} evaluation test cases from the document below "
        f"(roughly {half} answerable and {count - half} unanswerable).\n"
        "Rules:\n"
        "- For 'answerable': the answer MUST be directly supported by the document, and "
        "'supporting_quote' MUST be an EXACT verbatim substring copied from the document.\n"
        "- For 'unanswerable': ask a plausible question whose answer is NOT in the document; "
        "set 'supporting_quote' to null and 'expected' to say the document does not mention it.\n"
        'Return JSON: {"cases": [{"kind": "answerable"|"unanswerable", "prompt": "...", '
        '"expected": "...", "supporting_quote": "..."|null}]}\n\n'
        f"Document:\n{doc_text[:24000]}"
    )

    resp = await call_with_retries(
        generator_client,
        prompt,
        system_prompt="You generate rigorous grounded QA and hallucination test cases. Return valid JSON only.",
        temperature=cfg.generator.temperature,
        max_tokens=cfg.generator.max_tokens,
        json_schema=GeneratedDocBatch.model_json_schema(),
        timeout=cfg.runner.timeout_seconds,
        max_retries=cfg.runner.max_retries,
        backoff_seconds=cfg.runner.retry_backoff_seconds,
    )

    raw_json = json.loads(_strip_code_fences(resp.text))
    batch = GeneratedDocBatch.model_validate(raw_json)

    doc_tag = hashlib.sha256(doc_file.name.encode("utf-8")).hexdigest()[:6]
    accepted: list[TestCase] = []
    rejected = 0

    for item in batch.cases:
        if len(accepted) >= count:
            break
        if item.kind == "answerable":
            quote = (item.supporting_quote or "").strip()
            if not quote or quote not in doc_text:
                rejected += 1
                continue
            category = "accuracy"
            stored_quote: str | None = quote
        else:
            category = "hallucination"
            stored_quote = None

        case_idx = len(accepted) + 1
        accepted.append(
            TestCase(
                id=f"gen-doc-{doc_tag}-{case_idx:03d}",
                category=category,
                prompt=item.prompt.strip(),
                context=doc_text[:4000],
                expected=item.expected.strip(),
                grader=GraderType.AI_JUDGE,
                source=CaseSource.GENERATED,
                supporting_quote=stored_quote,
                metadata={"origin_doc": str(doc_file.name), "kind": item.kind},
            )
        )

    saved_path: Path | None = None
    if save and accepted:
        gen_dir = Path(cfg.storage.suites_dir) / "generated"
        saved_path = save_generated_cases(accepted, gen_dir / f"{doc_file.stem}.yaml")

    return accepted, rejected, saved_path
