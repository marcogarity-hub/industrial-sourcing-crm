"""Small WSGI server for the private sourcing workspace and public demo."""

from __future__ import annotations

import hmac
import http.cookies
import html
import ipaddress
import os
import re
import secrets
import sqlite3
import socket
import tempfile
import threading
import time
from dataclasses import dataclass
from email import policy
from email.parser import BytesParser
from pathlib import Path
from typing import Callable
from urllib.parse import parse_qs, urlsplit

from .store import ConflictError, NotFoundError, STAGES, Store, StoreError, StoreOperationalError


SESSION_COOKIE = "crm_session"
DEFAULT_SESSION_TTL = 8 * 60 * 60
DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024
DEFAULT_DB_PATH = "~/.local/state/industrial-sourcing-crm/workspace.sqlite3"
_OPERATIONAL_ERROR_MESSAGE = "CRM storage is temporarily unavailable. Check the database file and permissions, then try again."
_COMPANY_PATH = re.compile(r"^/companies/([1-9][0-9]{0,18})$")
_COMPANY_EDIT_PATH = re.compile(r"^/companies/([1-9][0-9]{0,18})/edit$")
_PENDING_RESOLVE_PATH = re.compile(r"^/sourcing/pending/([1-9][0-9]{0,18})/resolve$")
_SQLITE_MAX_ID = 2**63 - 1


class BadRequest(ValueError):
    """A request was malformed or omitted required form data."""


@dataclass
class Session:
    csrf: str
    authenticated: bool
    expires_at: float


def _is_loopback(host: str) -> bool:
    if host.casefold() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def _store_identity(store: Store) -> str:
    raw = getattr(store, "path", "")
    if raw.startswith("file:") or raw == ":memory:":
        return raw
    try:
        return str(Path(raw).expanduser().resolve())
    except (OSError, TypeError):
        return str(raw)


def load_demo_store(fixture_path: str | os.PathLike | None = None) -> tuple[Store, tempfile.TemporaryDirectory]:
    """Import the reviewed synthetic fixture into its own disposable database."""
    path = Path(fixture_path) if fixture_path else Path(__file__).with_name("demo.json")
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise RuntimeError(f"cannot read the public demo fixture at {path}: {exc}") from exc

    directory = tempfile.TemporaryDirectory(prefix="sourcing-crm-demo-")
    try:
        store = Store(Path(directory.name) / "demo.sqlite3")
        store.import_shortlist(raw)
        return store, directory
    except Exception:
        directory.cleanup()
        raise


class CRMApplication:
    """WSGI router; tests can call it directly without opening a listening socket."""

    def __init__(
        self,
        workspace_store: Store,
        demo_store: Store,
        *,
        password: str,
        renderer: Callable[..., str] | None = None,
        stylesheet_path: str | os.PathLike | None = None,
        host: str = "127.0.0.1",
        port: int = 8765,
        session_ttl: int = DEFAULT_SESSION_TTL,
        max_body_bytes: int = DEFAULT_MAX_BODY_BYTES,
        secure_cookie: bool = False,
    ):
        if not isinstance(password, str) or not password:
            raise ValueError("CRM_PASSWORD must be a non-empty string")
        if workspace_store is demo_store or _store_identity(workspace_store) == _store_identity(demo_store):
            raise ValueError("workspace and demo must use separate Stores")
        if session_ttl < 1 or max_body_bytes < 1:
            raise ValueError("session lifetime and request size limit must be positive")
        if not isinstance(port, int) or not 0 <= port <= 65535:
            raise ValueError("port must be between 0 and 65535")

        self.workspace_store = workspace_store
        self.demo_store = demo_store
        self.password = password
        self._renderer = renderer
        self.stylesheet_path = Path(stylesheet_path) if stylesheet_path else Path(__file__).with_name("static") / "style.css"
        self.session_ttl = session_ttl
        self.max_body_bytes = max_body_bytes
        self.secure_cookie = secure_cookie
        self._session_lock = threading.RLock()
        self._sessions: dict[str, Session] = {}
        self._listener_port = port
        self._allowed_hosts: set[str] = set()
        self.configure_listener(host, port)

    def configure_listener(self, host: str, port: int, *, actual_name: str | None = None) -> None:
        """Set the Host names and port accepted by this app after binding."""
        names = {host.casefold()}
        loopback = _is_loopback(host)
        if loopback:
            names.update({"localhost", "127.0.0.1"})
        if actual_name and (not loopback or actual_name.casefold() in {"localhost", "127.0.0.1"}):
            names.add(actual_name.casefold())
        if not loopback:
            try:
                local_name = socket.gethostname()
                names.update({local_name.casefold(), socket.getfqdn(local_name).casefold()})
                for item in socket.getaddrinfo(local_name, None, type=socket.SOCK_STREAM):
                    names.add(item[4][0].split("%", 1)[0].casefold())
            except OSError:
                pass
        self._allowed_hosts = names
        self._listener_port = port

    def __call__(self, environ, start_response):
        method = (environ.get("REQUEST_METHOD") or "GET").upper()
        path = environ.get("PATH_INFO") or "/"

        if not self._valid_host(environ.get("HTTP_HOST", "")):
            return self._error(start_response, 400, "This Host header does not match the local server address.")

        token, session = self._session_from_request(environ)
        private = self._is_private_path(path)
        if private and not (session and session.authenticated):
            return self._redirect(start_response, "/login", 303 if method == "POST" else 302)

        try:
            if path == "/" and method == "GET":
                return self._redirect(start_response, "/pipeline" if session and session.authenticated else "/demo")
            if path == "/login":
                if method == "GET":
                    return self._get_login(start_response, token, session)
                if method == "POST":
                    return self._post_login(environ, start_response, token, session)
                return self._method_not_allowed(start_response, "GET, POST")
            if path == "/logout":
                if method != "POST":
                    return self._method_not_allowed(start_response, "POST")
                return self._post_logout(environ, start_response, token, session)
            if path == "/sourcing":
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                return self._get_sourcing(start_response, session)
            if path == "/sourcing/import":
                if method != "POST":
                    return self._method_not_allowed(start_response, "POST")
                return self._post_import(environ, start_response, session)
            if path == "/pipeline":
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                return self._get_pipeline(environ, start_response, session)
            company_match = _COMPANY_PATH.fullmatch(path)
            if company_match:
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                company_id = self._path_id(company_match.group(1))
                if company_id is None:
                    return self._error(start_response, 404, "That company was not found.")
                return self._get_company(start_response, session, company_id)
            edit_match = _COMPANY_EDIT_PATH.fullmatch(path)
            if edit_match:
                if method != "POST":
                    return self._method_not_allowed(start_response, "POST")
                company_id = self._path_id(edit_match.group(1))
                if company_id is None:
                    return self._error(start_response, 404, "That company was not found.")
                return self._post_company_edit(environ, start_response, session, company_id)
            pending_match = _PENDING_RESOLVE_PATH.fullmatch(path)
            if pending_match:
                if method != "POST":
                    return self._method_not_allowed(start_response, "POST")
                pending_id = self._path_id(pending_match.group(1))
                if pending_id is None:
                    return self._error(start_response, 404, "That pending record was not found.")
                return self._post_pending_resolve(environ, start_response, session, pending_id)
            if path == "/demo":
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                return self._get_demo(start_response)
            if path.startswith("/demo/companies/"):
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                match = re.fullmatch(r"/demo/companies/([1-9][0-9]*)", path)
                if not match:
                    return self._error(start_response, 404, "That demo company was not found.")
                company_id = self._path_id(match.group(1)) if len(match.group(1)) <= 19 else None
                if company_id is None:
                    return self._error(start_response, 404, "That demo company was not found.")
                return self._get_demo_company(start_response, company_id)
            if path == "/static/style.css":
                if method != "GET":
                    return self._method_not_allowed(start_response, "GET")
                return self._get_stylesheet(start_response)
            return self._error(start_response, 404, "That page was not found.")
        except BadRequest as exc:
            return self._request_error(start_response, session, path, 400, str(exc))
        except ConflictError as exc:
            return self._request_error(start_response, session, path, 409, str(exc))
        except NotFoundError as exc:
            return self._error(start_response, 404, str(exc))
        except StoreOperationalError:
            return self._error(start_response, 500, _OPERATIONAL_ERROR_MESSAGE)
        except (sqlite3.Error, OSError):
            return self._error(start_response, 500, _OPERATIONAL_ERROR_MESSAGE)
        except StoreError as exc:
            return self._request_error(start_response, session, path, 400, str(exc))

    @staticmethod
    def _is_private_path(path: str) -> bool:
        return (
            path == "/sourcing"
            or path.startswith("/sourcing/")
            or path == "/pipeline"
            or path == "/companies"
            or path.startswith("/companies/")
            or path == "/logout"
        )

    def _valid_host(self, raw_host: str) -> bool:
        if not raw_host or len(raw_host) > 255:
            return False
        if any(ord(character) <= 32 or ord(character) == 127 for character in raw_host):
            return False
        try:
            parsed = urlsplit("//" + raw_host)
            port = parsed.port
        except ValueError:
            return False
        if parsed.username is not None or parsed.password is not None or parsed.path or parsed.query or parsed.fragment:
            return False
        if port is None:
            port = 80
        if parsed.hostname is None or port != self._listener_port:
            return False
        return parsed.hostname.casefold() in self._allowed_hosts

    @staticmethod
    def _path_id(raw: str) -> int | None:
        value = int(raw)
        return value if value <= _SQLITE_MAX_ID else None

    def _session_from_request(self, environ) -> tuple[str | None, Session | None]:
        raw_cookie = environ.get("HTTP_COOKIE", "")
        cookie = http.cookies.SimpleCookie()
        try:
            cookie.load(raw_cookie)
        except http.cookies.CookieError:
            return None, None
        morsel = cookie.get(SESSION_COOKIE)
        if morsel is None or len(morsel.value) > 128:
            return None, None
        supplied = morsel.value
        try:
            supplied_bytes = supplied.encode("ascii")
        except UnicodeEncodeError:
            return None, None
        now = time.monotonic()
        with self._session_lock:
            for known, current in list(self._sessions.items()):
                if current.expires_at <= now:
                    self._sessions.pop(known, None)
                    continue
                if hmac.compare_digest(known.encode("ascii"), supplied_bytes):
                    current.expires_at = now + self.session_ttl
                    return known, current
        return None, None

    def _new_session(self, authenticated: bool) -> tuple[str, Session]:
        token = secrets.token_urlsafe(32)
        current = Session(secrets.token_urlsafe(32), authenticated, time.monotonic() + self.session_ttl)
        with self._session_lock:
            now = time.monotonic()
            for old_token, old_session in list(self._sessions.items()):
                if old_session.expires_at <= now:
                    self._sessions.pop(old_token, None)
            if len(self._sessions) >= 4096:
                oldest = min(self._sessions, key=lambda item: self._sessions[item].expires_at)
                self._sessions.pop(oldest, None)
            self._sessions[token] = current
        return token, current

    def _delete_session(self, token: str | None) -> None:
        if token:
            with self._session_lock:
                self._sessions.pop(token, None)

    def _cookie_header(self, token: str, *, clear: bool = False) -> tuple[str, str]:
        value = "" if clear else token
        attributes = f"{SESSION_COOKIE}={value}; Path=/; HttpOnly; SameSite=Strict; Max-Age={0 if clear else self.session_ttl}"
        if self.secure_cookie:
            attributes += "; Secure"
        return "Set-Cookie", attributes

    def _read_body(self, environ) -> bytes:
        raw_length = environ.get("CONTENT_LENGTH", "")
        if not raw_length or len(raw_length) > 16 or not raw_length.isascii() or not raw_length.isdigit():
            raise BadRequest("A valid Content-Length is required for form submissions; reload the page and try again.")
        length = int(raw_length)
        if length > self.max_body_bytes:
            raise BadRequest(f"Request body is too large; the limit is {self.max_body_bytes} bytes.")
        stream = environ.get("wsgi.input")
        if stream is None:
            raise BadRequest("The request body is missing; reload the page and try again.")
        try:
            raw = stream.read(length)
        except (OSError, ValueError) as exc:
            raise BadRequest("The request body could not be read; reload the page and try again.") from exc
        if not isinstance(raw, bytes) or len(raw) != length:
            raise BadRequest("The request body ended early; reload the page and submit it again.")
        return raw

    @staticmethod
    def _parse_urlencoded(raw: bytes) -> dict[str, str]:
        try:
            source = raw.decode("ascii")
        except UnicodeDecodeError as exc:
            raise BadRequest("Form fields must use UTF-8 URL encoding.") from exc
        if re.search(r"%(?![0-9A-Fa-f]{2})", source):
            raise BadRequest("The form contains an invalid percent escape.")
        try:
            values = parse_qs(source, keep_blank_values=True, strict_parsing=True, max_num_fields=100, encoding="utf-8", errors="strict")
        except (ValueError, UnicodeDecodeError) as exc:
            raise BadRequest("The form fields are malformed; reload the page and try again.") from exc
        if any(len(items) != 1 for items in values.values()):
            raise BadRequest("The form contains a repeated field; submit each field once.")
        return {key: items[0] for key, items in values.items()}

    def _parse_form(self, environ, *, multipart: bool = False) -> dict[str, str | bytes]:
        raw = self._read_body(environ)
        content_type = environ.get("CONTENT_TYPE", "")
        media_type = content_type.split(";", 1)[0].strip().casefold()
        if multipart:
            if media_type != "multipart/form-data":
                raise BadRequest("Upload the shortlist as a multipart form with a file field named 'shortlist'.")
            try:
                ascii_type = content_type.encode("ascii")
            except UnicodeEncodeError as exc:
                raise BadRequest("The multipart Content-Type header is malformed.") from exc
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + ascii_type + b"\r\nMIME-Version: 1.0\r\n\r\n" + raw
            )
            if not message.is_multipart():
                raise BadRequest("The multipart upload is malformed; choose the file again and retry.")
            result: dict[str, str | bytes] = {}
            for part in message.iter_parts():
                if len(result) >= 100:
                    raise BadRequest("The multipart upload contains too many fields.")
                if part.get_content_disposition() != "form-data":
                    raise BadRequest("The multipart upload contains an invalid field.")
                name = part.get_param("name", header="content-disposition")
                if not name or name in result:
                    raise BadRequest("The multipart upload contains a missing or repeated field name.")
                payload = part.get_payload(decode=True)
                if payload is None:
                    payload = b""
                if name == "shortlist":
                    if not part.get_filename():
                        raise BadRequest("Choose a shortlist file in the 'shortlist' field.")
                    result[name] = payload
                else:
                    charset = (part.get_content_charset() or "utf-8").casefold().replace("_", "-")
                    if charset not in {"utf-8", "utf8"}:
                        raise BadRequest(f"Form field {name!r} must use UTF-8 text encoding.")
                    try:
                        result[name] = payload.decode(charset, errors="strict")
                    except (LookupError, UnicodeDecodeError) as exc:
                        raise BadRequest(f"Form field {name!r} is not valid text.") from exc
            return result
        if media_type != "application/x-www-form-urlencoded":
            raise BadRequest("Submit this form using application/x-www-form-urlencoded encoding.")
        return self._parse_urlencoded(raw)

    @staticmethod
    def _required(fields: dict[str, str | bytes], name: str) -> str:
        value = fields.get(name)
        if not isinstance(value, str):
            raise BadRequest(f"The required form field {name!r} is missing.")
        return value

    def _check_csrf(self, fields, session: Session | None) -> None:
        supplied = self._required(fields, "csrf")
        if session is None or not hmac.compare_digest(session.csrf.encode("utf-8"), supplied.encode("utf-8")):
            raise BadRequest("This form token is invalid or expired. Reload the page and try again.")

    def _get_login(self, start_response, token, session):
        if session and session.authenticated:
            return self._redirect(start_response, "/pipeline")
        set_cookie = None
        if session is None:
            token, session = self._new_session(False)
            set_cookie = self._cookie_header(token)
        return self._page(start_response, "login", {"csrf": session.csrf, "error": ""}, set_cookie=set_cookie)

    def _post_login(self, environ, start_response, token, session):
        fields = self._parse_form(environ)
        try:
            self._check_csrf(fields, session)
        except BadRequest as exc:
            return self._page(start_response, "login", {"csrf": session.csrf if session else "", "error": str(exc)}, status=403)
        supplied = self._required(fields, "password")
        if not hmac.compare_digest(supplied.encode("utf-8"), self.password.encode("utf-8")):
            if session is None:
                token, session = self._new_session(False)
            return self._page(
                start_response,
                "login",
                {"csrf": session.csrf, "error": "The password did not match. Check it and try again."},
                status=401,
                set_cookie=self._cookie_header(token) if token else None,
            )
        self._delete_session(token)
        new_token, _ = self._new_session(True)
        return self._redirect(start_response, "/pipeline", 303, set_cookie=self._cookie_header(new_token))

    def _post_logout(self, environ, start_response, token, session):
        fields = self._parse_form(environ)
        self._check_csrf(fields, session)
        self._delete_session(token)
        return self._redirect(start_response, "/login", 303, set_cookie=self._cookie_header("", clear=True))

    def _get_sourcing(self, start_response, session, *, result=None, error="", message="", status=200):
        context = {
            "runs": self.workspace_store.list_runs(),
            "pending": self.workspace_store.list_pending(),
            "companies": self.workspace_store.list_companies(),
            "result": result,
            "csrf": session.csrf,
            "error": error,
            "message": message,
        }
        return self._page(start_response, "sourcing", context, status=status)

    def _post_import(self, environ, start_response, session):
        fields = self._parse_form(environ, multipart=True)
        self._check_csrf(fields, session)
        shortlist = fields.get("shortlist")
        if not isinstance(shortlist, bytes):
            raise BadRequest("Choose a shortlist file in the 'shortlist' field.")
        result = self.workspace_store.import_shortlist(shortlist)
        return self._get_sourcing(start_response, session, result=result, message="Shortlist imported.")

    def _get_pipeline(self, environ, start_response, session):
        raw_query = environ.get("QUERY_STRING", "")
        if re.search(r"%(?![0-9A-Fa-f]{2})", raw_query):
            raise BadRequest("The pipeline filter contains an invalid percent escape.")
        try:
            query = parse_qs(raw_query, keep_blank_values=True, strict_parsing=True, max_num_fields=10, encoding="utf-8", errors="strict")
        except (ValueError, UnicodeDecodeError) as exc:
            raise BadRequest("Pipeline filters are malformed.") from exc
        if set(query) - {"stage", "owner"} or any(len(values) != 1 for values in query.values()):
            raise BadRequest("Use one stage filter and one owner filter at most.")
        stage = query.get("stage", [""])[0]
        owner = query.get("owner", [""])[0]
        all_companies = self.workspace_store.list_companies()
        companies = self.workspace_store.list_companies(stage=stage, owner=owner)
        context = {
            "companies": companies,
            "stages": list(STAGES),
            "stage": stage,
            "owner": owner,
            "owners": sorted({item["owner"] for item in all_companies if item["owner"]}),
            "csrf": session.csrf,
            "error": "",
            "message": "",
        }
        return self._page(start_response, "pipeline", context)

    def _get_company(self, start_response, session, company_id):
        context = {
            "company": self.workspace_store.get_company(company_id),
            "stages": list(STAGES),
            "csrf": session.csrf,
            "error": "",
            "message": "",
        }
        return self._page(start_response, "company", context)

    def _post_company_edit(self, environ, start_response, session, company_id):
        fields = self._parse_form(environ)
        self._check_csrf(fields, session)
        values = {
            field: self._required(fields, field)
            for field in ("stage", "owner", "next_action", "relationship_notes", "intro_path")
        }
        self.workspace_store.update_company(company_id, **values)
        context = {
            "company": self.workspace_store.get_company(company_id),
            "stages": list(STAGES),
            "csrf": session.csrf,
            "error": "",
            "message": "Company details saved.",
        }
        return self._page(start_response, "company", context)

    def _post_pending_resolve(self, environ, start_response, session, pending_id):
        fields = self._parse_form(environ)
        self._check_csrf(fields, session)
        action = self._required(fields, "action")
        raw_company_id = fields.get("company_id", "")
        if isinstance(raw_company_id, bytes):
            raise BadRequest("The company_id field must be text.")
        if raw_company_id and not re.fullmatch(r"[1-9][0-9]*", raw_company_id):
            raise BadRequest("company_id must be a positive integer.")
        if len(raw_company_id) > 19:
            raise BadRequest("company_id is outside the supported integer range.")
        company_id = int(raw_company_id) if raw_company_id else None
        if company_id is not None and company_id > _SQLITE_MAX_ID:
            raise BadRequest("company_id is outside the supported integer range.")
        self.workspace_store.resolve_pending(pending_id, action=action, company_id=company_id)
        return self._get_sourcing(start_response, session, message="Follow-up lead resolved.")

    def _get_demo(self, start_response):
        return self._page(start_response, "demo", {"companies": self.demo_store.list_companies()})

    def _get_demo_company(self, start_response, company_id):
        try:
            company = self.demo_store.get_company(company_id)
        except NotFoundError:
            return self._error(start_response, 404, "That demo company was not found.")
        return self._page(start_response, "demo_company", {"company": company})

    def _get_stylesheet(self, start_response):
        try:
            content = self.stylesheet_path.read_bytes()
        except OSError:
            return self._error(start_response, 404, "The stylesheet is not available.")
        return self._respond(
            start_response,
            200,
            content,
            [("Content-Type", "text/css; charset=utf-8"), ("Cache-Control", "public, max-age=300")],
        )

    def _request_error(self, start_response, session, path, status, message):
        if path == "/login":
            return self._page(start_response, "login", {"csrf": session.csrf if session else "", "error": message}, status=status)
        if path == "/sourcing" or path.startswith("/sourcing/"):
            if session and session.authenticated:
                try:
                    return self._get_sourcing(start_response, session, error=message, status=status)
                except (StoreOperationalError, sqlite3.Error, OSError):
                    return self._error(start_response, 500, _OPERATIONAL_ERROR_MESSAGE)
                except StoreError:
                    pass
        return self._error(start_response, status, message)

    def _render(self, page, context):
        if self._renderer is None:
            # Task 3 supplies the production renderer. Import it only when a page is served.
            from .views import render

            renderer = render
        else:
            renderer = self._renderer
        rendered = renderer(page, **context)
        if not isinstance(rendered, str):
            raise TypeError("crm.views.render must return text")
        return rendered.encode("utf-8")

    def _page(self, start_response, page, context, *, status=200, set_cookie=None):
        try:
            body = self._render(page, context)
        except Exception:
            return self._respond(
                start_response,
                500,
                b"<h1>Page rendering failed</h1>",
                [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")],
            )
        headers = [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")]
        if set_cookie:
            headers.append(set_cookie)
        return self._respond(start_response, status, body, headers)

    def _error(self, start_response, status, message):
        try:
            body = self._render("error", {"status": status, "error": message})
        except (StoreOperationalError, sqlite3.Error, OSError):
            status = 500
            message = _OPERATIONAL_ERROR_MESSAGE
            body = f"<h1>{status}</h1><p>{html.escape(message, quote=True)}</p>".encode("utf-8")
        except Exception:
            status = 500
            message = "The error page could not be rendered. Reload the page and try again."
            escaped = html.escape(message, quote=True)
            body = f"<h1>{status}</h1><p>{escaped}</p>".encode("utf-8")
        return self._respond(start_response, status, body, [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")])

    def _redirect(self, start_response, location, status=302, *, set_cookie=None):
        headers = [("Location", location), ("Cache-Control", "no-store")]
        if set_cookie:
            headers.append(set_cookie)
        return self._respond(start_response, status, b"", headers)

    def _method_not_allowed(self, start_response, allow):
        return self._respond(
            start_response,
            405,
            b"Method not allowed.",
            [("Content-Type", "text/plain; charset=utf-8"), ("Allow", allow), ("Cache-Control", "no-store")],
        )

    @staticmethod
    def _respond(start_response, status, body, headers):
        if isinstance(body, str):
            body = body.encode("utf-8")
        status_text = {
            200: "OK", 302: "Found", 303: "See Other", 400: "Bad Request", 401: "Unauthorized",
            403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed", 409: "Conflict", 500: "Internal Server Error",
        }.get(status, "Response")
        full_headers = list(headers) + [("Content-Length", str(len(body)))]
        start_response(f"{status} {status_text}", full_headers)
        return [body]
