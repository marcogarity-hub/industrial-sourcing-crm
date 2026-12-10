# Rounds

Base: b2fb0d238d60847d948263e82d6d5bc83fe42130

## 1. Sourcing pipeline

- **Spec:** docs/superpowers/specs/2026-12-07-sourcing-pipeline-design.md
- **Plan:** docs/superpowers/plans/2026-12-07-sourcing-pipeline.md
- **Commits:** 784a526..6fc57b4

### What's new (my own words)

In round 1, I added two main new features to the existing PS5 workflow: a CRM that displayed the research and briefs, and a sourcing pipeline that allowed me to import a shortlist from the workflow or from individual research that stayed persistent on the CRM. This allowed me to have a persistent site that I could go back to and build out a real prospective company list, in comparison to just individual briefs daily.

<!-- attested 2026-12-09 sha256:ee472e3a7a76 -->

### Why next (my own words)

This feature was worth doing next because it allowed the user to have a locally hosted website that they could reference for their company list and add new prospective companies either from the pipeline or their own research. In essence, it created a personal dashboard instead of clustered briefs that are hard to keep track of.

<!-- attested 2026-12-09 sha256:b5ce91889e08 -->

## 2. Independent research and next-step decisions

- **Spec:** docs/superpowers/specs/2026-12-08-independent-research-jev-design.md
- **Plan:** docs/superpowers/plans/2026-12-08-independent-research-jev.md
- **Commits:** a605719..7224b83

### What's new (my own words)

> In round 2, I added independence to the research and grading parts of the pipeline using open-weight models to minimize API credit usage. Instead of having one agent source/research and then grade, to ensure higher-quality leads, we separated these processes into two agents that had more specific instructions to execute their jobs correctly (ie: the research agent used deep research skills to make it more in-depth and complete). Additionally, at the end of the workflow, I added the open-source model Jev. This probabilistic model makes a final decision based on the research and grades whether the company should be researched further or contacted.

<!-- attested 2026-12-09 sha256:0ccd7b9ffaaf -->

### Why next (my own words)

These changes were worth doing because they lead to higher-quality leads and a more accurate scoring system. After all, each agent is independent of the others, so the individual reasoning doesn't influence the output. The research is also better and more complete, which helps the scorer agent with accuracy and provides more nuance. Lastly, the addition of Jev gives a clear recommendation to the user on what to make of the research and what their next steps should be.

<!-- attested 2026-12-09 sha256:28be71e51729 -->
