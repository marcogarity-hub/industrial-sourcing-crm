# Sourcing Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import PS5 shortlists into a durable CRM where one operator can review evidence, maintain a company pipeline, and resolve follow-up leads.

**Architecture:** Store the operator workspace in SQLite behind a small HTTP server. Render a responsive interface with server-side HTML, and serve a signed-out demo from a separate temporary database seeded with fictional records.

**Tech Stack:** Python 3.11 or newer, `sqlite3`, `http.server`, `unittest`, HTML and CSS.

**Spec:** [Round 1 · Sourcing pipeline](../specs/2026-12-07-sourcing-pipeline-design.md)

## Global Constraints

- The first version supports one authenticated operator. The public showcase view uses shareable demo records and is read-only. The operator's workspace keeps its records and notes private.
- Stages are `New`, `Researching`, `Ready for outreach`, `Contacted`, and `Passed`.
- Imports never write operator fields. Retain prior run evidence and record the initial stage and every actual transition.
- Render supplied text as text, and use only validated source links in the UI.
- The December 7 replay is a local acceptance input. Use fictional demo and test records in version control.
- Deliver the local app and verify it end to end. Live research, Qwen, Jev, external outreach, hosting and Round 2 analytics remain outside this round.

---

### Task 1: Persistent company records and shortlist import

**Files**

- Create `crm/store.py` and `crm/importer.py`.
- Test in `tests/test_crm_store.py`.

**Interfaces**

- `Store(path)` opens an initialized durable database. Each call manages its SQLite connection. `StoreError(ValueError)` denotes invalid user data, `ConflictError(StoreError)` denotes a changed payload for an existing run ID, and `NotFoundError(StoreError)` denotes an absent record. Export `STAGES` from `crm.store`.
- `store.import_shortlist(raw: bytes) -> dict` returns integer `added`, `updated`, `already_imported`, and `held` counts.
- `store.list_runs() -> list[dict]` returns records with `run_id`, `capture_date`, `target_region`, `rubric_version`, `themes`, `counts`, `coverage`, and `validated_provider_coverage`.
- `store.list_pending() -> list[dict]` returns records with integer `id` and fields `name`, `reason`, `run_id`, `capture_date`, and `source_links`. Each link has `id` and `url`.
- `store.list_companies(stage="", owner="") -> list[dict]` returns records with `id`, `name`, `domain`, `stage`, `owner`, `next_action`, `relationship_notes`, `intro_path`, `latest_date`, `total`, and `assessed`. Unknown aggregate values are `None`.
- `store.get_company(company_id: int) -> dict` adds `evidence` and `history` to the list record. Each evidence item has `run_id`, `capture_date`, `facts`, `criteria`, `total`, `assessed`, `reason`, and `source_links`; each history item has `from_stage`, `to_stage`, and `changed_at`. The first `from_stage` is `None`.
- `store.update_company(company_id, *, stage, owner, next_action, relationship_notes, intro_path) -> None`; `store.resolve_pending(pending_id, *, action, company_id=None) -> int` accepts `link` or `promote` and returns the resolved company ID.

- [ ] Write regression tests for the actual shortlist payload shape, repeated verified domain with a normalized hostname, same-name domainless identity review, follow-up promotion, a changed run ID payload, malformed input, and persistence across Store instances. For example, after an identical replay, assert `result["already_imported"] == 2` for a one-company, one-follow-up test run and `len(store.get_company(company_id)["history"]) == 1` before any reviewer transition.
- [ ] Run `python3 -m unittest discover -s tests -p test_crm_store.py -v`. The initial run fails because the importer and store are absent.
- [ ] Implement the validator in `crm/importer.py`. Accept `capture_date`, `target_region`, `rubric_version`, `themes`, `coverage`, `validated_provider_coverage`, `counts`, a `sources` map from ID to HTTPS URL, `companies`, and `follow_up`. Validate IDs, referenced links, date, counts and bounds, and require integer criterion points in `0..2` or the string `unknown`. When total and assessed are supplied, check consistency with the numeric criteria. Treat `facts.domain.value` with cited evidence as the verified domain. Normalize with `domain.lower().removeprefix("www.")` after hostname validation. Preserve missing coverage counts and lookup reasons.
- [ ] Implement `Store`. Use parameterized SQLite statements, foreign keys, unique run and normalized-domain constraints, and a write transaction such as `BEGIN IMMEDIATE` for importing and resolving. Calculate a deterministic digest with sorted JSON object keys after validating. Repeated run IDs compare digests and produce the existing-run or conflict outcome. Compare domainless names using case-folded, space-normalized text. Hold ambiguous identity when a matching name lacks a domain on either side, or when a domainless candidate has an existing same-name match. Store evidence tied to the run, and move held evidence on link or promotion in a single transaction.
- [ ] Re-run the store tests. Confirm the local replay can add six company records and four pending leads in a temporary database.

### Task 2: HTTP server and private workspace access

**Files**

- Create `crm/__main__.py` and `crm/server.py).
- Test in `tests/test_crm_server.py`.

**Interfaces**

- Use the Task 1 Store interface.
- Launch with `CRM_PASSWORD='local test passphrase' python3 -m crm --host 127.0.0.1 --port 8765 --db /tmp/sourcing-crm.sqlite3`. Default to localhost and keep runtime data in an ignored location. Read the password from the environment. Require a deliberate deployment choice for network access.
- Server calls `crm.views.render(page: str, **context) -> str`, passing `csrf`, `error`, and `message` to private pages. Page payloads are `sourcing` with `runs`, `pending`, `companies`, `result`; `pipeline` with `companies`, `stages`, `stage`, `owner`, `owners`; `company` with `company`, `stages`; `demo` with `companies`; `demo_company` with `company`; `login` with `csrf`, `error`; and `error` with `status`, `error`.
- `GET /` directs visitors to `/demo` or `/pipeline` according to session. `GET /login` and `POST /login` use fields `password` and `csrf`. `POST /logout` clears the session.
- Private routes use `GET /sourcing`, `POST /sourcing/import` with multipart `shortlist` and `csrf`; `GET /pipeline?stage=&owner=`; `GET /companies/<id>`; `POST /companies/<id>/edit` with `stage`, `owner`, `next_action`, `relationship_notes`, `intro_path` and `csrf`; and `POST /sourcing/pending/<id>/resolve` with `action`, optional `company_id`, and `csrf`.
- Public routes are `GET /demo`, `GET /demo/companies/<id>`, and `GET /static/style.css`. Startup seeds a separate temporary database with the synthetic `crm/demo.json` fixture.

- [ ] Write integration tests using a loopback server assigned an ephemeral port, a cookie jar, and two temporary Stores. Verify anonymous requests cannot read or mutate private data, login validates CSRF, demo routing reads only demo data even if an ID overlaps, and an authorized operator can import and change stages. Test request parsing separately from UI by injecting a renderer that returns its page/context in a test-readable format.
- [ ] Run `python3 -m unittest discover -s tests -p test_crm_server.py -v`. The initial run fails because the server is absent.
- [ ] Implement the HTTP router and app startup. Use expiring random server-side session tokens and `HttpOnly; SameSite=Strict; Path=/` cookies, compare tokens and the password safely, check CSRF on every POST, and rotate the session upon login. Authorize before reading private records or handling private request bodies. Limit body size, parse form encodings deliberately, return an actionable 400 for malformed input and 409 for conflicts, and send `Cache-Control: no-store` for session-specific responses. Serve only the known stylesheet path.
- [ ] Re-run the server tests with the injected renderer. Confirm subsequent requests after logout cannot read the workspace. Confirm login and import tests use disposable files and credentials.

### Task 3: Reviewer screens and public demo

**Files**

- Create `crm/views.py`, `crm/static/style.css`, and `crm/demo.json`.
- Add Round 1 and local startup to `README.md`, and ignore runtime state and Python caches in `.gitignore`.
- Test in `tests/test_crm_views.py`.

**Interfaces**

- Provide the Task 2 render contract. Provide a synthetic shortlist in the Task 1 input format. Use reserved `.example` domains for fictional companies.
- Use the Task 2 route names and form field names verbatim. HTML forms supply the provided CSRF token.

- [ ] Add focused rendering tests that pass tags and quotes in an imported company name, a fact and a reviewer note. Assert escaped values appear, raw tags stay inert and no public page renders private edit forms. Test that all registered pages return valid top-level HTML through the rendering contract.
- [ ] Run `python3 -m unittest discover -s tests -p test_crm_views.py -v`. The initial run fails because the views are absent.
- [ ] Render an operator Sourcing page with file upload, import results, original run scope, coverage and held leads with source links and clear link/promote actions. Render Pipeline by stage with owner and stage filters, current next action, score, criteria assessed and research date. Render Company detail with dated evidence, uncertainty, source links, relationship notes, intro path, editable CRM fields and stage history. Render public listing and detail with demo-only read-only controls and responsive styling. Use `html.escape(value, quote=True)` for dynamic content and guard any link href with HTTPS validation.
- [ ] Run the full suite with `python3 -m unittest discover -s tests -v`. Start the app with a fresh temporary database and verify all six acceptance checks in the spec with the local replay. Include a second verified-domain run, a domainless same-name run linked through review, a changed payload conflict, and a restart. Check demo and operator pages at desktop and narrow viewport widths. Keep local replay, private database and credentials outside the commit.
- [ ] Verify the staged file set and commit the reviewed implementation after the standalone plan commit.
