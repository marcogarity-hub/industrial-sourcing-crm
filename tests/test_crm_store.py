import copy
import json
import tempfile
import unittest
from pathlib import Path

from crm.store import ConflictError, NotFoundError, STAGES, Store, StoreError


def shortlist(
    run_id="run-2026-12-07-a",
    *,
    name="Northstar Labs",
    domain="northstar.example",
    follow_up=True,
    capture_date="2026-12-07",
):
    """A compact payload with the same nested shape as the local replay."""
    sources = {
        "source-1": "https://research.example/article",
        "source-2": "https://directory.example/company",
    }
    companies = []
    if name is not None:
        facts = {
            "product": {"value": "Industrial workflow software", "source_ids": ["source-1"]},
            "domain": {"value": domain, "source_ids": ["source-2"] if domain else []},
        }
        criteria = {
            "sector": {"points": 2, "reason": "Fits the target sector", "source_ids": ["source-1"]},
            "team": {"points": "unknown", "verification_question": "Who leads the team?"},
        }
        companies.append(
            {
                "candidate_id": "candidate-1",
                "name": name,
                "rank": 1,
                "eligible": True,
                "facts": facts,
                "criteria": criteria,
                "total": 2,
                "assessed": 1,
            }
        )
    leads = [
        {"name": "Forgepath", "reason": "Needs a second source", "source_ids": ["source-1"]}
    ] if follow_up else []
    return {
        "run_id": run_id,
        "capture_date": capture_date,
        "target_region": "Great Lakes",
        "rubric_version": "2026-11-18",
        "themes": ["industrial automation", "supply chain"],
        "coverage": [
            {"source": "manual-web", "status": "complete", "count": 6},
            {"source": "exa", "status": "not_run", "reason": "Provider unavailable"},
        ],
        "validated_provider_coverage": [
            {"source": "manual-web", "status": "validated", "checks": 1}
        ],
        "counts": {
            "discovered": 2,
            "distinct": 2,
            "scored": 1 if companies else 0,
            "eligible": 1 if companies else 0,
            "shortlisted": len(companies),
        },
        "sources": sources,
        "companies": companies,
        "follow_up": leads if follow_up else [],
        "brief_limit": 6,
        "source_review_counts": {"reviewed": 1},
    }


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "crm.sqlite3"
        self.store = Store(self.db_path)

    def tearDown(self):
        self.temp_dir.cleanup()

    def encoded(self, data):
        return json.dumps(data, ensure_ascii=False).encode("utf-8")

    def test_replay_shape_and_identical_import_are_idempotent(self):
        data = shortlist()
        first = self.store.import_shortlist(self.encoded(data))

        self.assertEqual(first, {"added": 1, "updated": 0, "already_imported": 0, "held": 1})
        company = self.store.list_companies()[0]
        self.assertEqual(company["name"], "Northstar Labs")
        self.assertEqual(company["domain"], "northstar.example")
        self.assertEqual(company["latest_date"], "2026-12-07")
        self.assertTrue(company["created_at"].endswith("+00:00"))
        self.assertEqual(company["updated_at"], company["created_at"])
        detail = self.store.get_company(company["id"])
        self.assertEqual(len(detail["evidence"]), 1)
        self.assertEqual(len(detail["history"]), 1)
        self.assertEqual(detail["history"][0]["changed_at"], detail["created_at"])
        self.assertEqual(detail["evidence"][0]["criteria"]["team"]["points"], "unknown")
        self.assertEqual(detail["evidence"][0]["source_links"][0]["url"], "https://research.example/article")

        replay = self.store.import_shortlist(self.encoded(data))
        self.assertEqual(replay["already_imported"], 2)
        self.assertEqual(replay["added"], 0)
        self.assertEqual(replay["updated"], 0)
        self.assertEqual(replay["held"], 0)
        self.assertEqual(len(self.store.list_companies()), 1)
        after_replay = self.store.get_company(company["id"])
        self.assertEqual(len(after_replay["history"]), 1)
        self.assertEqual(after_replay["created_at"], detail["created_at"])
        self.assertEqual(after_replay["updated_at"], detail["updated_at"])

        runs = self.store.list_runs()
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["run_id"], data["run_id"])
        self.assertEqual(runs[0]["coverage"][1]["reason"], "Provider unavailable")

    def test_domain_match_normalizes_hostname_and_preserves_reviewer_fields(self):
        first = shortlist("run-one", name="Northstar Labs", domain="WWW.Northstar.Example", follow_up=False)
        self.store.import_shortlist(self.encoded(first))
        company_id = self.store.list_companies()[0]["id"]
        self.store.update_company(
            company_id,
            stage="Researching",
            owner="Reviewer",
            next_action="Confirm customer segment",
            relationship_notes="Met at a trade event",
            intro_path="Mutual contact",
        )

        second = shortlist(
            "run-two", name="Northstar Labs, Inc.", domain="northstar.example", follow_up=False,
            capture_date="2026-12-08"
        )
        result = self.store.import_shortlist(self.encoded(second))

        self.assertEqual(result, {"added": 0, "updated": 1, "already_imported": 0, "held": 0})
        companies = self.store.list_companies()
        self.assertEqual(len(companies), 1)
        self.assertEqual(companies[0]["domain"], "northstar.example")
        self.assertEqual(companies[0]["stage"], "Researching")
        self.assertEqual(companies[0]["owner"], "Reviewer")
        self.assertEqual(companies[0]["next_action"], "Confirm customer segment")
        detail = self.store.get_company(company_id)
        self.assertEqual([item["capture_date"] for item in detail["evidence"]], ["2026-12-07", "2026-12-08"])
        self.assertEqual(len(detail["history"]), 2)

    def test_domainless_same_name_is_held_then_linked(self):
        first = shortlist("run-one", name="Northstar Labs", domain=None, follow_up=False)
        self.store.import_shortlist(self.encoded(first))
        company_id = self.store.list_companies()[0]["id"]

        second = shortlist(
            "run-two", name="  NORTHSTAR   LABS  ", domain="WWW.Northstar.Example", follow_up=False,
            capture_date="2026-12-08"
        )
        result = self.store.import_shortlist(self.encoded(second))
        self.assertEqual(result["held"], 1)
        self.assertEqual(len(self.store.list_companies()), 1)
        pending = self.store.list_pending()
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]["name"], "  NORTHSTAR   LABS  ")
        self.assertIn("same name", pending[0]["reason"].lower())
        self.assertEqual(pending[0]["source_links"][0]["id"], "source-1")

        resolved_id = self.store.resolve_pending(pending[0]["id"], action="link", company_id=company_id)
        self.assertEqual(resolved_id, company_id)
        self.assertEqual(self.store.list_pending(), [])
        linked = self.store.get_company(company_id)
        self.assertEqual(linked["domain"], "northstar.example")
        self.assertEqual(len(linked["evidence"]), 2)

        later = shortlist(
            "run-three", name="Northstar Listing", domain="northstar.example", follow_up=False,
            capture_date="2026-12-09"
        )
        result = self.store.import_shortlist(self.encoded(later))
        self.assertEqual(result["updated"], 1)
        self.assertEqual(len(self.store.list_companies()), 1)
        self.assertEqual(len(self.store.get_company(company_id)["evidence"]), 3)

    def test_linking_an_unowned_alias_keeps_the_existing_verified_domain(self):
        first = shortlist("anchor", name="Northstar Labs", domain="northstar.example", follow_up=False)
        self.store.import_shortlist(self.encoded(first))
        company_id = self.store.list_companies()[0]["id"]
        held = shortlist("alias", name="Northstar Labs", domain="northstar-alias.example", follow_up=False)
        held["capture_date"] = "2026-12-08"
        self.store.import_shortlist(self.encoded(held))
        pending = self.store.list_pending()[0]

        self.store.resolve_pending(pending["id"], action="link", company_id=company_id)
        company = self.store.get_company(company_id)
        self.assertEqual(company["domain"], "northstar.example")
        self.assertEqual(len(company["evidence"]), 2)
        self.assertEqual(company["evidence"][-1]["facts"]["domain"]["value"], "northstar-alias.example")

        later = shortlist(
            "alias-research", name="Northstar Directory Listing", domain="northstar-alias.example",
            follow_up=False, capture_date="2026-12-09"
        )
        result = self.store.import_shortlist(self.encoded(later))
        self.assertEqual(result, {"added": 0, "updated": 1, "already_imported": 0, "held": 0})
        companies = self.store.list_companies()
        self.assertEqual(len(companies), 1)
        self.assertEqual(companies[0]["name"], "Northstar Labs")
        self.assertEqual(companies[0]["domain"], "northstar.example")
        self.assertEqual(len(self.store.get_company(company_id)["evidence"]), 3)

    def test_link_rejects_an_alias_owned_by_another_company(self):
        first = shortlist("northstar", name="Northstar Labs", domain="northstar.example", follow_up=False)
        second = shortlist("forgepath", name="Forgepath", domain="forgepath.example", follow_up=False)
        self.store.import_shortlist(self.encoded(first))
        self.store.import_shortlist(self.encoded(second))
        companies = {company["name"]: company["id"] for company in self.store.list_companies()}

        first_held = shortlist("northstar-alias", name="Northstar Labs", domain="shared-alias.example", follow_up=False)
        second_held = shortlist("forgepath-alias", name="Forgepath", domain="shared-alias.example", follow_up=False)
        self.store.import_shortlist(self.encoded(first_held))
        self.store.import_shortlist(self.encoded(second_held))
        pending_by_run = {item["run_id"]: item for item in self.store.list_pending()}

        self.store.resolve_pending(
            pending_by_run["northstar-alias"]["id"], action="link", company_id=companies["Northstar Labs"]
        )
        with self.assertRaises(ConflictError) as raised:
            self.store.resolve_pending(
                pending_by_run["forgepath-alias"]["id"], action="link", company_id=companies["Forgepath"]
            )
        self.assertIn(str(companies["Northstar Labs"]), str(raised.exception))
        self.assertEqual([item["run_id"] for item in self.store.list_pending()], ["forgepath-alias"])
        self.assertEqual(len(self.store.get_company(companies["Forgepath"])["evidence"]), 1)

    def test_follow_up_lead_can_be_promoted(self):
        data = shortlist("follow-up-only", name=None, domain=None, follow_up=True)
        result = self.store.import_shortlist(self.encoded(data))
        self.assertEqual(result["held"], 1)
        pending = self.store.list_pending()[0]

        company_id = self.store.resolve_pending(pending["id"], action="promote")
        company = self.store.get_company(company_id)
        self.assertEqual(company["name"], "Forgepath")
        self.assertIsNone(company["domain"])
        self.assertEqual(len(company["evidence"]), 1)
        self.assertEqual(company["evidence"][0]["reason"], "Needs a second source")
        self.assertEqual(len(company["history"]), 1)
        self.assertEqual(self.store.list_pending(), [])

    def test_changed_payload_for_existing_run_conflicts_without_writes(self):
        data = shortlist("fixed-run", follow_up=False)
        self.store.import_shortlist(self.encoded(data))
        changed = copy.deepcopy(data)
        changed["target_region"] = "Different region"

        with self.assertRaises(ConflictError):
            self.store.import_shortlist(self.encoded(changed))
        self.assertEqual(len(self.store.list_runs()), 1)
        self.assertEqual(len(self.store.list_companies()), 1)
        self.assertEqual(len(self.store.get_company(1)["evidence"]), 1)

    def test_malformed_payloads_are_rejected_without_writes(self):
        for raw in (b"{not-json", b"[]", b"{}"):
            with self.subTest(raw=raw), self.assertRaises(StoreError):
                self.store.import_shortlist(raw)

        lone_surrogate = self.encoded(shortlist("bad-unicode", follow_up=False)).replace(
            b"Northstar Labs", b"\\ud800"
        )
        with self.assertRaises(StoreError):
            self.store.import_shortlist(lone_surrogate)

        control_in_url = self.encoded(shortlist("control-url", follow_up=False)).replace(
            b"https://research.example/article", b"https://research.example/\\u0000article"
        )
        with self.assertRaises(StoreError):
            self.store.import_shortlist(control_in_url)

        bad_link = shortlist("bad-link", follow_up=False)
        bad_link["sources"]["source-1"] = "http://research.example/article"
        with self.assertRaises(StoreError):
            self.store.import_shortlist(self.encoded(bad_link))
        self.assertEqual(self.store.list_runs(), [])
        self.assertEqual(self.store.list_companies(), [])

    def test_nonfinite_and_deep_extension_values_are_rejected_without_writes(self):
        nonfinite = shortlist("nonfinite", follow_up=False)
        nonfinite["extension"] = {"exponent": 1}
        nonfinite_raw = self.encoded(nonfinite).replace(
            b'"exponent": 1', b'"exponent": 1e999'
        )
        with self.assertRaisesRegex(StoreError, "non-finite"):
            self.store.import_shortlist(nonfinite_raw)

        nested = shortlist("too-deep", follow_up=False)
        extension = None
        for _ in range(80):
            extension = [extension]
        nested["extension"] = extension
        with self.assertRaisesRegex(StoreError, "nesting"):
            self.store.import_shortlist(self.encoded(nested))

        self.assertEqual(self.store.list_runs(), [])
        self.assertEqual(self.store.list_companies(), [])

    def test_records_persist_across_store_instances_and_missing_ids_are_reported(self):
        self.store.import_shortlist(self.encoded(shortlist("persistent", follow_up=False)))
        company_id = self.store.list_companies()[0]["id"]
        self.store.update_company(
            company_id,
            stage="Contacted",
            owner="Reviewer",
            next_action="Send a note",
            relationship_notes="Warm intro available",
            intro_path="Alumni network",
        )

        reopened = Store(self.db_path)
        company = reopened.get_company(company_id)
        self.assertEqual(company["stage"], "Contacted")
        self.assertEqual(company["owner"], "Reviewer")
        self.assertEqual(company["relationship_notes"], "Warm intro available")
        self.assertEqual(company["history"][-1]["from_stage"], "New")
        self.assertEqual(company["history"][-1]["to_stage"], "Contacted")
        self.assertEqual(set(STAGES), {"New", "Researching", "Ready for outreach", "Contacted", "Passed"})
        with self.assertRaises(NotFoundError):
            reopened.get_company(9999)

    def test_promotion_with_duplicate_verified_domain_gives_actionable_conflict(self):
        existing = shortlist("existing", name="Northstar Labs", domain="northstar.example", follow_up=False)
        self.store.import_shortlist(self.encoded(existing))
        lead = shortlist("held", name="Northstar Labs", domain="held.example", follow_up=False)
        lead["capture_date"] = "2026-12-08"
        self.store.import_shortlist(self.encoded(lead))
        pending = self.store.list_pending()[0]

        other = shortlist("domain-owner", name="Forgepath", domain="held.example", follow_up=False)
        other["capture_date"] = "2026-12-09"
        self.store.import_shortlist(self.encoded(other))
        domain_owner_id = next(company["id"] for company in self.store.list_companies() if company["name"] == "Forgepath")

        with self.assertRaises(ConflictError) as raised:
            self.store.resolve_pending(pending["id"], action="promote")
        self.assertIn("link", str(raised.exception).lower())
        self.assertIn(str(domain_owner_id), str(raised.exception))
        existing_id = next(company["id"] for company in self.store.list_companies() if company["name"] == "Northstar Labs")
        with self.assertRaises(ConflictError) as raised:
            self.store.resolve_pending(pending["id"], action="link", company_id=existing_id)
        self.assertIn(str(domain_owner_id), str(raised.exception))
        self.assertEqual(len(self.store.list_pending()), 1)
        self.assertEqual(self.store.resolve_pending(pending["id"], action="link", company_id=domain_owner_id), domain_owner_id)

    def test_update_requires_valid_stage_and_text_fields(self):
        self.store.import_shortlist(self.encoded(shortlist("valid", follow_up=False)))
        company_id = self.store.list_companies()[0]["id"]
        with self.assertRaises(StoreError):
            self.store.update_company(
                company_id,
                stage="Queued",
                owner="",
                next_action="",
                relationship_notes="",
                intro_path="",
            )
        with self.assertRaisesRegex(StoreError, "UTF-8"):
            self.store.update_company(
                company_id,
                stage="New",
                owner="\ud800",
                next_action="",
                relationship_notes="",
                intro_path="",
            )
        with self.assertRaisesRegex(StoreError, "UTF-8"):
            self.store.list_companies(owner="\ud800")


if __name__ == "__main__":
    unittest.main()
