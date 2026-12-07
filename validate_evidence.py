"""Validate a source review and emit the evidence available to downstream agents."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from unicodedata import category
from urllib.parse import urlsplit


DECISIONS = ("approved", "suspected_injection", "irrelevant", "insufficient", "conflicting")
FACT_FIELDS = {"domain", "product", "stage", "location", "size", "team", "progress"}


def require_fields(record, fields):
    if not isinstance(record, dict) or set(record) != fields:
        raise ValueError(f"Expected fields: {', '.join(sorted(fields))}")


def plain_text(value, max_length):
    if not isinstance(value, str) or not value.strip() or len(value) > max_length:
        raise ValueError("Expected a short, nonempty text field")
    if any(ch in "<>[]`" or category(ch).startswith("C") for ch in value) or "://" in value:
        raise ValueError("Text fields must use plain text without links or control characters")
    return value


def public_citation(url):
    parsed = urlsplit(url)
    if (
        parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
        or len(url) > 2048 or any(ch in "[]()<>`\\" or ch.isspace() or category(ch).startswith("C") for ch in url)
    ):
        raise ValueError("Citations must be plain HTTPS links from the source records")
    return url


def validate(raw_input, review):
    require_fields(review, {"input_sha256", "source_reviews", "leads"})
    digest = sha256(raw_input).hexdigest()
    if review["input_sha256"] != digest:
        raise ValueError("Review must match the current input. Review the new snapshot after any input changes")

    run = json.loads(raw_input)
    raw_sources = run["sources"]
    urls = {}
    for record in raw_sources:
        source_id = plain_text(record["id"], 100)
        if source_id in urls:
            raise ValueError("Source IDs must be unique")
        urls[source_id] = record["url"]

    reviews = review["source_reviews"]
    require_fields(reviews, set(urls))
    if any(decision not in DECISIONS for decision in reviews.values()):
        raise ValueError("Unknown source review decision")
    approved = {source_id for source_id, decision in reviews.items() if decision == "approved"}
    cited = set()

    def check_citations(ids):
        if not isinstance(ids, list) or not ids or any(
            not isinstance(source_id, str) or source_id not in approved for source_id in ids
        ):
            raise ValueError("Each lead and fact must cite approved source IDs")
        cited.update(ids)

    leads = review["leads"]
    if not isinstance(leads, list):
        raise ValueError("Leads must be a list")
    for lead in leads:
        require_fields(lead, {"name", "kind", "source_ids", "facts"})
        plain_text(lead["name"], 120)
        if lead["kind"] not in ("company", "founder_signal"):
            raise ValueError("Unknown lead kind")
        check_citations(lead["source_ids"])
        facts = lead["facts"]
        if not isinstance(facts, dict) or set(facts) - FACT_FIELDS:
            raise ValueError("Unknown lead fact field")
        for fact in facts.values():
            require_fields(fact, {"value", "source_ids"})
            plain_text(fact["value"], 240)
            check_citations(fact["source_ids"])

    coverage = Counter(
        (item["source"], item["status"]) for item in run.get("coverage", [])
        if item.get("source") in ("exa", "nsf", "reddit")
        and item.get("status") in ("results", "no_matches", "unavailable", "failed")
    )
    return {
        "input_sha256": digest,
        "target_region": plain_text(run.get("target_region", "United States"), 120),
        "rubric_version": plain_text(run.get("rubric_version", "industrial-v1"), 60),
        "coverage": [{"source": source, "status": status, "checks": count}
                     for (source, status), count in sorted(coverage.items())],
        "source_review_counts": dict(Counter(reviews.values())),
        "sources": {source_id: public_citation(urls[source_id]) for source_id in sorted(cited)},
        "leads": leads,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="raw input.json")
    parser.add_argument("review", type=Path, help="verification.json from the verification agent")
    args = parser.parse_args()
    try:
        verified = validate(args.input.read_bytes(), json.loads(args.review.read_bytes()))
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        parser.exit(1, f"Evidence validation failed: {error}\n")
    print(json.dumps(verified, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
