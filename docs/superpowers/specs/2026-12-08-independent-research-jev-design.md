# Round 2 · Independent research and next-step decisions

## Goal

Extend the sourcing CRM into a cloud-hosted review workflow. A research agent documents current, source-linked company findings. An independent grading agent evaluates those sources against the rubric. Jev receives the research report, grading, and supporting evidence, then selects the most valuable next question for human follow-up.

## Workflow

1. An operator starts a research run for a company or imported shortlist.
2. The research agent receives the company identity, research scope, existing evidence, and approved source material. It returns a dated report containing factual claims, source links, evidence dates, uncertainty, and unresolved questions. It does not assign rubric scores.
3. The grading agent receives the rubric, research sources, and validated evidence. It does not receive the research agent's conclusions or recommendations. It returns a score for each rubric criterion, a source-linked rationale for each supported score, and `unknown` where the evidence is insufficient.
4. The application assembles the research report, independent grades, and cited evidence into Jev's state. Jev answers one typed choice question selecting the highest-priority follow-up from a fixed set derived from the rubric gaps and sourcing context. The options include `no_additional_research` when no follow-up is justified.
5. The application saves each agent's output separately and records Jev's chosen follow-up, returned probabilities, model identifier, question version, and run timestamp.
6. The CRM company detail and generated brief present research, grading, and Jev's decision together. Each claim and score links to validated sources. The operator can accept, edit, or dismiss the suggested follow-up. The human operator retains responsibility for outreach and final sourcing decisions.

## Cloud deployment and storage

Replace the Python server-rendered application with a TypeScript application. Use React for the interactive CRM interface and TypeScript server-side request handlers for authentication, storage access, agent orchestration, and report generation. Deploy the application on Vercel and persist workspace data in Supabase PostgreSQL. Keep local development on the same Supabase schema using a separate development project or schema, with provider calls mocked by default in automated tests. Store Supabase credentials, the CRM session secret, the TypeSafe API key, and research and grading provider credentials in Vercel environment secrets. Load local development values from an ignored `.env` file.

Use the existing Python CRM as the behavioral reference during the migration. Preserve shortlist validation, identity matching, idempotent imports, stage history, authenticated workspace behavior, and read-only demo separation. Do not run the Python and TypeScript applications against the same live database until migration and concurrency compatibility have been verified.

Require authentication for all workspace and agent-run routes. Keep public demo data separate and read-only. Never include private workspace results in public demo responses. Do not place credentials, private company notes, or real run inputs in the repository or deployment bundle.

## Agent execution and failures

Research and grading are separate configured agent calls with separate prompts, inputs, outputs, and timestamps. The grader cannot consume the research agent's narrative output. Both may read the same validated evidence and source references. If either call fails, preserve successful earlier outputs, show an actionable retry state, and do not create a Jev decision until both required outputs are available. Retrying a step must not duplicate source records or overwrite a prior successful output without recording a new attempt.

Jev receives only the state needed to prioritize further research. Its answer is advisory. If its response is unavailable, malformed, or too uncertain to distinguish among follow-up choices, save the result as unresolved and let the operator choose. Do not convert Jev's probabilities into company rubric scores or silently alter the grader's result.

All model-produced claims and rationale are treated as untrusted text, rendered escaped, and linked only to source URLs already validated by the CRM. Record the prompt/question version, rubric version, and model identifiers so the decision can be reviewed later.

## Review experience

- The research panel shows the report date, source-linked claims, evidence recency, and unresolved questions.
- The grading panel shows all rubric criteria, score, rationale, source links, and explicit unknowns.
- The next-step panel shows Jev's selected question and probabilities alongside the question options, plus the evidence gaps that support each candidate.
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
8. TypeScript tests cover shortlist validation, identity matching, persistence, and mocked provider calls. A local migration check compares the existing SQLite replay records with Supabase records. A deployed smoke check verifies authenticated Vercel routes, Supabase persistence across cold starts, and isolation of the read-only demo.

## Round boundary

This round delivers the TypeScript/React CRM, configured research and grading agent calls, Jev-based selection of a next research question, persistent review of all three outputs, and Vercel/Supabase deployment support. It does not automate external outreach, treat Jev as an evidence source, let Jev assign company grades, or publish private company data to the demo.
