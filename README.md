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

### Round 2 TypeScript development

Run `npm ci` with Node.js 24, then `npm run dev` to start the React development server.
Run `npm test -- --run`, `npm run typecheck`, and `npm run build` to verify changes.
