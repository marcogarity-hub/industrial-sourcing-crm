# Industrial startup sourcing

[Open the public CRM demo](https://industrial-sourcing-crm.vercel.app/demo) to explore a synthetic shortlist and company review.

## What it does

The sourcing agent plans searches for early-stage manufacturing, robotics, and automation leads. A program collects the raw results. A separate agent verifies the evidence, and a program validates its handoff. The grader scores the resulting candidates and the brief writer reports on up to 30 eligible companies in rank order for human review.

## How to run

To run the collector, create an `input.json` in your run folder. Include the search scope and rubric version for the agents and add a `searches` object for the collector.

```json
{
  "target_region": "United States",
  "rubric_version": "industrial-v1",
  "searches": {
    "exa": [{"query": "United States early-stage factory automation pilots"}],
    "nsf": [{"query": "machine vision"}]
  }
}
```

From this repository's root, with Python 3.9 or newer, run:

```sh
python3 collect_sources.py /path/to/run/input.json
```

The target region defaults to the United States. NSF searches U.S. recipients nationwide unless you specify a `state` such as `OH` or a different `country` code in an NSF query. NSF requires no API key. Set `PS5_EXA_STARTER_KEY` from an [Exa Starter account](https://exa.ai/pricing) without paid billing. To use Reddit, add a `reddit` search list and set `PS5_REDDIT_FREE_TOKEN` to an approved free access token with read scope and `PS5_REDDIT_USER_AGENT` to the app's registered user-agent string. Use the returned links to find first-party evidence. Each source's result or availability is recorded in the run input.

After collection, start a fresh session with tools, network access, and credentials disabled. Supply the instructions in [`verify-sources`](skills/verify-sources/SKILL.md), the raw `input.json` as data, and the SHA-256 printed by `shasum -a 256 /path/to/run/input.json`. Save the verifier's JSON response as `verification.json`, then run:

```sh
python3 validate_evidence.py /path/to/run/input.json /path/to/run/verification.json > /path/to/run/verified.json
```

Continue only after the command succeeds. Deduplicate the leads in `verified.json` into `candidates.json` and give the grader those two files and the rubric. Pass the top 30 eligible companies, or all eligible companies if fewer qualify, to the brief agent along with the verified source links and coverage counts. Use a separate session with tools and credentials disabled for each agent, and save its response yourself. Review the brief as the final human step.

[`workflow.bpmn`](workflow.bpmn) documents the PS5 brief preparation and release workflow. Its approved shortlist is the handoff to the CRM rounds below. The collector and validator are runnable now. An automated scheduler still needs to wire together collection, tool isolation, deduplication, and ranking.

## Round 1: Sourcing pipeline

The local CRM turns a completed shortlist into a reviewable pipeline. It records dated evidence, preserves reviewer fields when research is reimported, and puts uncertain or follow-up leads in a decision queue. On the deployed site, open `/demo/sourcing` to inspect an example import, source coverage, and held leads. Open `/demo` for the company pipeline, then choose a company to see its imported evidence and stage history. The original local CRM requires Python 3.11 or newer.

From this project directory, start the app with a local passphrase:

```sh
CRM_PASSWORD='choose-a-local-passphrase' python3 -m crm
```

Open `http://127.0.0.1:8765`; choose **Sign in** to enter the private workspace. The workspace database defaults to `~/.local/state/industrial-sourcing-crm/workspace.sqlite3`. Import a saved shortlist from Sourcing, then review its evidence and edit pipeline fields from Pipeline. The app binds to localhost; `/demo` is read-only and uses synthetic `.example` companies in an isolated temporary database, while private records require the `CRM_PASSWORD` passphrase.

## Where its data lives

The collector adds raw `sources` and `coverage` to the run's `input.json`. The verifier returns `verification.json` and the validator emits `verified.json` with the approved evidence. Keep the raw file and the verifier's response outside the downstream agent sessions. Keep API credentials in the collector's environment. For PS5, save each real input and its generated `output.md` together under `ps5/examples/<run-id>/`. The design specifies `candidates.json`, `scores.json`, and `shortlist.json` between the validated evidence and the brief.

## Round 2 · Independent research and next-step decisions

The TypeScript workspace adds independent research, grading and a Jev follow-up recommendation. Open a company in **Pipeline** to start or retry a review, inspect the three results, record an operator decision, or download a Markdown brief. Open an imported run in **Sourcing** to start reviews for all its matched companies. Open **Fieldnote Robotics** at `/demo/companies/1` to inspect the dossier, sample research and grades, and the example follow-up. **Download sample brief** exports the same synthetic record. The live Ollama calls and operator actions run in the local workspace.

### Run locally

Use Node.js 24 and Python 3 for migration tests. Start the Ollama app or run `ollama serve` in a separate terminal. Pull the model only if it is missing from `ollama list`.

```sh
npm ci
ollama pull qwen3:1.7b
CRM_LOCAL_MOCK=1 OLLAMA_MODEL=qwen3:1.7b npm run dev
```

Open http://127.0.0.1:5173 and sign in with `local-crm-password`. Local mode uses PostgreSQL storage in the ignored `.crm-dev/` directory. Research and Grader use separate, stateless calls to the same local model with 1,800 and 1,200 token response caps. When `OLLAMA_MODEL` is empty, both use simulated responses. If `.env` contains `TYPESAFE_API_KEY`, Jev sends the two reports and their cited evidence to TypeSafe for the follow-up decision. Otherwise Jev uses a simulated response. `TYPESAFE_MODEL` is optional. `CRM_LOCAL_DB=memory://` starts with a temporary workspace. Set `CRM_PASSWORD` to override the local default. Use `crm/demo.json` as a synthetic import.

Company profiles cover the approved facts in imported shortlists. To expand a profile, collect newer evidence upstream, verify it, and import a dated shortlist covering the same company domain. NSF award records, company product pages, and public pilot announcements can supply evidence without a paid model or search API. The dossier keeps previous snapshots and citations visible. Source dates reflect the captures, and criteria with insufficient evidence remain unknown.

For **Company contacts**, set `APOLLO_API_KEY` in the ignored `.env` and restart the local server. Give the key access to [Apollo People Search](https://docs.apollo.io/reference/people-api-search). Opening a company automatically searches for owners, founders, and executives by domain, with a short server-side cache. Apollo may mask surnames in its zero-credit results. The sidebar and brief also show names supplied in cited company evidence. Work emails and phone numbers require separate enrichment. Public demo records have no Apollo lookup.

```sh
npm test -- --run
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

### Replay a sourcing run from a clean checkout

Use Node.js 24. From the repository root:

```sh
npm ci
npm run sourcing:replay
npm run --silent sourcing:replay -- --brief > /tmp/crm-sample-brief.md
```

The replay uses the bundled synthetic shortlist, temporary PostgreSQL storage and simulated research, grading and Jev. Expect six companies, three completed simulated stages for Northline Machine Vision, and a reviewer decision that survives a duplicate import and a dated evidence update. The second command writes the resulting Markdown brief. The replay needs no API keys, Ollama or running CRM.

### Import a shortlist and run real local reviews

With the local CRM server stopped, run either command from the repository root. The command uses the same `.crm-dev/` database as the local CRM unless `CRM_LOCAL_DB` points elsewhere.

```sh
npm run sourcing:import -- /path/to/shortlist.json
CRM_NSF_RESEARCH=1 OLLAMA_MODEL=qwen3:1.7b npm run sourcing:import -- /path/to/shortlist.json --review
```

Start Ollama before using `--review`. The command validates and imports the shortlist, then reviews matched companies sequentially. Run it again after a provider failure to retry incomplete stages for a matching latest review. Held leads stay in the sourcing decision queue. Open the CRM to review results and set an outreach disposition. Jev remains simulated without a TypeSafe key. If you supply that key, Jev sends the cited evidence to TypeSafe as described above.

Set `CRM_NSF_RESEARCH=1` when starting the local CRM to use the same lookup from a company page. The lookup sends the company name to the public NSF Awards API and adds up to three U.S. award records with matching recipient names. The review preserves the sources it used across retries and shows them in the company review and brief. Awards describe proposed work and may share a company name, so confirm entity identity and actual deployment with independent evidence. A missing award does not count against the company. If the grader cites only collected NSF awards for stage or deployment, the CRM records that criterion as unknown and asks for corroboration. This command starts from a completed PS5 shortlist. The earlier discovery and verification steps are documented above.

### Configure Vercel and Supabase

Deploy with the Vite preset and Node.js 24. The public `/demo` route serves built-in synthetic records and sample results without database or model credentials. Use `/demo` as the public entry point. The optional sign-in workspace requires separate configuration.

To smoke-test the authenticated workspace on a hosted preview, create a separate Supabase development project for synthetic records and apply [the CRM migration](supabase/migrations/0001_crm.sql). Set these server-side environment variables for that preview.

   | Variable | Value |
   |---|---|
   | `CRM_PASSWORD` | Workspace passphrase, 12 or more characters |
   | `CRM_SESSION_SECRET` | Random session signing secret, 32 or more characters |
   | `CRM_OPERATOR` | Name shown in the reviewer audit trail |
   | `CRM_APP_ORIGIN` | HTTPS origin from which operators open the app |
   | `SUPABASE_URL` | Supabase project's HTTPS API URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key |
   | `CRM_HOSTED_DEMO` | `1` to simulate all three provider responses in the authenticated test workspace |

Test sign-in, a synthetic shortlist import, a company review, a reviewer decision, and brief download on the configured HTTPS origin. Check that `/demo` serves only its built-in synthetic records and that the configured `/api/companies` route rejects requests without a session. Reopen the preview in a new browser context, sign in, and confirm that stored results and decisions persist.

### Compare the legacy workspace

Run the migration comparison on a SQLite workspace. The default uses temporary local PostgreSQL storage, reads the SQLite file in read-only mode, prints only row counts, and runs all three mock providers for each migrated company.

```sh
npm run check:migration -- "$HOME/.local/state/industrial-sourcing-crm/workspace.sqlite3"
```

After configuring and authorizing a separate Supabase project for the private data, append `--supabase` to migrate and compare there. Migration preserves run and record IDs and rejects conflicting rows. Before switching operators to the TypeScript app, verify the hosted copy and stop the legacy CRM processes that can write to the SQLite workspace.
