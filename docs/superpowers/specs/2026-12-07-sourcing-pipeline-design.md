# Round 1 · Sourcing pipeline

## Goal

Turn a PS5 startup shortlist into a durable CRM pipeline. A reviewer can import a run, see the evidence for a company, and save an owner, stage, next action, and relationship notes. Repeated research adds evidence to the same company record and preserves the reviewer's work.

The acceptance dataset is the December 7 replay of the November 18 Automate evidence. It contains six shortlisted companies and four follow-up leads. The replay was prepared locally. A public demo uses a reviewed, shareable fixture.

## Reviewer experience

- **Sourcing** accepts a completed shortlist as JSON and shows the run date, original scope, counts, and coverage. The import result reports added, updated, already imported, and held records. The follow-up queue shows leads awaiting corroboration or an identity decision.
- **Pipeline** shows companies by stage, with filters for stage and owner. Each row shows the company, latest research date, score and criteria assessed when available, and next action. Stages are `New`, `Researching`, `Ready for outreach`, `Contacted`, and `Passed`.
- **Company detail** shows source links and dated findings, including uncertainty and the reasons a lead was held. The reviewer can edit the CRM fields and record a known intro path. Moving stages adds a timestamped history entry.

The first version supports one authenticated operator. The public showcase view uses shareable demo records and is read-only. The operator's workspace keeps its records and notes private.

## Data and import

Use a persistent relational database for the operator's workspace. The app reads and writes data through its server so records and edits survive restarts.

| Record | Fields and behavior |
| --- | --- |
| Company | Internal ID, display name, verified domain when available, stage, owner, next action, relationship notes, and timestamps. New shortlisted companies start in `New`. Imports never write operator fields. |
| Sourcing run | Run ID, payload digest, evidence date, rubric version, scope, and provider coverage as recorded by the run. |
| Evidence | Run and source IDs, source URL, company or pending lead reference, and the facts and scores tied to that run. Keep earlier run evidence so a reviewer can see how coverage changed. |
| Stage change | Company ID, prior stage, new stage, and timestamp. The initial stage is a history event so later analytics have a starting point. |

The importer validates the shortlist before making any changes. Validate required run fields, unique candidate IDs, score and coverage ranges, and that referenced source IDs resolve to HTTPS links in the run. Reject a malformed run with an actionable error and commit successful imports atomically.

An identical payload with the same run ID can be imported again with no data changes. A different payload using an existing run ID returns a conflict. The operator can supply a new run ID for a corrected snapshot to preserve both versions.

Match companies across runs by a verified domain normalized to lowercase and with a leading `www.` removed. Exact repeat imports are recognized at the run level. Route ambiguous names and new domainless records with an existing same-name match to review. A reviewer can link a pending entry to an existing company or confirm it is distinct. Leads from the shortlist's follow-up section stay in the review queue until promoted by the reviewer.

Keep the input's recorded source coverage alongside validated evidence. Show unknown criteria and missing lookups explicitly. Render supplied text as text, and use only validated source links in the UI.

## Acceptance checks

1. Import the saved replay into a fresh workspace. Sourcing shows ten leads, six shortlisted companies, four follow-up leads, and the recorded manual-web, Exa, and Reddit coverage.
2. Assign Mbodi an owner and next action and move it to `Researching`. Reimport the identical file. Mbodi still appears once, its fields are intact, and no evidence or stage history is duplicated.
3. Import a second run with newer evidence for the same verified domain. Mbodi appears once with evidence from both dates and the existing owner, stage, and next action.
4. Import a second run with a domainless same-name lead. The lead waits for review without adding a duplicate company. Link it to the existing company and verify both evidence records appear.
5. Submit a malformed import and an existing run ID with changed content. Each fails with an appropriate message and the database is unchanged.
6. Restart the app and verify edits and stage history persist. Visit the public demo while signed out and verify that it shows shareable records and has no access to private edits or imports.

## Round boundary

This round delivers shortlist import, evidence inspection, and pipeline tracking. Round 2 will use the saved sourcing and stage events for analytics. Live research, Qwen, Jev, and external outreach integrations are later extensions.
