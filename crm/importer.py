"""Validation helpers for sourcing shortlist imports."""

from __future__ import annotations

import datetime as _datetime
import json
import math
import re
from urllib.parse import urlsplit


class ImportValidationError(ValueError):
    """Raised when a shortlist payload cannot be safely imported."""


_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")
_HOST_LABEL_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")
_MAX_JSON_DEPTH = 64
_RUN_FIELDS = (
    "run_id",
    "capture_date",
    "target_region",
    "rubric_version",
    "themes",
    "coverage",
    "validated_provider_coverage",
    "counts",
    "sources",
    "companies",
    "follow_up",
)


def _fail(where: str, problem: str) -> None:
    raise ImportValidationError(f"{where}: {problem}")


def _object_pairs_no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ImportValidationError(f"duplicate JSON object key: {key!r}")
        result[key] = value
    return result


def _parse_finite_float(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        _fail("shortlist", "contains a non-finite JSON number")
    return number


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _require_text(value, where: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        _fail(where, "must be text")
    if len(value) > 10_000:
        _fail(where, "is too long")
    if not allow_empty and not value.strip():
        _fail(where, "must not be empty")
    return value


def _require_id(value, where: str) -> str:
    text = _require_text(value, where)
    if not _ID_RE.fullmatch(text):
        _fail(where, "must be a short identifier containing only letters, digits, dot, underscore, colon, or hyphen")
    return text


def _require_list(value, where: str) -> list:
    if not isinstance(value, list):
        _fail(where, "must be a list")
    return value


def _check_https_url(value, where: str) -> str:
    text = _require_text(value, where)
    if any(char.isspace() or ord(char) < 0x20 or ord(char) == 0x7F for char in text):
        _fail(where, "must not contain whitespace or control characters")
    try:
        parsed = urlsplit(text)
    except ValueError:
        _fail(where, "must be an absolute HTTPS URL")
    if (
        parsed.scheme.lower() != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
    ):
        _fail(where, "must be an absolute HTTPS URL without embedded credentials")
    try:
        parsed.port
    except ValueError:
        _fail(where, "has an invalid port")
    return text


def normalize_domain(value: str) -> str:
    """Validate a bare DNS hostname and remove a leading www. for matching."""
    if not isinstance(value, str) or not value or value != value.strip():
        _fail("facts.domain.value", "must be a bare hostname")
    if any(char in value for char in "/\\:@?#") or any(char.isspace() for char in value):
        _fail("facts.domain.value", "must be a bare hostname without a scheme, path, or port")
    hostname = value[:-1] if value.endswith(".") else value
    if not hostname or len(hostname) > 253:
        _fail("facts.domain.value", "is not a valid hostname")
    labels = hostname.split(".")
    if len(labels) < 2 or any(not _HOST_LABEL_RE.fullmatch(label) for label in labels):
        _fail("facts.domain.value", "is not a valid hostname")
    normalized = hostname.lower().removeprefix("www.")
    if not normalized:
        _fail("facts.domain.value", "is not a valid hostname")
    return normalized


def _validate_coverage(rows, where: str, *, provider_rows: bool = False) -> None:
    for index, row in enumerate(_require_list(rows, where)):
        row_where = f"{where}[{index}]"
        if not isinstance(row, dict):
            _fail(row_where, "must be an object")
        _require_text(row.get("source"), f"{row_where}.source")
        _require_text(row.get("status"), f"{row_where}.status")
        number_key = "checks" if provider_rows else "count"
        if number_key in row and row[number_key] is not None:
            amount = row[number_key]
            if not _is_int(amount) or amount < 0:
                _fail(f"{row_where}.{number_key}", "must be a non-negative integer")
        if "reason" in row and row["reason"] is not None:
            _require_text(row["reason"], f"{row_where}.reason")
        if not provider_rows and row.get("count") is None and not row.get("reason"):
            _fail(row_where, "needs a count or a reason explaining the missing lookup")


def _validate_counts(counts, company_count: int) -> None:
    if not isinstance(counts, dict):
        _fail("counts", "must be an object")
    expected = ("discovered", "distinct", "scored", "eligible", "shortlisted")
    for key in expected:
        value = counts.get(key)
        if not _is_int(value) or value < 0:
            _fail(f"counts.{key}", "must be a non-negative integer")
    for key, value in counts.items():
        if not isinstance(key, str):
            _fail("counts", "keys must be text")
        if not _is_int(value) or value < 0:
            _fail(f"counts.{key}", "must be a non-negative integer")
    discovered, distinct, scored, eligible, shortlisted = (counts[key] for key in expected)
    if distinct > discovered or scored > distinct or eligible > scored or shortlisted > eligible:
        _fail("counts", "must satisfy discovered ≥ distinct ≥ scored ≥ eligible ≥ shortlisted")
    if shortlisted != company_count:
        _fail("counts.shortlisted", "must equal the number of shortlisted companies")


def _validate_sources(sources) -> dict[str, str]:
    if not isinstance(sources, dict):
        _fail("sources", "must be an object mapping source IDs to URLs")
    if len(sources) > 100_000:
        _fail("sources", "contains too many entries")
    validated = {}
    for source_id, url in sources.items():
        source_id = _require_id(source_id, "sources key")
        validated[source_id] = _check_https_url(url, f"sources.{source_id}")
    return validated


def _validate_refs(refs, sources: dict[str, str], where: str) -> list[str]:
    if refs is None:
        return []
    refs = _require_list(refs, where)
    seen = set()
    for index, source_id in enumerate(refs):
        source_id = _require_id(source_id, f"{where}[{index}]")
        if source_id not in sources:
            _fail(f"{where}[{index}]", f"references unknown source ID {source_id!r}")
        if source_id in seen:
            _fail(where, f"repeats source ID {source_id!r}")
        seen.add(source_id)
    return refs


def _validate_candidate(candidate, index: int, sources: dict[str, str]) -> None:
    where = f"companies[{index}]"
    if not isinstance(candidate, dict):
        _fail(where, "must be an object")
    _require_id(candidate.get("candidate_id"), f"{where}.candidate_id")
    _require_text(candidate.get("name"), f"{where}.name")
    rank = candidate.get("rank")
    if not _is_int(rank) or rank < 1:
        _fail(f"{where}.rank", "must be a positive integer")
    if not isinstance(candidate.get("eligible"), bool):
        _fail(f"{where}.eligible", "must be a boolean")
    facts = candidate.get("facts")
    if not isinstance(facts, dict):
        _fail(f"{where}.facts", "must be an object")
    for key, fact in facts.items():
        _require_id(key, f"{where}.facts key")
        fact_where = f"{where}.facts.{key}"
        if not isinstance(fact, dict) or "value" not in fact:
            _fail(fact_where, "must be an object with a value")
        _validate_refs(fact.get("source_ids", []), sources, f"{fact_where}.source_ids")
        if key == "domain" and fact.get("value") is not None and fact.get("source_ids"):
            if not isinstance(fact["value"], str):
                _fail(f"{fact_where}.value", "a cited domain must be text")
            normalize_domain(fact["value"])
    criteria = candidate.get("criteria")
    if not isinstance(criteria, dict):
        _fail(f"{where}.criteria", "must be an object")
    numeric_points = 0
    numeric_count = 0
    for key, criterion in criteria.items():
        _require_id(key, f"{where}.criteria key")
        criterion_where = f"{where}.criteria.{key}"
        if not isinstance(criterion, dict) or "points" not in criterion:
            _fail(criterion_where, "must be an object with points")
        points = criterion["points"]
        if _is_int(points) and 0 <= points <= 2:
            numeric_points += points
            numeric_count += 1
        elif points != "unknown":
            _fail(f"{criterion_where}.points", "must be an integer from 0 to 2 or 'unknown'")
        _validate_refs(criterion.get("source_ids", []), sources, f"{criterion_where}.source_ids")
        for text_key in ("reason", "verification_question"):
            if text_key in criterion and criterion[text_key] is not None:
                _require_text(criterion[text_key], f"{criterion_where}.{text_key}")
    if len(criteria) > 6:
        _fail(f"{where}.criteria", "must not contain more than six scoring criteria")
    if "total" in candidate:
        total = candidate["total"]
        if not _is_int(total) or total < 0 or total > 12:
            _fail(f"{where}.total", "must be an integer from 0 to 12")
    if "assessed" in candidate:
        assessed = candidate["assessed"]
        if not _is_int(assessed) or assessed < 0 or assessed > 6:
            _fail(f"{where}.assessed", "must be an integer from 0 to 6")
    if "total" in candidate and "assessed" in candidate:
        if candidate["total"] != numeric_points or candidate["assessed"] != numeric_count:
            _fail(f"{where}.total/assessed", "must match the numeric criterion points and count")


def _validate_follow_up(leads, sources: dict[str, str]) -> None:
    for index, lead in enumerate(_require_list(leads, "follow_up")):
        where = f"follow_up[{index}]"
        if not isinstance(lead, dict):
            _fail(where, "must be an object")
        _require_text(lead.get("name"), f"{where}.name")
        _require_text(lead.get("reason"), f"{where}.reason")
        _validate_refs(lead.get("source_ids", []), sources, f"{where}.source_ids")


def _preflight_json_values(value) -> None:
    """Bound arbitrary extension fields and reject strings unsafe to encode."""
    pending = [(value, "shortlist", 0)]
    while pending:
        item, where, depth = pending.pop()
        if depth > _MAX_JSON_DEPTH:
            _fail(where, f"JSON nesting must not exceed {_MAX_JSON_DEPTH} levels")
        if isinstance(item, str):
            if any(0xD800 <= ord(char) <= 0xDFFF for char in item):
                _fail(where, "contains an invalid Unicode surrogate")
        elif isinstance(item, list):
            pending.extend((child, f"{where}[{index}]", depth + 1) for index, child in enumerate(item))
        elif isinstance(item, dict):
            for key, child in item.items():
                pending.append((key, f"{where} key", depth + 1))
                pending.append((child, f"{where}.{key}", depth + 1))


def validate_shortlist(raw: bytes) -> dict:
    """Decode and validate a shortlist without changing its recorded values."""
    if not isinstance(raw, (bytes, bytearray, memoryview)):
        _fail("shortlist", "must be uploaded as bytes")
    try:
        text = bytes(raw).decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ImportValidationError("shortlist: must be valid UTF-8 JSON") from exc
    try:
        data = json.loads(
            text,
            object_pairs_hook=_object_pairs_no_duplicates,
            parse_constant=lambda value: _fail("shortlist", f"contains invalid JSON number {value}"),
            parse_float=_parse_finite_float,
        )
    except ImportValidationError:
        raise
    except (ValueError, RecursionError) as exc:
        raise ImportValidationError(f"shortlist: invalid JSON ({exc})") from exc
    if not isinstance(data, dict):
        _fail("shortlist", "top-level value must be an object")
    _preflight_json_values(data)
    for key in _RUN_FIELDS:
        if key not in data:
            _fail("shortlist", f"missing required field {key!r}")
    _require_id(data["run_id"], "run_id")
    capture_date = _require_text(data["capture_date"], "capture_date")
    try:
        parsed_date = _datetime.date.fromisoformat(capture_date)
    except ValueError as exc:
        raise ImportValidationError("capture_date: must be a real YYYY-MM-DD date") from exc
    if parsed_date.isoformat() != capture_date:
        _fail("capture_date", "must use YYYY-MM-DD format")
    _require_text(data["target_region"], "target_region")
    _require_text(data["rubric_version"], "rubric_version")
    themes = _require_list(data["themes"], "themes")
    for index, theme in enumerate(themes):
        _require_text(theme, f"themes[{index}]")
    companies = _require_list(data["companies"], "companies")
    if len(companies) > 100_000:
        _fail("companies", "contains too many candidates")
    sources = _validate_sources(data["sources"])
    candidate_ids = set()
    for index, candidate in enumerate(companies):
        _validate_candidate(candidate, index, sources)
        candidate_id = candidate["candidate_id"]
        if candidate_id in candidate_ids:
            _fail(f"companies[{index}].candidate_id", f"duplicates {candidate_id!r}")
        candidate_ids.add(candidate_id)
    _validate_counts(data["counts"], len(companies))
    _validate_coverage(data["coverage"], "coverage")
    _validate_coverage(data["validated_provider_coverage"], "validated_provider_coverage", provider_rows=True)
    _validate_follow_up(data["follow_up"], sources)
    return data


def verified_domain(candidate: dict) -> str | None:
    """Return the normalized domain only when its fact has cited evidence."""
    fact = candidate.get("facts", {}).get("domain")
    if not isinstance(fact, dict) or not fact.get("source_ids") or fact.get("value") is None:
        return None
    return normalize_domain(fact["value"])


def referenced_source_ids(record: dict, *, follow_up: bool = False) -> list[str]:
    """Return unique source IDs in first-citation order for one record."""
    refs = []
    if follow_up:
        refs.extend(record.get("source_ids", []))
    else:
        for fact in record.get("facts", {}).values():
            refs.extend(fact.get("source_ids", []))
        for criterion in record.get("criteria", {}).values():
            refs.extend(criterion.get("source_ids", []))
    return list(dict.fromkeys(refs))
