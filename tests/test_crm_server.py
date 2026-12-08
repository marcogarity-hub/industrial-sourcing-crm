import io
import json
import sqlite3
import tempfile
import unittest
import urllib.parse
from email.message import Message
from http.cookiejar import CookieJar
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request

from crm.server import CRMApplication, _OPERATIONAL_ERROR_MESSAGE, load_demo_store
from crm.store import Store, StoreOperationalError


def shortlist(run_id, name, *, domain=None):
    sources = {"source-1": "https://research.example/report"}
    facts = {"product": {"value": "Industrial tools", "source_ids": ["source-1"]}}
    if domain:
        facts["domain"] = {"value": domain, "source_ids": ["source-1"]}
    return {
        "run_id": run_id,
        "capture_date": "2026-12-07",
        "target_region": "Great Lakes",
        "rubric_version": "2026-11-18",
        "themes": ["automation"],
        "coverage": [{"source": "manual-web", "status": "complete", "count": 1}],
        "validated_provider_coverage": [],
        "counts": {"discovered": 1, "distinct": 1, "scored": 1, "eligible": 1, "shortlisted": 1},
        "sources": sources,
        "companies": [
            {
                "candidate_id": "candidate-1",
                "name": name,
                "rank": 1,
                "eligible": True,
                "facts": facts,
                "criteria": {"sector": {"points": 2, "reason": "Target fit", "source_ids": ["source-1"]}},
                "total": 2,
                "assessed": 1,
            }
        ],
        "follow_up": [],
    }


def shortlist_bytes(run_id, name, *, domain=None):
    return json.dumps(shortlist(run_id, name, domain=domain), ensure_ascii=False).encode("utf-8")


def multipart(fields, *, boundary="crm-test-boundary"):
    chunks = []
    for name, value in fields.items():
        if name == "shortlist":
            filename, content = value
            chunks.extend(
                [
                    f"--{boundary}\r\nContent-Disposition: form-data; name=\"shortlist\"; filename=\"{filename}\"\r\n".encode(),
                    b"Content-Type: application/json\r\n\r\n",
                    content,
                    b"\r\n",
                ]
            )
        else:
            chunks.extend(
                [
                    f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n".encode(),
                    value.encode("utf-8"),
                    b"\r\n",
                ]
            )
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


class FakeResponse:
    def __init__(self, headers):
        self.headers = Message()
        for name, value in headers:
            self.headers.add_header(name, value)

    def info(self):
        return self.headers


class TrappedInput:
    def __init__(self):
        self.read_called = False

    def read(self, size=-1):
        self.read_called = True
        raise AssertionError("private body was read before authorization")


class CRMServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.workspace = Store(root / "workspace.sqlite3")
        self.demo = Store(root / "demo.sqlite3")
        self.workspace.import_shortlist(shortlist_bytes("private-run", "Private Workshop", domain="private.example"))
        self.demo.import_shortlist(shortlist_bytes("demo-run", "Demo Workshop", domain="demo.example"))
        self.port = 8765
        self.jar = CookieJar()
        self.calls = []

        def render(page, **context):
            self.calls.append((page, context))
            return json.dumps({"page": page, "context": context}, ensure_ascii=False, sort_keys=True)

        self.app = CRMApplication(
            self.workspace,
            self.demo,
            password="private test password",
            renderer=render,
            host="127.0.0.1",
            port=self.port,
        )

    def tearDown(self):
        self.workspace.close()
        self.demo.close()
        self.temp.cleanup()

    def request(self, path, *, method="GET", body=b"", content_type="", host=None, input_stream=None, cookie_override=None):
        parts = urllib.parse.urlsplit(path)
        url = f"http://127.0.0.1:{self.port}{parts.path or '/'}"
        if parts.query:
            url += "?" + parts.query
        cookie_request = Request(url)
        if cookie_override is None:
            self.jar.add_cookie_header(cookie_request)
            headers = cookie_request.get_header("Cookie") or ""
        else:
            headers = cookie_override
        environ = {
            "REQUEST_METHOD": method,
            "PATH_INFO": parts.path or "/",
            "QUERY_STRING": parts.query,
            "SERVER_NAME": "127.0.0.1",
            "SERVER_PORT": str(self.port),
            "SERVER_PROTOCOL": "HTTP/1.1",
            "HTTP_HOST": host or f"127.0.0.1:{self.port}",
            "HTTP_COOKIE": headers,
            "CONTENT_TYPE": content_type,
            "CONTENT_LENGTH": str(len(body)),
            "wsgi.input": input_stream if input_stream is not None else io.BytesIO(body),
            "wsgi.url_scheme": "http",
        }
        response = {}

        def start_response(status, response_headers, exc_info=None):
            response["status"] = int(status.split(" ", 1)[0])
            response["headers"] = response_headers

        response["body"] = b"".join(self.app(environ, start_response))
        self.jar.extract_cookies(FakeResponse(response["headers"]), cookie_request)
        response["text"] = response["body"].decode("utf-8")
        if response["text"].startswith("{"):
            response["json"] = json.loads(response["text"])
        return response

    def form(self, path, fields, *, method="POST"):
        body = urllib.parse.urlencode(fields).encode("utf-8")
        return self.request(path, method=method, body=body, content_type="application/x-www-form-urlencoded")

    def login(self):
        page = self.request("/login")
        self.assertEqual(page["status"], 200)
        token = page["json"]["context"]["csrf"]
        result = self.form("/login", {"password": "private test password", "csrf": token})
        self.assertEqual(result["status"], 303)
        return token

    def csrf(self):
        response = self.request("/pipeline")
        self.assertEqual(response["status"], 200)
        return response["json"]["context"]["csrf"]

    def test_anonymous_private_requests_redirect_before_reading_bodies(self):
        private_get = self.request("/companies/1")
        self.assertEqual(private_get["status"], 302)
        self.assertEqual(private_get["headers"][0], ("Location", "/login"))
        self.assertNotIn("company", [page for page, _ in self.calls])

        trapped = TrappedInput()
        edit = self.request(
            "/companies/1/edit",
            method="POST",
            input_stream=trapped,
            content_type="application/x-www-form-urlencoded",
        )
        self.assertEqual(edit["status"], 303)
        self.assertFalse(trapped.read_called)

        upload = TrappedInput()
        imported = self.request(
            "/sourcing/import",
            method="POST",
            input_stream=upload,
            content_type="multipart/form-data; boundary=x",
        )
        self.assertEqual(imported["status"], 303)
        self.assertFalse(upload.read_called)
        self.assertEqual(self.workspace.get_company(1)["stage"], "New")

    def test_login_checks_csrf_rotates_the_session_and_sets_local_cookie_attributes(self):
        login = self.request("/login")
        self.assertEqual(login["status"], 200)
        cookie = next(value for name, value in login["headers"] if name == "Set-Cookie")
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Strict", cookie)
        self.assertIn("Path=/", cookie)
        self.assertNotIn("Secure", cookie)  # The default listener is plain local HTTP.
        old_token = cookie.split("=", 1)[1].split(";", 1)[0]
        csrf = login["json"]["context"]["csrf"]

        invalid = self.form("/login", {"password": "private test password", "csrf": "wrong"})
        self.assertEqual(invalid["status"], 403)
        self.assertIn("token", invalid["json"]["context"]["error"].lower())

        valid = self.form("/login", {"password": "private test password", "csrf": csrf})
        self.assertEqual(valid["status"], 303)
        new_cookie = next(value for name, value in valid["headers"] if name == "Set-Cookie")
        new_token = new_cookie.split("=", 1)[1].split(";", 1)[0]
        self.assertNotEqual(old_token, new_token)
        private = self.request("/companies/1")
        self.assertEqual(private["status"], 200)
        self.assertEqual(private["json"]["context"]["company"]["name"], "Private Workshop")
        self.assertIn(("Cache-Control", "no-store"), private["headers"])

    def test_demo_reads_its_own_store_when_private_id_overlaps(self):
        anonymous_root = self.request("/")
        self.assertEqual(anonymous_root["status"], 302)
        self.assertEqual(anonymous_root["headers"][0], ("Location", "/demo"))
        demo = self.request("/demo/companies/1")
        self.assertEqual(demo["status"], 200)
        company = demo["json"]["context"]["company"]
        self.assertEqual(company["name"], "Demo Workshop")
        self.assertNotIn("Private Workshop", demo["text"])
        self.assertEqual(self.request("/demo", host=f"localhost:{self.port}")["status"], 200)

        self.login()
        signed_in_root = self.request("/")
        self.assertEqual(signed_in_root["headers"][0], ("Location", "/pipeline"))
        still_demo = self.request("/demo/companies/1")
        self.assertEqual(still_demo["json"]["context"]["company"]["name"], "Demo Workshop")

    def test_authorized_operator_imports_multipart_bytes_and_changes_stage(self):
        self.login()
        csrf = self.csrf()
        imported = shortlist_bytes("new-run", "Élan Robotics", domain="elan.example")
        body, content_type = multipart({"csrf": csrf, "shortlist": ("shortlist.json", imported)})
        response = self.request("/sourcing/import", method="POST", body=body, content_type=content_type)
        self.assertEqual(response["status"], 200)
        self.assertEqual(response["json"]["page"], "sourcing")
        self.assertEqual(response["json"]["context"]["result"]["added"], 1)
        self.assertIn("Élan Robotics", [item["name"] for item in self.workspace.list_companies()])

        new_company = next(item for item in self.workspace.list_companies() if item["name"] == "Élan Robotics")
        csrf = self.csrf()
        edited = self.form(
            f"/companies/{new_company['id']}/edit",
            {
                "csrf": csrf,
                "stage": "Researching",
                "owner": "Riley",
                "next_action": "Verify deployment footprint",
                "relationship_notes": "Met at the regional forum",
                "intro_path": "Trade association contact",
            },
        )
        self.assertEqual(edited["status"], 200)
        self.assertEqual(edited["json"]["context"]["company"]["stage"], "Researching")
        stored = self.workspace.get_company(new_company["id"])
        self.assertEqual(stored["owner"], "Riley")
        self.assertEqual(stored["history"][-1]["to_stage"], "Researching")
        filtered = self.request("/pipeline?stage=Researching&owner=Riley")
        self.assertEqual([item["id"] for item in filtered["json"]["context"]["companies"]], [new_company["id"]])
        self.assertIn("Riley", filtered["json"]["context"]["owners"])

    def test_logout_invalidates_session_and_later_private_reads_redirect(self):
        self.login()
        old_cookie_request = Request(f"http://127.0.0.1:{self.port}/companies/1")
        self.jar.add_cookie_header(old_cookie_request)
        old_auth_cookie = old_cookie_request.get_header("Cookie")
        self.assertTrue(old_auth_cookie)
        csrf = self.csrf()
        logout = self.form("/logout", {"csrf": csrf})
        self.assertEqual(logout["status"], 303)
        clear_cookie = next(value for name, value in logout["headers"] if name == "Set-Cookie")
        self.assertIn("Max-Age=0", clear_cookie)
        self.assertEqual(self.request("/companies/1")["status"], 302)
        replay = self.request("/companies/1", cookie_override=old_auth_cookie)
        self.assertEqual(replay["status"], 302)
        demo = self.request("/demo")
        self.assertEqual(demo["status"], 200)
        self.assertNotIn("Private Workshop", demo["text"])

    def test_operational_store_failures_return_a_sanitized_500(self):
        self.login()
        cases = (
            sqlite3.OperationalError("secret sqlite path /private/workspace.db"),
            StoreOperationalError("secret sqlite path /private/workspace.db"),
        )
        for failure in cases:
            with self.subTest(error_type=type(failure).__name__), patch.object(
                self.workspace, "list_runs", side_effect=failure
            ):
                response = self.request("/sourcing")
                self.assertEqual(response["status"], 500)
                self.assertEqual(response["json"]["context"]["error"], _OPERATIONAL_ERROR_MESSAGE)
                self.assertNotIn("secret sqlite", response["text"])
                self.assertNotIn("workspace.db", response["text"])

    def test_operational_error_render_failure_uses_a_safe_fallback(self):
        self.login()
        original_renderer = self.app._renderer

        def renderer(page, **context):
            if page == "error":
                raise sqlite3.OperationalError("secret failure while rendering error")
            return original_renderer(page, **context)

        self.app._renderer = renderer
        with patch.object(self.workspace, "list_runs", side_effect=sqlite3.OperationalError("secret storage detail")):
            response = self.request("/sourcing")
        self.assertEqual(response["status"], 500)
        self.assertIn(_OPERATIONAL_ERROR_MESSAGE, response["text"])
        self.assertNotIn("secret", response["text"])

    def test_multipart_parser_preserves_uploaded_bytes(self):
        payload = b'{"name":"caf\xc3\xa9"}\r\n'
        body, content_type = multipart({"csrf": "token", "shortlist": ("data.json", payload)})
        form = self.app._parse_form(
            {
                "CONTENT_LENGTH": str(len(body)),
                "CONTENT_TYPE": content_type,
                "wsgi.input": io.BytesIO(body),
            },
            multipart=True,
        )
        self.assertEqual(form["shortlist"], payload)

    def test_conflicts_malformed_forms_and_bad_hosts_have_actionable_statuses(self):
        self.login()
        csrf = self.csrf()
        original = shortlist_bytes("same-run", "First Name")
        body, content_type = multipart({"csrf": csrf, "shortlist": ("one.json", original)})
        self.assertEqual(self.request("/sourcing/import", method="POST", body=body, content_type=content_type)["status"], 200)

        csrf = self.csrf()
        changed = shortlist_bytes("same-run", "Changed Name")
        body, content_type = multipart({"csrf": csrf, "shortlist": ("two.json", changed)})
        conflict = self.request("/sourcing/import", method="POST", body=body, content_type=content_type)
        self.assertEqual(conflict["status"], 409)
        self.assertIn("different content", conflict["json"]["context"]["error"])

        bad_form = self.request(
            "/companies/1/edit",
            method="POST",
            body=b"csrf=%ZZ",
            content_type="application/x-www-form-urlencoded",
        )
        self.assertEqual(bad_form["status"], 400)
        hostile = self.request("/demo", host="attacker.example:8765")
        self.assertEqual(hostile["status"], 400)
        whitespace_host = self.request("/demo", host="127.0.0.1:8765 ")
        self.assertEqual(whitespace_host["status"], 400)
        missing_port = self.request("/demo", host="127.0.0.1")
        self.assertEqual(missing_port["status"], 400)

    def test_ids_outside_sqlite_range_are_rejected_before_store_access(self):
        self.login()
        too_large = str(2**63)
        self.assertEqual(self.request(f"/companies/{too_large}")["status"], 404)
        self.assertEqual(self.request(f"/demo/companies/{too_large}")["status"], 404)

        csrf = self.csrf()
        response = self.form(
            "/sourcing/pending/1/resolve",
            {"csrf": csrf, "action": "link", "company_id": too_large},
        )
        self.assertEqual(response["status"], 400)
        self.assertIn("integer range", response["json"]["context"]["error"])

    def test_demo_factory_uses_a_temporary_store(self):
        fixture = Path(self.temp.name) / "fixture.json"
        fixture.write_bytes(shortlist_bytes("demo-factory", "Fixture Company"))
        demo_store, temporary_directory = load_demo_store(fixture)
        try:
            self.assertNotEqual(Path(demo_store.path).parent, Path(self.workspace.path).parent)
            self.assertEqual(demo_store.list_companies()[0]["name"], "Fixture Company")
        finally:
            demo_store.close()
            temporary_directory.cleanup()


if __name__ == "__main__":
    unittest.main()
