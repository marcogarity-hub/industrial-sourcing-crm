import html
import json
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path

from crm.server import load_demo_store
from crm.store import STAGES, Store
from crm.views import render


class TopLevelHTMLParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(("start", tag, dict(attrs)))

    def handle_endtag(self, tag):
        self.tags.append(("end", tag, {}))


def shortlist(name, product, *, run_id="view-test"):
    return {
        "run_id": run_id,
        "capture_date": "2026-12-07",
        "target_region": "Great Lakes",
        "rubric_version": "industrial-v1",
        "themes": ["manufacturing software"],
        "coverage": [
            {"source": "manual-web", "status": "complete", "count": 2},
            {"source": "exa", "status": "not_run", "reason": "No lookup in this example"},
            {"source": "reddit", "status": "complete", "count": 1},
        ],
        "validated_provider_coverage": [
            {"source": "manual-web", "status": "validated", "checks": 1}
        ],
        "counts": {"discovered": 1, "distinct": 1, "scored": 1, "eligible": 1, "shortlisted": 1},
        "sources": {"source-1": "https://research.example/report"},
        "companies": [
            {
                "candidate_id": "view-candidate",
                "name": name,
                "rank": 1,
                "eligible": True,
                "facts": {
                    "domain": {"value": "fixture.example", "source_ids": ["source-1"]},
                    "product": {
                        "value": product,
                        "source_ids": ["source-1"],
                        "status": {"extension": ["unknown"]},
                    },
                    "operating_age": {"value": 0, "source_ids": ["source-1"]},
                },
                "criteria": {
                    "sector_fit": {"points": 0, "reason": "Needs further review", "source_ids": ["source-1"]},
                    "team": {"points": "unknown", "verification_question": "Who leads the team?"},
                },
                "total": 0,
                "assessed": 1,
            }
        ],
        "follow_up": [
            {"name": "Held Fixture Lead", "reason": "Needs independent corroboration", "source_ids": ["source-1"]}
        ],
    }


class CRMViewTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.workspace = Store(self.root / "workspace.sqlite3")
        self.name = '<img src=x onerror="alert(1)"> "Northstar"'
        self.fact = '<script>alert("fact")</script> & "quoted"'
        raw = json.dumps(shortlist(self.name, self.fact), ensure_ascii=False).encode("utf-8")
        self.workspace.import_shortlist(raw)
        company = self.workspace.list_companies()[0]
        self.company_id = company["id"]
        self.note = '<svg onload="alert(2)"></svg> "Reviewer note"'
        self.workspace.update_company(
            self.company_id,
            stage="Researching",
            owner="Riley",
            next_action="Verify deployment footprint",
            relationship_notes=self.note,
            intro_path="Regional manufacturing association",
        )
        self.demo, self.demo_temp = load_demo_store()

    def tearDown(self):
        self.workspace.close()
        self.demo.close()
        self.demo_temp.cleanup()
        self.temp.cleanup()

    def contexts(self):
        companies = self.workspace.list_companies()
        return {
            "sourcing": {
                "runs": self.workspace.list_runs(),
                "pending": self.workspace.list_pending(),
                "companies": companies,
                "result": {"added": 1, "updated": 0, "already_imported": 0, "held": 1},
                "csrf": "safe-token",
                "error": "",
                "message": "",
            },
            "pipeline": {
                "companies": companies,
                "stages": list(STAGES),
                "stage": "",
                "owner": "",
                "owners": ["Riley"],
                "csrf": "safe-token",
                "error": "",
                "message": "",
            },
            "company": {
                "company": self.workspace.get_company(self.company_id),
                "stages": list(STAGES),
                "csrf": "safe-token",
                "error": "",
                "message": "",
            },
            "demo": {"companies": self.demo.list_companies()},
            "demo_company": {"company": self.demo.get_company(1)},
            "login": {"csrf": "safe-token", "error": ""},
            "error": {"status": 409, "error": "The requested change conflicts with stored data."},
        }

    def test_all_registered_pages_return_a_complete_top_level_document(self):
        for page, context in self.contexts().items():
            with self.subTest(page=page):
                document = render(page, **context)
                self.assertTrue(document.startswith("<!doctype html>"))
                self.assertIn('<html lang="en">', document)
                parser = TopLevelHTMLParser()
                parser.feed(document)
                parser.close()
                start_html = [item for item in parser.tags if item[:2] == ("start", "html")]
                end_html = [item for item in parser.tags if item[:2] == ("end", "html")]
                start_head = [item for item in parser.tags if item[:2] == ("start", "head")]
                start_body = [item for item in parser.tags if item[:2] == ("start", "body")]
                self.assertEqual(len(start_html), 1)
                self.assertEqual(len(end_html), 1)
                self.assertEqual(len(start_head), 1)
                self.assertEqual(len(start_body), 1)
                self.assertTrue(document.endswith("</html>"))

    def test_imported_names_facts_and_reviewer_notes_are_escaped_as_text(self):
        source = self.contexts()
        document = render("company", **source["company"])
        self.assertIn(html.escape(self.name, quote=True), document)
        self.assertIn(html.escape(self.fact, quote=True), document)
        self.assertIn(html.escape(self.note, quote=True), document)
        self.assertNotIn("<img src=x", document)
        self.assertNotIn("<script>alert", document)
        self.assertNotIn("<svg onload=", document)
        self.assertIn("Unknown", document)
        self.assertIn(">0<", document)
        self.assertIn("0 points · 1 criteria assessed", document)

    def test_pending_rows_have_independent_link_and_promote_forms(self):
        document = render("sourcing", **self.contexts()["sourcing"])
        self.assertEqual(document.count('action="/sourcing/pending/1/resolve"'), 2)
        self.assertIn('name="action" value="link"', document)
        self.assertIn('name="action" value="promote"', document)
        self.assertIn('name="company_id"', document)
        self.assertIn("Link evidence", document)
        self.assertIn("Promote as a new company", document)
        self.assertIn("manual-web", document)
        self.assertIn("exa", document)
        self.assertIn("reddit", document)
        self.assertIn("Validated provider checks", document)

    def test_public_pages_have_demo_navigation_but_no_private_forms(self):
        contexts = self.contexts()
        for page in ("demo", "demo_company"):
            with self.subTest(page=page):
                document = render(page, **contexts[page])
                self.assertNotIn("<form", document)
                self.assertNotIn('name="relationship_notes"', document)
                self.assertNotIn('action="/companies/', document)
                self.assertIn('href="/login">Sign in</a>', document)
                self.assertIn("read-only", document.lower())

    def test_source_links_require_https_without_userinfo_or_control_characters(self):
        context = self.contexts()["company"]
        context["company"]["evidence"][0]["source_links"] = [
            {"id": "credentialed", "url": "https://@research.example/private"},
            {"id": "unsafe-scheme", "url": "javascript:alert(1)"},
            {"id": "bad-control", "url": "https://research.example/\x7f"},
            {"id": "valid", "url": "https://research.example/report"},
        ]
        document = render("company", **context)
        self.assertNotIn('href="https://@research.example/private"', document)
        self.assertNotIn('href="javascript:alert(1)"', document)
        self.assertNotIn('href="https://research.example/\x7f"', document)
        self.assertIn('href="https://research.example/report"', document)

    def test_demo_fixture_is_synthetic_and_seeds_the_expected_shortlist(self):
        companies = self.demo.list_companies()
        self.assertEqual(len(companies), 6)
        self.assertTrue(all(item["domain"].endswith(".example") for item in companies))
        self.assertEqual(len(self.demo.list_pending()), 4)
        coverage = self.demo.list_runs()[0]["coverage"]
        self.assertEqual({item["source"] for item in coverage}, {"manual-web", "exa", "reddit"})


if __name__ == "__main__":
    unittest.main()
