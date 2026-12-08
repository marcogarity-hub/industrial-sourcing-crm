"""SQLite persistence for sourcing runs, company evidence, and review decisions."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from .importer import ImportValidationError, normalize_domain, referenced_source_ids, validate_shortlist, verified_domain


STAGES = ("New", "Researching", "Ready for outreach", "Contacted", "Passed")


class StoreError(ValueError):
    """Invalid input or an invalid requested state change."""


class StoreOperationalError(RuntimeError):
    """Database or filesystem failure while reading or writing stored records."""


class ConflictError(StoreError):
    """A run ID or unique identity conflicts with stored data."""


class NotFoundError(StoreError):
    """A requested company or pending record does not exist."""


def _json_dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _json_load(value):
    return json.loads(value)


def _name_key(name: str) -> str:
    return " ".join(name.casefold().split())


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _positive_id(value, where: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        raise StoreError(f"{where} must be a positive integer")
    return value


def _require_text(value, where: str, *, allow_empty: bool = True) -> str:
    if not isinstance(value, str) or (not allow_empty and not value.strip()):
        raise StoreError(f"{where} must be text")
    try:
        value.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise StoreError(f"{where} must be valid UTF-8 text") from exc
    return value


class Store:
    """A persistent SQLite store; each operation opens and closes its own connection."""

    def __init__(self, path):
        raw_path = os.fspath(path)
        self._memory_keeper = None
        self._uri = False
        if raw_path == ":memory:":
            self.path = f"file:crm-{uuid.uuid4().hex}?mode=memory&cache=shared"
            self._uri = True
        else:
            self.path = raw_path
            if raw_path.startswith("file:"):
                self._uri = True
            else:
                try:
                    Path(raw_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
                except OSError as exc:
                    raise StoreOperationalError("CRM storage is unavailable.") from exc
        try:
            if self._uri and "mode=memory" in self.path:
                self._memory_keeper = self._open_connection()
                self._initialize(self._memory_keeper)
            else:
                with self._connection() as connection:
                    self._initialize(connection)
        except sqlite3.Error as exc:
            self.close()
            raise StoreOperationalError("CRM storage is unavailable.") from exc

    def close(self):
        """Release the shared-memory anchor, when this store uses an in-memory database."""
        if self._memory_keeper is not None:
            self._memory_keeper.close()
            self._memory_keeper = None

    def _open_connection(self):
        try:
            connection = sqlite3.connect(self.path, timeout=10, isolation_level=None, uri=self._uri)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            return connection
        except sqlite3.Error as exc:
            raise StoreOperationalError("CRM storage is unavailable.") from exc

    @contextmanager
    def _connection(self):
        connection = self._open_connection()
        try:
            yield connection
        finally:
            connection.close()

    @contextmanager
    def _write_transaction(self):
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            try:
                yield connection
                connection.commit()
            except Exception:
                connection.rollback()
                raise

    @staticmethod
    def _initialize(connection):
        stage_values = ", ".join("'" + stage.replace("'", "''") + "'" for stage in STAGES)
        connection.executescript(
            f"""
            CREATE TABLE IF NOT EXISTS runs (
                run_id TEXT PRIMARY KEY,
                payload_digest TEXT NOT NULL,
                capture_date TEXT NOT NULL,
                target_region TEXT NOT NULL,
                rubric_version TEXT NOT NULL,
                themes_json TEXT NOT NULL,
                counts_json TEXT NOT NULL,
                coverage_json TEXT NOT NULL,
                validated_provider_coverage_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS companies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                name_key TEXT NOT NULL,
                domain TEXT UNIQUE,
                stage TEXT NOT NULL CHECK (stage IN ({stage_values})),
                owner TEXT NOT NULL DEFAULT '',
                next_action TEXT NOT NULL DEFAULT '',
                relationship_notes TEXT NOT NULL DEFAULT '',
                intro_path TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS companies_name_key_idx ON companies(name_key);

            CREATE TABLE IF NOT EXISTS company_domains (
                domain TEXT PRIMARY KEY,
                company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS company_domains_company_idx ON company_domains(company_id);

            CREATE TABLE IF NOT EXISTS pending (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                reason TEXT NOT NULL,
                run_id TEXT NOT NULL REFERENCES runs(run_id),
                capture_date TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS evidence (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_id TEXT NOT NULL REFERENCES runs(run_id),
                company_id INTEGER REFERENCES companies(id),
                pending_id INTEGER REFERENCES pending(id) ON DELETE CASCADE,
                facts_json TEXT NOT NULL,
                criteria_json TEXT NOT NULL,
                total INTEGER,
                assessed INTEGER,
                reason TEXT,
                source_links_json TEXT NOT NULL,
                CHECK (
                    (company_id IS NOT NULL AND pending_id IS NULL)
                    OR (company_id IS NULL AND pending_id IS NOT NULL)
                )
            );
            CREATE INDEX IF NOT EXISTS evidence_company_idx ON evidence(company_id, id);
            CREATE INDEX IF NOT EXISTS evidence_pending_idx ON evidence(pending_id);

            CREATE TABLE IF NOT EXISTS stage_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                from_stage TEXT,
                to_stage TEXT NOT NULL CHECK (to_stage IN ({stage_values})),
                changed_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS stage_history_company_idx ON stage_history(company_id, id);
            """
        )

    @staticmethod
    def _source_links(record: dict, sources: dict, *, follow_up: bool = False) -> list[dict]:
        ids = referenced_source_ids(record, follow_up=follow_up)
        return [{"id": source_id, "url": sources[source_id]} for source_id in ids]

    @staticmethod
    def _insert_history(connection, company_id: int, from_stage: str | None, to_stage: str, changed_at=None):
        connection.execute(
            "INSERT INTO stage_history (company_id, from_stage, to_stage, changed_at) VALUES (?, ?, ?, ?)",
            (company_id, from_stage, to_stage, changed_at or _utc_now()),
        )

    @staticmethod
    def _domain_owner(connection, domain: str):
        return connection.execute(
            "SELECT company_id FROM company_domains WHERE domain = ?", (domain,)
        ).fetchone()

    @staticmethod
    def _insert_company(connection, *, name: str, domain: str | None) -> int:
        created_at = _utc_now()
        try:
            cursor = connection.execute(
                "INSERT INTO companies (name, name_key, domain, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (name, _name_key(name), domain, "New", created_at, created_at),
            )
            company_id = cursor.lastrowid
            if domain:
                connection.execute(
                    "INSERT INTO company_domains (domain, company_id) VALUES (?, ?)",
                    (domain, company_id),
                )
        except sqlite3.IntegrityError as exc:
            if domain:
                owner = Store._domain_owner(connection, domain)
                if owner:
                    raise ConflictError(
                        f"verified domain {domain!r} already belongs to company {owner['company_id']}; "
                        f"link the pending lead with action='link' and company_id={owner['company_id']}"
                    ) from exc
            raise ConflictError(f"could not create company: {exc}") from exc
        Store._insert_history(connection, company_id, None, "New", created_at)
        return company_id

    @staticmethod
    def _insert_evidence(
        connection,
        *,
        run_id: str,
        company_id: int | None,
        pending_id: int | None,
        facts: dict,
        criteria: dict,
        total: int | None,
        assessed: int | None,
        reason: str | None,
        source_links: list[dict],
    ):
        connection.execute(
            """INSERT INTO evidence
               (run_id, company_id, pending_id, facts_json, criteria_json, total, assessed, reason, source_links_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                run_id,
                company_id,
                pending_id,
                _json_dump(facts),
                _json_dump(criteria),
                total,
                assessed,
                reason,
                _json_dump(source_links),
            ),
        )

    @staticmethod
    def _insert_pending_evidence(connection, *, run_id, capture_date, name, reason, record, sources, follow_up=False):
        cursor = connection.execute(
            "INSERT INTO pending (name, reason, run_id, capture_date) VALUES (?, ?, ?, ?)",
            (name, reason, run_id, capture_date),
        )
        pending_id = cursor.lastrowid
        facts = {} if follow_up else record.get("facts", {})
        criteria = {} if follow_up else record.get("criteria", {})
        total = None if follow_up else record.get("total")
        assessed = None if follow_up else record.get("assessed")
        source_links = Store._source_links(record, sources, follow_up=follow_up)
        Store._insert_evidence(
            connection,
            run_id=run_id,
            company_id=None,
            pending_id=pending_id,
            facts=facts,
            criteria=criteria,
            total=total,
            assessed=assessed,
            reason=reason,
            source_links=source_links,
        )
        return pending_id

    def import_shortlist(self, raw: bytes) -> dict:
        try:
            data = validate_shortlist(raw)
        except ImportValidationError as exc:
            raise StoreError(str(exc)) from exc
        try:
            canonical = _json_dump(data).encode("utf-8")
        except (TypeError, ValueError, UnicodeEncodeError, RecursionError, OverflowError) as exc:
            raise StoreError("shortlist contains values that cannot be encoded safely") from exc
        digest = hashlib.sha256(canonical).hexdigest()
        row_count = len(data["companies"]) + len(data["follow_up"])
        result = {"added": 0, "updated": 0, "already_imported": 0, "held": 0}

        try:
            with self._write_transaction() as connection:
                prior = connection.execute(
                    "SELECT payload_digest FROM runs WHERE run_id = ?", (data["run_id"],)
                ).fetchone()
                if prior:
                    if prior["payload_digest"] != digest:
                        raise ConflictError(
                            f"run ID {data['run_id']!r} already exists with different content; use a new run ID"
                        )
                    result["already_imported"] = row_count
                    return result

                connection.execute(
                    """INSERT INTO runs
                       (run_id, payload_digest, capture_date, target_region, rubric_version, themes_json,
                        counts_json, coverage_json, validated_provider_coverage_json)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        data["run_id"],
                        digest,
                        data["capture_date"],
                        data["target_region"],
                        data["rubric_version"],
                        _json_dump(data["themes"]),
                        _json_dump(data["counts"]),
                        _json_dump(data["coverage"]),
                        _json_dump(data["validated_provider_coverage"]),
                    ),
                )

                for candidate in data["companies"]:
                    candidate_domain = verified_domain(candidate)
                    company = None
                    is_new_company = False
                    if candidate_domain:
                        company = self._domain_owner(connection, candidate_domain)
                    if company:
                        company_id = company["company_id"]
                        result["updated"] += 1
                    else:
                        same_name = connection.execute(
                            "SELECT id FROM companies WHERE name_key = ? ORDER BY id LIMIT 1",
                            (_name_key(candidate["name"]),),
                        ).fetchone()
                        if same_name:
                            reason = (
                                "A company with the same name exists, but verified-domain lookup did not resolve the identity. "
                                "Review and link it or confirm that it is distinct."
                            )
                            self._insert_pending_evidence(
                                connection,
                                run_id=data["run_id"],
                                capture_date=data["capture_date"],
                                name=candidate["name"],
                                reason=reason,
                                record=candidate,
                                sources=data["sources"],
                            )
                            result["held"] += 1
                            continue
                        company_id = self._insert_company(
                            connection, name=candidate["name"], domain=candidate_domain
                        )
                        result["added"] += 1
                        is_new_company = True
                    if not is_new_company:
                        connection.execute("UPDATE companies SET updated_at = ? WHERE id = ?", (_utc_now(), company_id))
                    self._insert_evidence(
                        connection,
                        run_id=data["run_id"],
                        company_id=company_id,
                        pending_id=None,
                        facts=candidate.get("facts", {}),
                        criteria=candidate.get("criteria", {}),
                        total=candidate.get("total"),
                        assessed=candidate.get("assessed"),
                        reason=None,
                        source_links=self._source_links(candidate, data["sources"]),
                    )

                for lead in data["follow_up"]:
                    self._insert_pending_evidence(
                        connection,
                        run_id=data["run_id"],
                        capture_date=data["capture_date"],
                        name=lead["name"],
                        reason=lead["reason"],
                        record=lead,
                        sources=data["sources"],
                        follow_up=True,
                    )
                    result["held"] += 1
        except sqlite3.IntegrityError as exc:
            raise ConflictError(f"shortlist could not be imported because a unique value conflicts: {exc}") from exc
        except sqlite3.Error as exc:
            raise StoreOperationalError("CRM storage is unavailable.") from exc
        return result

    def list_runs(self) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT run_id, capture_date, target_region, rubric_version, themes_json, counts_json,
                          coverage_json, validated_provider_coverage_json
                   FROM runs ORDER BY capture_date DESC, run_id"""
            ).fetchall()
        return [
            {
                "run_id": row["run_id"],
                "capture_date": row["capture_date"],
                "target_region": row["target_region"],
                "rubric_version": row["rubric_version"],
                "themes": _json_load(row["themes_json"]),
                "counts": _json_load(row["counts_json"]),
                "coverage": _json_load(row["coverage_json"]),
                "validated_provider_coverage": _json_load(row["validated_provider_coverage_json"]),
            }
            for row in rows
        ]

    def list_pending(self) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """SELECT p.id, p.name, p.reason, p.run_id, p.capture_date, e.source_links_json
                   FROM pending AS p LEFT JOIN evidence AS e ON e.pending_id = p.id
                   ORDER BY p.capture_date, p.id"""
            ).fetchall()
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "reason": row["reason"],
                "run_id": row["run_id"],
                "capture_date": row["capture_date"],
                "source_links": _json_load(row["source_links_json"]) if row["source_links_json"] else [],
            }
            for row in rows
        ]

    def _list_companies_with_connection(self, connection, stage: str = "", owner: str = "") -> list[dict]:
        _require_text(stage, "stage filter")
        _require_text(owner, "owner filter")
        if stage and stage not in STAGES:
            raise StoreError(f"unknown pipeline stage {stage!r}")
        query = """SELECT c.*,
                   (SELECT r.capture_date FROM evidence e JOIN runs r ON r.run_id = e.run_id
                    WHERE e.company_id = c.id ORDER BY r.capture_date DESC, e.id DESC LIMIT 1) AS latest_date,
                   (SELECT e.total FROM evidence e JOIN runs r ON r.run_id = e.run_id
                    WHERE e.company_id = c.id ORDER BY r.capture_date DESC, e.id DESC LIMIT 1) AS latest_total,
                   (SELECT e.assessed FROM evidence e JOIN runs r ON r.run_id = e.run_id
                    WHERE e.company_id = c.id ORDER BY r.capture_date DESC, e.id DESC LIMIT 1) AS latest_assessed
                   FROM companies AS c WHERE (? = '' OR c.stage = ?) AND (? = '' OR c.owner = ?)
                   ORDER BY c.name_key, c.name, c.id"""
        rows = connection.execute(query, (stage, stage, owner, owner)).fetchall()
        return [
            {
                "id": row["id"],
                "name": row["name"],
                "domain": row["domain"],
                "stage": row["stage"],
                "owner": row["owner"],
                "next_action": row["next_action"],
                "relationship_notes": row["relationship_notes"],
                "intro_path": row["intro_path"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
                "latest_date": row["latest_date"],
                "total": row["latest_total"],
                "assessed": row["latest_assessed"],
            }
            for row in rows
        ]

    def list_companies(self, stage: str = "", owner: str = "") -> list[dict]:
        with self._connection() as connection:
            return self._list_companies_with_connection(connection, stage=stage, owner=owner)

    def get_company(self, company_id: int) -> dict:
        company_id = _positive_id(company_id, "company_id")
        with self._connection() as connection:
            company = connection.execute("SELECT * FROM companies WHERE id = ?", (company_id,)).fetchone()
            if not company:
                raise NotFoundError(f"company {company_id} was not found")
            base = self._list_companies_with_connection(connection)
            record = next(item for item in base if item["id"] == company_id)
            evidence_rows = connection.execute(
                """SELECT e.run_id, r.capture_date, e.facts_json, e.criteria_json, e.total,
                          e.assessed, e.reason, e.source_links_json
                   FROM evidence AS e JOIN runs AS r ON r.run_id = e.run_id
                   WHERE e.company_id = ? ORDER BY r.capture_date, e.id""",
                (company_id,),
            ).fetchall()
            history_rows = connection.execute(
                "SELECT from_stage, to_stage, changed_at FROM stage_history WHERE company_id = ? ORDER BY id",
                (company_id,),
            ).fetchall()
        record["evidence"] = [
            {
                "run_id": row["run_id"],
                "capture_date": row["capture_date"],
                "facts": _json_load(row["facts_json"]),
                "criteria": _json_load(row["criteria_json"]),
                "total": row["total"],
                "assessed": row["assessed"],
                "reason": row["reason"],
                "source_links": _json_load(row["source_links_json"]),
            }
            for row in evidence_rows
        ]
        record["history"] = [
            {"from_stage": row["from_stage"], "to_stage": row["to_stage"], "changed_at": row["changed_at"]}
            for row in history_rows
        ]
        return record

    def update_company(
        self,
        company_id,
        *,
        stage,
        owner,
        next_action,
        relationship_notes,
        intro_path,
    ) -> None:
        company_id = _positive_id(company_id, "company_id")
        if not isinstance(stage, str) or stage not in STAGES:
            raise StoreError(f"stage must be one of: {', '.join(STAGES)}")
        text_values = {
            "owner": owner,
            "next_action": next_action,
            "relationship_notes": relationship_notes,
            "intro_path": intro_path,
        }
        normalized = {}
        for field, value in text_values.items():
            if value is None:
                normalized[field] = ""
            else:
                normalized[field] = _require_text(value, field)
                if len(normalized[field]) > 10_000:
                    raise StoreError(f"{field} is too long")
        try:
            with self._write_transaction() as connection:
                company = connection.execute("SELECT * FROM companies WHERE id = ?", (company_id,)).fetchone()
                if not company:
                    raise NotFoundError(f"company {company_id} was not found")
                changed = any(
                    (
                        company["stage"] != stage,
                        company["owner"] != normalized["owner"],
                        company["next_action"] != normalized["next_action"],
                        company["relationship_notes"] != normalized["relationship_notes"],
                        company["intro_path"] != normalized["intro_path"],
                    )
                )
                if changed:
                    changed_at = _utc_now()
                    connection.execute(
                        """UPDATE companies SET stage = ?, owner = ?, next_action = ?, relationship_notes = ?,
                                  intro_path = ?, updated_at = ? WHERE id = ?""",
                        (
                            stage,
                            normalized["owner"],
                            normalized["next_action"],
                            normalized["relationship_notes"],
                            normalized["intro_path"],
                            changed_at,
                            company_id,
                        ),
                    )
                    if company["stage"] != stage:
                        self._insert_history(connection, company_id, company["stage"], stage, changed_at)
        except sqlite3.Error as exc:
            raise StoreOperationalError("CRM storage is unavailable.") from exc

    def resolve_pending(self, pending_id, *, action, company_id=None) -> int:
        pending_id = _positive_id(pending_id, "pending_id")
        if action not in ("link", "promote"):
            raise StoreError("action must be 'link' or 'promote'")
        if action == "link":
            if company_id is None:
                raise StoreError("link requires company_id")
            company_id = _positive_id(company_id, "company_id")
        elif company_id is not None:
            raise StoreError("promote creates a new company; use action='link' with company_id to select an existing company")

        try:
            with self._write_transaction() as connection:
                pending = connection.execute("SELECT * FROM pending WHERE id = ?", (pending_id,)).fetchone()
                if not pending:
                    raise NotFoundError(f"pending lead {pending_id} was not found")
                evidence = connection.execute(
                    "SELECT * FROM evidence WHERE pending_id = ? ORDER BY id LIMIT 1", (pending_id,)
                ).fetchone()
                if not evidence:
                    raise StoreError(f"pending lead {pending_id} has no attached evidence")

                if action == "link":
                    target = connection.execute("SELECT id, domain FROM companies WHERE id = ?", (company_id,)).fetchone()
                    if not target:
                        raise NotFoundError(f"company {company_id} was not found")
                    facts = _json_load(evidence["facts_json"])
                    domain_fact = facts.get("domain") if isinstance(facts, dict) else None
                    evidence_domain = None
                    if isinstance(domain_fact, dict) and domain_fact.get("source_ids") and domain_fact.get("value") is not None:
                        evidence_domain = normalize_domain(domain_fact["value"])
                    if evidence_domain:
                        owner = self._domain_owner(connection, evidence_domain)
                        if owner and owner["company_id"] != company_id:
                            raise ConflictError(
                                f"cannot link: verified domain {evidence_domain!r} already belongs to company {owner['company_id']}; "
                                f"choose company {owner['company_id']} with action='link' or promote only after review"
                            )
                        if not owner:
                            connection.execute(
                                "INSERT INTO company_domains (domain, company_id) VALUES (?, ?)",
                                (evidence_domain, company_id),
                            )
                        if target["domain"] is None:
                            connection.execute(
                                "UPDATE companies SET domain = ?, updated_at = ? WHERE id = ?",
                                (evidence_domain, _utc_now(), company_id),
                            )
                    resolved_id = company_id
                else:
                    facts = _json_load(evidence["facts_json"])
                    domain_fact = facts.get("domain") if isinstance(facts, dict) else None
                    domain = None
                    if isinstance(domain_fact, dict) and domain_fact.get("source_ids") and domain_fact.get("value") is not None:
                        domain = normalize_domain(domain_fact["value"])
                    if domain:
                        owner = self._domain_owner(connection, domain)
                        if owner:
                            raise ConflictError(
                                f"cannot promote: verified domain {domain!r} already belongs to company {owner['company_id']}; "
                                f"resolve this lead with action='link' and company_id={owner['company_id']}"
                            )
                    resolved_id = self._insert_company(connection, name=pending["name"], domain=domain)

                if action == "link":
                    connection.execute(
                        "UPDATE companies SET updated_at = ? WHERE id = ?", (_utc_now(), resolved_id)
                    )

                connection.execute(
                    "UPDATE evidence SET company_id = ?, pending_id = NULL WHERE pending_id = ?",
                    (resolved_id, pending_id),
                )
                connection.execute("DELETE FROM pending WHERE id = ?", (pending_id,))
                return resolved_id
        except sqlite3.IntegrityError as exc:
            raise ConflictError(f"could not resolve pending lead because a unique value conflicts: {exc}") from exc
        except sqlite3.Error as exc:
            raise StoreOperationalError("CRM storage is unavailable.") from exc
