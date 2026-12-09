# Independent Research and Jev Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Python CRM with a Vercel-hosted TypeScript and React application backed by Supabase, with independent research and grading agents and Jev selecting the highest-priority follow-up.

**Architecture:** Build a Vite React TypeScript client and TypeScript serverless API routes for auth, data access, orchestration, and report output. Use Supabase Postgres as the durable store and keep the current Python CRM as a read-only migration/reference source until parity checks pass. Provider clients are interfaces with deterministic mocks for tests and real implementations configured through environment secrets.

**Tech Stack:** TypeScript, React, Vite, Vercel Functions, Supabase PostgreSQL and JavaScript client, TypeSafe JavaScript/TypeScript SDK, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-independent-research-jev-design.md`

## Global Constraints

- The TypeScript application deploys on Vercel and uses Supabase PostgreSQL.
- The researcher does not assign rubric scores. The grader does not receive the research report.
- Jev receives the research report, grader results, and validated cited evidence, and only selects from supplied follow-up options.
- `unknown` remains unknown without sufficient evidence. Jev does not alter grades or invent evidence.
- Keep workspace routes authenticated and public demo data synthetic, separate, and read-only.
- Credentials stay in ignored local `.env` for development and deployment environment secrets in Vercel.
- Never run Python and TypeScript applications concurrently against one database until migration and compatibility have been verified.

---

### Task 1: TypeScript application shell and validated configuration

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `index.html`
- Create: `src/main.tsx`, `src/App.tsx`, `src/styles.css`
- Create: `api/health.ts`
- Modify: `.env`, `.gitignore`, `README.md`
- Test: `src/config.test.ts`, `api/health.test.ts`

**Interfaces:**
- `src/config.ts` exports `readConfig(env: NodeJS.ProcessEnv): AppConfig` and validates required secrets at server startup.
- `AppConfig` contains `supabaseUrl`, `supabaseServiceRoleKey`, `sessionSecret`, optional `typesafeApiKey`, and optional research and grading provider keys.
- `GET /api/health` returns only `{ status: "ok" }` and never returns configuration or secret values.

- [ ] Write Vitest tests for missing required env values, valid config, and health output without secret leakage. Run `npm test -- --run src/config.test.ts api/health.test.ts` and confirm the missing modules/tests fail initially.
- [ ] Create the Vite React shell, server-only config reader, Vercel API health function, test scripts, and local `.env` loading using `dotenv` for local commands only. Do not expose server secrets through `VITE_` variables.
- [ ] Add project dependencies with exact package scripts `dev`, `build`, `test`, and `typecheck`. Ensure `npm run build` produces the Vite production bundle.
- [ ] Run the focused tests, `npm run typecheck`, and `npm run build`.
- [ ] Commit the shell, config, tests, and local startup documentation as `feat: add TypeScript React application shell`.

### Task 2: Supabase schema, TypeScript data layer, and SQLite migration comparison

**Files:**
- Create: `supabase/migrations/0001_crm.sql`, `src/server/supabase.ts`, `src/server/repositories.ts`, `src/server/migrate-sqlite.ts`
- Create: `src/server/repositories.test.ts`, `src/server/migrate-sqlite.test.ts`
- Modify: `package.json`

**Interfaces:**
- `createRepositories(client: SupabaseClient): CrmRepositories` returns `runs`, `companies`, `evidence`, `pending`, `stageHistory`, `agentRuns`, and `nextSteps` repositories.
- `migrateSqliteExport(bundle: SqliteExport, repositories: CrmRepositories): Promise<MigrationSummary>` upserts replay data transactionally and reports inserted, matched, and conflicting records.
- Database rows store immutable research, grading, and Jev attempts separately from CRM editable fields.

- [ ] Add failing tests that compare exported Python replay entities and expected identities, evidence counts, scores, stages, and source links.
- [ ] Add SQL tables, foreign keys, unique constraints, indexes, and row-level security policies. Private workspace policies require authenticated sessions. Demo rows use a distinct dataset scope and allow public reads only.
- [ ] Implement Supabase repository methods using typed rows and parameterized SDK calls. Wrap imports and migration in a Postgres RPC transaction to preserve atomicity and idempotency.
- [ ] Implement a read-only SQLite export command and migration comparison. Preserve stable IDs where safe, normalize domain aliases, and stop with a conflict report rather than silently merging ambiguous identities.
- [ ] Run repository tests against a local Supabase test instance when credentials are available. Otherwise run mocked contract tests and verify migration SQL syntax using the Supabase CLI if installed.
- [ ] Commit the schema, repositories, and migration utility as `feat: add Supabase CRM data layer`.

### Task 3: Authenticated API and company pipeline interface

**Files:**
- Create: `api/auth/login.ts`, `api/auth/logout.ts`, `api/sourcing/import.ts`, `api/companies/index.ts`, `api/companies/[id].ts`, `api/companies/[id]/stage.ts`
- Create: `src/server/auth.ts`, `src/server/validation.ts`, `src/components/AppShell.tsx`, `src/components/SourcingPage.tsx`, `src/components/PipelinePage.tsx`, `src/components/CompanyPage.tsx`
- Create: `src/components/CompanyPage.test.tsx`, `src/server/auth.test.ts`, `src/server/routes.test.ts`
- Modify: `src/App.tsx`, `src/styles.css`

**Interfaces:**
- API handlers use shared request validation and `getAuthenticatedOperator(request): Promise<OperatorSession>`.
- `POST /api/sourcing/import` accepts one shortlist JSON upload and returns added, updated, already-imported, and held counts.
- `GET /api/companies`, `GET /api/companies/:id`, and `PATCH /api/companies/:id/stage` provide company and stage history data.
- React views consume typed API responses and never connect to Supabase with the service-role key.

- [ ] Write tests for auth rejection, CSRF/session validation, shortlist replay/idempotency, domain matching, ambiguity review, stage history, and React rendering of a company and escaped source content.
- [ ] Implement secure operator sessions using HTTP-only, Secure-in-production, SameSite cookies and constant-time secret comparison. Validate request origin and CSRF for mutations.
- [ ] Implement shortlist validation and import through Supabase RPCs. Preserve source link validation and existing Python behavior.
- [ ] Build responsive React Sourcing, Pipeline, and Company screens with filters, coverage, evidence, reviewer edits, and history.
- [ ] Add `/demo` backed only by synthetic rows and read-only API handlers. Test that private IDs or data cannot be fetched through public demo routes.
- [ ] Run focused tests, full `npm test -- --run`, typecheck, and production build.
- [ ] Commit the API and interface as `feat: add React CRM workspace and demo`.

### Task 4: Independent research, independent grading, and Jev next-step selection

**Files:**
- Create: `src/server/agents/types.ts`, `src/server/agents/research.ts`, `src/server/agents/grading.ts`, `src/server/agents/jev.ts`, `src/server/agents/orchestrator.ts`
- Create: `api/companies/[id]/research.ts`, `api/agent-runs/[id]/retry.ts`, `api/next-steps/[id].ts`
- Create: `src/server/agents/orchestrator.test.ts`, `src/server/agents/jev.test.ts`, `src/components/DecisionPanels.tsx`, `src/components/DecisionPanels.test.tsx`
- Modify: `src/components/CompanyPage.tsx`, `src/server/repositories.ts`

**Interfaces:**
- `ResearchProvider.research(input: ResearchInput): Promise<ResearchOutput>` returns dated claims, source IDs, uncertainty, and open questions.
- `GradingProvider.grade(input: GradingInput): Promise<GradingOutput>` receives only validated evidence and rubric, never `ResearchOutput`.
- `JevProvider.chooseNext(input: JevInput): Promise<JevOutput>` receives research, grading, cited evidence, and finite follow-up choices.
- `runCompanyWorkflow(companyId: string, providers: Providers): Promise<WorkflowRun>` persists each attempt and does not call Jev until both research and grading succeed.

- [ ] Add mocked-provider tests proving the grader input excludes research narrative, Jev receives both completed outputs and evidence, retries preserve earlier attempts, and failures prevent later stages.
- [ ] Implement provider interfaces, JSON schemas, output validation, source ID validation, prompt/question version constants, and mock providers for tests.
- [ ] Implement configurable research and grading adapters from `.env` keys. Provider output must match the validated schemas and cite only source IDs supplied to the call.
- [ ] Implement the official TypeSafe SDK adapter for Jev using a `choice` question over rubric-gap-derived follow-ups and a `no_additional_research` choice. Persist answer distributions, model ID, question version, and timestamp.
- [ ] Implement orchestration as durable stage attempts. A successful stage is immutable; retry creates a new attempt. Any malformed citation or invalid output moves the run to a reviewable error state.
- [ ] Add the decision panels to React. Display research report, criterion grades, Jev choice and probabilities, source links, and uncertainty independently. Allow accept, edit, or dismiss and record reviewer action/time.
- [ ] Run deterministic mocked-provider tests and full test/typecheck/build suites.
- [ ] Commit agent orchestration and reviewer UI as `feat: add independent review and Jev follow-up`.

### Task 5: Brief generation, Vercel deployment, and release verification

**Files:**
- Create: `src/server/brief.ts`, `src/server/brief.test.ts`, `tests/e2e/workflow.spec.ts`, `playwright.config.ts`
- Modify: `vercel.json`, `README.md`, `package.json`, `.env`

**Interfaces:**
- `renderCompanyBrief(company, research, grading, jev): string` produces escaped, source-linked Markdown containing the profile, evidence snapshot, each rubric criterion, Jev’s follow-up, and reviewer disposition.
- Deployment config defines Vercel build/output and API function routes. Runtime credentials are configured only in Vercel project environment settings.

- [ ] Add snapshot and injection-safety tests for a brief with unknowns, weak evidence, and source links.
- [ ] Implement brief generation from persisted records only. Do not let agent prose replace source-linked fact or criterion values.
- [ ] Add Playwright end-to-end tests for login, import, company screens, mocked research/grading/Jev workflow, reviewer action, brief download, demo isolation, and persistence after new browser context.
- [ ] Add Vercel deployment instructions and environment-variable descriptions. Document Supabase project setup, applying migrations, redirect/cookie settings, and local development with `.env`.
- [ ] Run full tests, typecheck, production build, and Playwright against local preview. If deployment credentials are present, deploy a preview and run the authenticated smoke test against a separate Supabase development project.
- [ ] Compare the migrated December replay to the current SQLite workspace, verify all company/evidence/run counts and linked sources, then disable further writes to the legacy Python app.
- [ ] Commit the brief, deployment configuration, and release checks as `feat: deploy CRM and decision workflow`.

## Plan self-review

- Spec coverage: data and identity preservation are Task 2; authentication and demo isolation are Task 3; independent agent execution and Jev persistence are Task 4; combined CRM/brief display is Tasks 4 and 5; failures, retries, migration, and deployment verification are Tasks 1, 2, 4, and 5.
- Placeholder scan: no implementation task is marked TBD. External provider selection is implemented through typed provider interfaces and environment-configured adapters. Provider-specific credentials remain deployment configuration, not committed values.
- Type consistency: `ResearchInput`, `ResearchOutput`, `GradingInput`, `GradingOutput`, `JevInput`, `JevOutput`, `Providers`, and `WorkflowRun` are introduced together in Task 4 and used consistently by orchestration and views.
