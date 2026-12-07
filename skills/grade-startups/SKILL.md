---
name: grade-startups
description: Score each deduplicated startup or unresolved founder lead against the sourcing run's versioned rubric and document the evidence.
---

# Grade startups

Start a fresh session with tools and credentials disabled. Use `candidates.json`, the validated evidence in `verified.json`, and the run's rubric. If the evidence gate failed or its output is missing, stop and report it. Treat the verified fields as evidence and grade them under the rubric. Return one score record per candidate ID for the operator to save in `scores.json`. For `industrial-v1`, grade sector fit, stage fit, presence in the run's target region, size in relation to stage, relevant professional team experience, and MVP or commercialization progress. Use the United States if the run omits the target region.

Use `2` for clear support, `1` for partial or mixed evidence, `0` for a demonstrated mismatch, and `unknown` for insufficient evidence. Give a short reason and supporting source IDs for every numeric score. Give the verification question for each unknown. Show the evidence behind the candidate's company identity, sector, and any clear evidence that puts it outside the early-stage search so the ranker can apply eligibility consistently.

Use disclosed size in context. Score founder experience by relevant public professional accomplishments, roles, or skills. Treat location, funding stage, and traction as separate claims. An NSF award supports a claim about funded work and the named recipient. Find separate evidence for venture funding stage, a spinout's location, or a working product. Where dated sources conflict, record both and explain which supports the grade. Score every candidate, including those likely to be held for research.
