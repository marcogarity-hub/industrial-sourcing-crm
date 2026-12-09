# Industrial startup sourcing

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

From the assignments repo, with Python 3.9 or newer, run:

```sh
python3 ps5/collect_sources.py /path/to/run/input.json
```

The target region defaults to the United States. NSF searches U.S. recipients nationwide unless you specify a `state` such as `OH` or a different `country` code in an NSF query. NSF requires no API key. Set `PS5_EXA_STARTER_KEY` from an [Exa Starter account](https://exa.ai/pricing) without paid billing. To use Reddit, add a `reddit` search list and set `PS5_REDDIT_FREE_TOKEN` to an approved free access token with read scope and `PS5_REDDIT_USER_AGENT` to the app's registered user-agent string. Use the returned links to find first-party evidence. Each source's result or availability is recorded in the run input.

After collection, start a fresh session with tools, network access, and credentials disabled. Supply the instructions in [`verify-sources`](skills/verify-sources/SKILL.md), the raw `input.json` as data, and the SHA-256 printed by `shasum -a 256 /path/to/run/input.json`. Save the verifier's JSON response as `verification.json`, then run:

```sh
python3 ps5/validate_evidence.py /path/to/run/input.json /path/to/run/verification.json > /path/to/run/verified.json
```

Continue only after the command succeeds. Deduplicate the leads in `verified.json` into `candidates.json` and give the grader those two files and the rubric. Pass the top 30 eligible companies, or all eligible companies if fewer qualify, to the brief agent along with the verified source links and coverage counts. Use a separate session with tools and credentials disabled for each agent, and save its response yourself. Review the brief as the final human step.

The collector and validator are runnable now. An automated scheduler, tool isolation, deduplication, and ranking still need to be wired together for a scheduled run.

## Round 1: Sourcing pipeline

The local CRM turns a completed shortlist into a reviewable pipeline. It records dated evidence, preserves reviewer fields when research is reimported, and puts uncertain or follow-up leads in a decision queue. Requires Python 3.11 or newer.

From this project directory, start the app with a local passphrase:

```sh
CRM_PASSWORD='choose-a-local-passphrase' python3 -m crm
```

Open `http://127.0.0.1:8765`; choose **Sign in** to enter the private workspace. The workspace database defaults to `~/.local/state/industrial-sourcing-crm/workspace.sqlite3`. Import a saved shortlist from Sourcing, then review its evidence and edit pipeline fields from Pipeline. The app binds to localhost; `/demo` is read-only and uses synthetic `.example` companies in an isolated temporary database, while private records require the `CRM_PASSWORD` passphrase.

## Where its data lives

The collector adds raw `sources` and `coverage` to the run's `input.json`. The verifier returns `verification.json` and the validator emits `verified.json` with the approved evidence. Keep the raw file and the verifier's response outside the downstream agent sessions. Keep API credentials in the collector's environment. For PS5, save each real input and its generated `output.md` together under `ps5/examples/<run-id>/`. The design specifies `candidates.json`, `scores.json`, and `shortlist.json` between the validated evidence and the brief.

## Round 2 · Independent research and next-step decisions

The TypeScript workspace adds independent research, grading and a Jev follow-up recommendation. Open a company in **Pipeline** to start or retry a review, inspect the three results, record an operator decision, or download a Markdown brief. Open an imported run in **Sourcing** to start reviews for all its matched companies. **Public demo** includes a synthetic review for Fieldnote Robotics.

### Run locally

Use Node.js 24 and Python 3 for migration tests.

```sh
npm ci
ollama pull qwen3:1.7b
CRM_LOCAL_MOCK=1 OLLAMA_MODEL=qwen3:1.7b npm run dev
```

Open http://127.0.0.1:5173 and sign in with `local-crm-password`. Local mode uses PostgreSQL storage in the ignored `.crm-dev/` directory. Research and Grader use separate, stateless calls to the same local model with 1,800 and 1,200 token response caps. They analyze approved source facts imported into the CRM; they do not crawl the web. When `OLLAMA_MODEL` is empty, Research and Grader use simulated responses. If `.env` contains `TYPESAFE_API_KEY`, Jev uses that key for the follow-up decision. Without it, Jev is simulated too. `TYPESAFE_MODEL` is optional. `CRM_LOCAL_DB=memory://` starts with a temporary workspace. Set `CRM_PASSWORD` to override the local default. Create your own test shortlist or use `crm/demo.json` as a synthetic import.

```sh
npm test -- --run
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

### Configure Vercel and Supabase

1. Create a Supabase development project and apply [the CRM migration](supabase/migrations/0001_crm.sql) through the SQL Editor or Supabase CLI. Grant the server access through the Supabase service role.
2. Configure a Vercel project for the repository with Node.js 24, the Vite preset, and environment variables from [the example](.env.example). Set the following server-side values for the preview.

   | Variable | Value |
   |---|---|
   | `CRM_PASSWORD` | Workspace passphrase, 12 or more characters |
   | `CRM_SESSION_SECRET` | Random session signing secret, 32 or more characters |
   | `CRM_OPERATOR` | Name shown in the reviewer audit trail |
   | `CRM_APP_ORIGIN` | HTTPS origin from which operators open the app |
   | `SUPABASE_URL` | Supabase project's HTTPS API URL |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key |
   | `RESEARCH_AGENT_API_KEY`, `RESEARCH_MODEL` | OpenAI key and Chat Completions model for source-linked research |
   | `GRADER_AGENT_API_KEY`, `GRADING_MODEL` | OpenAI key and Chat Completions model for independent grading |
   | `TYPESAFE_API_KEY`, `TYPESAFE_MODEL` | TypeSafe key and optional Jev model override |

3. Start with an authorized Vercel preview pointed at the Supabase development project. Test sign-in, shortlist import, a company review, a reviewer decision, and brief download on the configured HTTPS origin. Check that `/demo` serves only synthetic records and that `/api/companies` rejects requests without a session. Reopen the preview in a new browser context, sign in, and confirm that stored results and decisions persist.
4. For local development using the Supabase and model providers, copy the relevant values into an ignored `.env` and set `CRM_APP_ORIGIN=http://127.0.0.1:5173`. Run `npm run dev`. The research provider summarizes approved imported source facts, and source dates reflect the import snapshots.

### Compare the legacy workspace

Run the migration comparison on a SQLite workspace. The default uses temporary local PostgreSQL storage, reads the SQLite file in read-only mode, prints only row counts, and runs all three mock providers for each migrated company.

```sh
npm run check:migration -- "$HOME/.local/state/industrial-sourcing-crm/workspace.sqlite3"
```

After configuring and authorizing a separate Supabase project for the private data, append `--supabase` to migrate and compare there. Migration preserves run and record IDs and rejects conflicting rows. Before switching operators to the TypeScript app, verify the hosted copy and stop the legacy CRM processes that can write to the SQLite workspace.
