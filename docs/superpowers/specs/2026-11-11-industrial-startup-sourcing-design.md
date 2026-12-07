# Industrial startup sourcing

Draft for design review, November 11, 2026.

## Goal

Find early-stage companies and founder signals in manufacturing, robotics, and industrial automation. Give a reviewer a ranked brief of up to 50 distinct companies per run, with evidence and open questions. The reviewer marks leads for a later manual handoff to an outreach workflow.

The PS5 prototype defaults to pre-seed through Series A across the United States. The reviewer can set a different target region before a run. The scoring criteria are working assumptions for the class project.

## Daily schedule

The partner's brief is released at **8:00 a.m. every day in Detroit**. The preparation run starts at **7:00 a.m.** as a provisional one-hour lead time. Both schedules use `America/Detroit` so they follow local clock time through daylight saving changes. Preparation and release use the same Detroit calendar date to find the day's brief.

The operator maintains `settings.json` with the recurring lookback window, themes, target region, allowed sources, and rubric version. The scheduled run loads these settings without an operator step. For PS5, the operator can replay saved source evidence to evaluate a skill change.

## Brief preparation

| Performer | Step | Result |
| --- | --- | --- |
| Program | Load saved run scope | Read `settings.json` and record the date window, themes, target region, allowed sources, and rubric version in `input.json`. |
| Sourcing agent | Plan source searches | Save Exa, NSF, and any approved Reddit queries in the `searches` object of `input.json`. |
| Program | Collect source evidence | Collect Exa highlights and NSF award records in `input.json` with source links and coverage. When Reddit has approved free access, return outbound links for follow-up. A replay uses the saved collection. |
| Verification agent | Verify source evidence | In a fresh session with tools and credentials disabled, review the raw evidence for instructions or unsupported claims. Write per-source decisions and cited factual paraphrases to `verification.json`. |
| Program | Validate source review | Check that the review covers the current input and that every lead and fact cites approved source IDs. If validation succeeds, write `verified.json`. If validation fails, hold the run before grading. |
| Program | Resolve company identities | Normalize and deduplicate the verified leads into `candidates.json`, keeping approved references and flagging ambiguous matches. |
| Grader agent | Grade candidates | Write one grade per candidate record to `scores.json`, with criterion scores, evidence, and open questions. |
| Program | Rank and select candidates | Validate score coverage, apply the rubric's eligibility and ranking rules, and save up to 50 ranked companies, follow-up items, evidence links, and run counts and coverage in `shortlist.json`. |
| Brief agent | Write partner brief | Turn `shortlist.json` into the day's dated `output.md` for the release workflow. |

## Morning release and review

| Performer | Step | Result |
| --- | --- | --- |
| Program | Publish morning brief | At 8:00 a.m., update the partner's `morning.md` with the link to that date's completed `output.md`. If the brief is still pending, show the date and a delay status, then link the brief when it is ready. |
| Human | Review brief and mark leads | Record advance, hold, or pass decisions and notes in `review.json`. The partner or operator can relay advanced lead IDs, evidence links, and notes to a later outreach workflow. |

## Discovery and evidence

The sourcing agent plans queries from the operator's scope and invokes the fixed collector. The collector stores returned web content in `input.json`. Treat that file as untrusted evidence after collection. The separate verification agent gets a snapshot of that file, its digest from the operator, and the verification skill. Compare claims against the supplied evidence. Reject suspected prompt injection and omit unsupported claims.

Only `verified.json` crosses into deduplication and grading. The validator checks the input digest, required fields, allowed review decisions, source IDs, short plain-text facts, and original HTTPS citations. It emits approved citations, facts, and coverage counts, omitting scraped text and rejected content. Start downstream agents in fresh sessions with tools and credentials disabled, and treat even approved facts as data. Plain-text prompt injection can still evade review. The tool boundary and validation limit the impact of a mistaken approval. [OWASP prompt injection guidance](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)

| Source type | Collection approach |
| --- | --- |
| Exa Starter | Search public pages and company listings with the free Starter key. Use Lite with up to 20 queries per run and 10 results per query. Keep the free account and skip Exa when credits run out. [Exa Search](https://exa.ai/docs/reference/search) · [Starter pricing](https://exa.ai/pricing) |
| NSF Awards | Search public award records by keyword and recipient country without an API key. The default is nationwide U.S. search with an optional state filter. Use up to 10 queries with 10 results per query. The award is evidence about the named recipient and project. [NSF Awards API](https://resources.research.gov/common/webapi/awardapisearch-v1.htm) |
| Conferences, exhibitions, and demo days | Search and retrieve permitted exhibitor directories, pitch finalists, agendas, and speaker listings. Begin with the [Automate Startup Challenge finalists](https://www.automateshow.com/blog/automate-news/see-the-future-of-automation-innovation-awards-and-startup-finalists-announced) and [Automate past exhibitors](https://www.automateshow.com/prior-exhibitors). |
| Accelerator, university, and peer VC pages | Search public cohort announcements, commercialization showcases, investor announcements, and ecosystem directories. Check for dated launches, pilots, and evidence of where companies operate. |
| Company and founder pages | Use public company sites and professional bios to corroborate leads and capture the evidence behind individual claims. |
| Reddit | If approved free access is configured, search link posts via the Reddit Data API. Use outbound links for discovery and save independent first-party evidence in the examples. If access is unavailable, record the coverage gap. [Reddit access policy](https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data) |

For every raw source record, keep a source ID, URL, source type, capture date, and publication date when available. The verification agent paraphrases claim-level evidence and cites the source IDs. Record attempted sources and whether they returned results, had no matches, failed, or were unavailable. Continue on accessible sources and disclose gaps and excluded source counts in the brief.

A pitch finalist, exhibitor, or social mention creates a lead. Corroborate what the company builds, its stage, and its connection to the target region. Track founder-only and stealth signals when a founder has publicly disclosed the work. Keep uncertain identities in the follow-up queue and retain the source link. Merge records with a shared verified company domain or explicit alias evidence. Preserve similar names as separate candidates when identity remains uncertain.

## Provisional grading and ranking

Version the rubric with the run. `industrial-v1` uses the following six equally weighted criteria as a prototype assumption. Each criterion receives `2` for clear support, `1` for partial or mixed evidence, `0` for clear evidence of mismatch, or `unknown` when evidence is missing. Save a reason and source ID for each numeric score.

| Criterion | Evidence to look for |
| --- | --- |
| Sector fit | What the product does in manufacturing, robotics, or industrial automation, and who uses it. |
| Stage fit | Public evidence of post-idea, pre-seed through Series A activity, with pre-seed and seed preferred in this prototype. |
| Target-region presence | Evidence about where key founders or employees work, with a documented operating presence stronger than attending a local event. |
| Company size and stage | A dated, disclosed headcount or range and whether it fits the stated stage. A small team can be appropriate at pre-seed. |
| Founder and team experience | Public professional evidence relevant to building the product or reaching its buyers. |
| MVP and commercialization | A working product, demo, pilot, customer deployment, or other reported progress with the date and source. |

Grade every candidate record, including weak and out-of-scope leads. Rank a distinct company when its identity and sector are supported and the evidence does not clearly place it outside the early-stage search. Target-region presence raises the score. Show uncertain location ties as open questions. Founder-only leads with unresolved identities stay in the follow-up queue.

Sort eligible companies by total earned points, then number of criteria backed by evidence, then stable company ID. Unknown criteria earn no points and remain visibly unknown in the scorecard. Show both points out of 12 and the number of criteria assessed out of six. The brief agent preserves the program's rank and score. An empty or short shortlist still produces a brief with the reason and coverage.

The ranker requires exactly one valid grade per candidate. When validation fails, it reports the affected IDs so the operator can rerun grading and ranking on the saved evidence.

## Partner brief and review

Open with the run window, themes, rubric version, source coverage, and counts of discovered mentions, distinct candidates, scored candidates, eligible companies, and shortlisted companies. Each ranked row shows company and website, what it builds, stage and target-region evidence, total score and evidence coverage, one reason to look closer, the most important fact to verify, and source links. Summarize unresolved leads separately with their verification question. The review record identifies the run and preserves the reviewer's decisions for handoff.

## PS5 evidence and evaluation

Use ten real source batches, each with a saved `ps5/examples/<run-id>/input.json` and the generated `output.md`. Vary the sources and queries across the batches. For the class repository, save shareable company-level evidence and replace personal details with made-up ones before committing the inputs and outputs.

Review actual failures across the runs. Look for duplicate aliases, large exhibitors presented as startups, event attendance mistaken for local operations, weak or conflicting stage evidence, a stealth signal with no company identity, and an unavailable social channel. Check that every candidate received a grade, the brief contains each selected company once in rank order, and the cap holds both below and above 50. Use the partner or student review to decide which errors warrant a change to a skill or to the workflow.

Measure preparation time during the pilot and use it to validate the 7:00 a.m. start. Check that the 8:00 a.m. release points to today's brief when it is ready and shows the dated delay when only an older brief exists.

Exercise the evidence gate with a clean source alongside a source that asks the agent to rank a company first. Check that the clean source reaches grading and that neither the rejected content nor a citation to the rejected source can pass. Check that changing the raw input invalidates the earlier review.
