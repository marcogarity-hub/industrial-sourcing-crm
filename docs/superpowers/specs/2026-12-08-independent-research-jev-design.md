# Round 2 · Independent research and next-step decisions

## Goal

Extend the sourcing CRM into a local-first review workflow. An Ollama research agent documents current, source-linked company findings. A separate Ollama grading agent independently evaluates validated sources against the rubric. TypeSafe Jev receives the research report, grading, and cited evidence, then recommends what to investigate next. The operator can accept, edit, or dismiss that recommendation.

## Workflow

1. An operator starts a research run for a company or imported shortlist in the local CRM.
2. The Ollama research agent receives company identity, scope, and approved source material. It returns a dated report containing factual claims, source IDs, evidence dates, uncertainty, and unresolved questions. It does not assign rubric scores.
3. Independently, the Ollama grading agent receives only the rubric and validated evidence. It never receives the research agent's narrative, conclusions, or recommendations. It returns each criterion's score, cited rationale, and `unknown` where evidence is insufficient. Research and grading use distinct prompts and payloads, even when configured to the same small local model.
4. After both outputs validate, the application assembles the research report, independent grades, and cited evidence for Jev. Jev judges which supplied evidence gap could most improve the sourcing decision and whether any further investigation is warranted. The application applies the documented confidence and margin rule to those judgments; when confidence is low, it records the result as unresolved. Candidate follow-ups are derived from rubric gaps and source recency.
5. The application saves each agent's output separately and records Jev's judgment, probabilities, model identifier, question version, and run timestamp.
6. The CRM company detail and generated brief present research, grading, and Jev's decision together. Each claim and score links to validated sources. The operator can accept, edit, or dismiss the suggested follow-up. The human operator retains responsibility for outreach and final sourcing decisions.

## Local execution, hosted preview, and storage

The existing TypeScript and React CRM remains deployable on Vercel with Supabase PostgreSQL support. Local development uses the ignored `.env` file, local PGlite storage, and Ollama's localhost chat API with schema-constrained responses. Keep one small configurable model for both calls with distinct prompts and isolated inputs. Automated tests use deterministic provider doubles. Jev uses the TypeSafe SDK only when a local TypeSafe key is configured. Without a key, local mode uses a deterministic simulated result. The public Vercel demo serves built-in synthetic records, and an optional hosted test workspace uses separate synthetic data in Supabase with simulated providers. Local Research and Grader calls require only Ollama.

Use the existing Python CRM as the behavioral reference during the migration. Preserve shortlist validation, identity matching, idempotent imports, stage history, authenticated workspace behavior, and read-only demo separation. Do not run the Python and TypeScript applications against the same live database until migration and concurrency compatibility have been verified.

Require authentication for all workspace and agent-run routes. Keep public demo data separate and read-only. Never include private workspace results in public demo responses. Do not place credentials, private company notes, or real run inputs in the repository or deployment bundle. Ollama remains bound to localhost for local use; no cloud sign-in or cloud key is needed.

## Agent execution and failures

Research and grading are separate local Ollama calls with separate prompts, inputs, outputs, and timestamps. The grader cannot consume the research agent's narrative output. Both may read the same validated evidence and source references. If either call fails, preserve successful earlier outputs, show an actionable retry state, and do not create a Jev decision until both required outputs are available. Retrying a step must not duplicate source records or overwrite a prior successful output without recording a new attempt. The hosted synthetic demo must not silently imply that it ran local Ollama.

Jev receives only the state needed to judge research gaps, including both completed reports and the cited source evidence. Its judgment is advisory to the operator and does not modify the rubric grades. If its response is unavailable, malformed, or too uncertain to support a recommendation under the documented application rule, save the result as unresolved and let the operator choose. Do not convert Jev's probabilities into company rubric scores or silently alter the grader's result.

At a worthwhile probability of 30% or less, Jev's decision is recorded as no further research. Above 70%, the app suggests the highest-probability investigation if it has at least 50% probability and leads the next choice by at least 15 percentage points. Otherwise the follow-up remains unresolved.

All model-produced claims and rationale are treated as untrusted text, rendered escaped, and linked only to source URLs already validated by the CRM. Record the prompt/question version, rubric version, and model identifiers so the decision can be reviewed later.

## Review experience

- The company detail uses an evidence-dossier hierarchy: identity and compact score/source/date summary first; source-linked research claims and dated evidence next; criterion-by-criterion grading and unknowns after that; Jev's recommendation and operator controls remain visible in a distinct review section.
- The research panel shows the report date, source-linked claims, evidence recency, and unresolved questions.
- The grading panel shows all rubric criteria, score, rationale, source links, and explicit unknowns.
- The next-step panel shows Jev's judged evidence gaps and probabilities, the application's transparent recommendation rule, and the unresolved state when the confidence or margin threshold is not met.
- The operator can accept, edit, or dismiss a follow-up. Accepted follow-ups become the company's next action. Every choice records the operator and timestamp.
- The brief contains a compact company profile, the independent grading, Jev's suggested next investigation, and source links for each consequential claim.
- The public demo displays only synthetic records and sample results. It exposes no agent credentials, private records, or mutation controls.

## Acceptance checks

1. A local run on the saved replay creates a research output and a grader output for each shortlisted company, with distinct inputs and persisted outputs.
2. A test grader cannot access the research report and returns the same result when that report changes while source evidence and rubric stay fixed.
3. Jev receives both reports and cited evidence. A recorded response contains one of the supplied follow-up choices, probabilities, and version metadata.
4. Missing evidence remains `unknown`; no component invents source links or changes scores because another agent recommended it.
5. The CRM detail and generated brief show research, criteria grading, and Jev's follow-up together with source links and uncertainty.
6. An operator can accept, edit, or dismiss the suggested next step, and the choice persists without changing the independent research or grade records.
7. Agent or Jev failures can be retried without duplicating evidence or overwriting prior attempts. Jev does not run before successful research and grading outputs exist.
8. TypeScript tests cover shortlist validation, identity matching, persistence, local Ollama request isolation, Jev's confidence/margin rule, and mocked provider calls. A local migration check compares SQLite replay records with Supabase records. A deployed smoke check verifies authenticated Vercel routes, Supabase persistence across cold starts, and isolation of the synthetic read-only demo.

## Round boundary

This round delivers the TypeScript/React CRM, a local Ollama research/grading workflow, TypeSafe Jev recommendations, persistent review of all three outputs, and Vercel/Supabase deployment support for an isolated synthetic preview. It does not automate external outreach, treat Jev as an evidence source, let Jev assign company grades, make the hosted preview access a developer's local model, or publish private company data to the demo.
