"""Small, dependency-free HTML renderer for the sourcing CRM."""

from __future__ import annotations

import html
import json
from urllib.parse import urlsplit


def _e(value) -> str:
    """Escape untrusted values for HTML text and quoted attribute contexts."""
    if value is None:
        value = ""
    if isinstance(value, (dict, list, tuple)):
        value = json.dumps(value, ensure_ascii=False, sort_keys=True)
    return html.escape(str(value), quote=True)


def _url(value) -> str | None:
    """Return a URL only when it is a well formed HTTPS link."""
    if not isinstance(value, str) or not value or any(ord(char) < 32 or ord(char) == 127 or char.isspace() for char in value):
        return None
    try:
        parsed = urlsplit(value)
        if (parsed.scheme.casefold() != "https" or not parsed.hostname
                or parsed.username is not None or parsed.password is not None):
            return None
        parsed.port  # Force urllib to reject malformed ports.
    except ValueError:
        return None
    return value


def _link(url, label=None) -> str:
    safe = _url(url)
    if not safe:
        return f'<span class="muted">{_e(label if label is not None else url)}</span>'
    return f'<a href="{_e(safe)}" target="_blank" rel="noopener noreferrer">{_e(label if label is not None else safe)}</a>'


def _value(value) -> str:
    if value is None or value == "":
        return '<span class="muted">Not recorded</span>'
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, (dict, list, tuple)):
        return _e(value)
    return _e(value)


def _page(title: str, page: str, content: str, *, private=False, csrf="", description="A private sourcing workspace for industrial companies.") -> str:
    demo = page in {"demo", "demo_company"}
    if demo:
        brand = '<a class="brand" href="/demo"><span class="brand-mark" aria-hidden="true">IS</span><span>Industrial Sourcing</span></a>'
        nav = '<nav aria-label="Main navigation"><a href="/demo">Demo directory</a><a href="/login">Sign in</a></nav>'
    elif private:
        brand = '<a class="brand" href="/pipeline"><span class="brand-mark" aria-hidden="true">IS</span><span>Industrial Sourcing<span class="brand-caption">REVIEW WORKSPACE</span></span></a>'
        nav = '<nav aria-label="Main navigation"><a href="/sourcing">Sourcing</a><a href="/pipeline">Pipeline</a><a href="/demo">Public demo</a><form class="nav-form" method="post" action="/logout"><input type="hidden" name="csrf" value="{csrf}"><button class="nav-logout" type="submit">Sign out</button></form></nav>'
    else:
        brand = '<a class="brand" href="/demo"><span class="brand-mark" aria-hidden="true">IS</span><span>Industrial Sourcing<span class="brand-caption">LOCAL CRM</span></span></a>'
        nav = '<nav aria-label="Main navigation"><a href="/demo">Public demo</a></nav>'
    header = f'<header class="site-header"><div class="header-inner">{brand}{nav}</div></header>'
    header = header.replace("{csrf}", _e(csrf))
    footer = '<footer class="site-footer"><span>Industrial sourcing CRM</span></footer>'
    return (
        '<!doctype html>\n'
        '<html lang="en">\n'
        '<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f'<meta name="description" content="{_e(description)}">\n'
        f'<title>{_e(title)} · Industrial Sourcing</title>\n'
        '<link rel="stylesheet" href="/static/style.css">\n'
        '</head>\n'
        f'<body data-page="{_e(page)}">{header}<main class="page-shell">{content}</main>{footer}</body>\n'
        '</html>'
    )


def _notice(error="", message="") -> str:
    parts = []
    if error:
        parts.append(f'<div class="notice notice-error" role="alert">{_e(error)}</div>')
    if message:
        parts.append(f'<div class="notice notice-success" role="status">{_e(message)}</div>')
    return "".join(parts)


def _coverage(coverage) -> str:
    if not coverage:
        return '<p class="muted">No provider coverage recorded.</p>'
    rows = []
    for item in coverage:
        if not isinstance(item, dict):
            rows.append(f'<li><span>{_e(item)}</span></li>')
            continue
        provider = item.get("source", "Unknown source")
        status = str(item.get("status", "unknown")).replace("_", " ")
        count = item.get("count")
        detail = f'{_e(count)} results' if count is not None else _e(item.get("reason") or status.capitalize())
        rows.append(
            f'<li><span class="coverage-name">{_e(provider)}</span>'
            f'<span class="coverage-status">{_e(status)}</span><span class="coverage-detail">{detail}</span></li>'
        )
    return '<ul class="coverage-list">' + "".join(rows) + "</ul>"


def _validated_coverage(coverage) -> str:
    if not coverage:
        return ""
    rows = []
    for item in coverage:
        if not isinstance(item, dict):
            continue
        source = item.get("source", "Unknown source")
        status = str(item.get("status", "unknown")).replace("_", " ")
        checks = item.get("checks")
        detail = f'{_e(checks)} checks' if checks is not None else _e(item.get("reason") or status.capitalize())
        rows.append(f'<li><span class="coverage-name">{_e(source)}</span><span class="coverage-status">{_e(status)}</span><span class="coverage-detail">{detail}</span></li>')
    if not rows:
        return ""
    return '<div class="validated-coverage"><h4>Validated provider checks</h4><ul class="coverage-list">'+''.join(rows)+'</ul></div>'


def _run_card(run) -> str:
    counts = run.get("counts") or {}
    return (
        '<article class="run-card">'
        '<div class="run-heading"><div><p class="eyebrow">Imported run</p>'
        f'<h3>{_e(run.get("run_id"))}</h3></div><time>{_e(run.get("capture_date"))}</time></div>'
        f'<p class="run-scope">{_e(run.get("target_region"))} <span aria-hidden="true">·</span> rubric {_e(run.get("rubric_version"))}</p>'
        f'<p class="run-themes">Themes: {_e(", ".join(run.get("themes") or []))}</p>'
        '<dl class="run-counts">'
        + "".join(
            f'<div><dt>{_e(label)}</dt><dd>{_e(counts.get(key, 0))}</dd></div>'
            for key, label in (("discovered", "Discovered"), ("distinct", "Distinct"), ("scored", "Scored"), ("eligible", "Eligible"), ("shortlisted", "Shortlisted"))
        )
        + '</dl><h4>Recorded source coverage</h4>'
        + _coverage(run.get("coverage"))
        + _validated_coverage(run.get("validated_provider_coverage"))
        + '</article>'
    )


def _source_list(links) -> str:
    if not links:
        return '<p class="muted">No validated source links attached.</p>'
    return '<ul class="source-list">' + "".join(
        f'<li><span class="source-id">{_e(link.get("id", "Source"))}</span>{_link(link.get("url"))}</li>'
        for link in links if isinstance(link, dict)
    ) + '</ul>'


def _sourcing(context) -> str:
    runs = context.get("runs") or []
    companies = context.get("companies") or []
    pending = context.get("pending") or []
    result = context.get("result")
    summary = (
        '<section class="result-banner" aria-label="Import result"><p class="eyebrow">Latest import</p>'
        + "".join(f'<div><strong>{_e(result.get(key, 0))}</strong><span>{_e(label)}</span></div>' for key, label in (
            ("added", "added"), ("updated", "updated"), ("already_imported", "already imported"), ("held", "held for review")
        ))
        + '</section>' if isinstance(result, dict) else ""
    )
    pending_cards = []
    for item in pending:
        pending_id = item.get("id")
        form_id = f"pending-link-{pending_id}"
        options = ''.join(
            f'<option value="{_e(company.get("id"))}">{_e(company.get("name"))} · #{_e(company.get("id"))}</option>'
            for company in companies
        )
        if options:
            link_action = (
                f'<form class="resolve-link-form" method="post" action="/sourcing/pending/{_e(pending_id)}/resolve" id="{_e(form_id)}">'
                f'<input type="hidden" name="csrf" value="{_e(context.get("csrf"))}">'
                '<input type="hidden" name="action" value="link">'
                f'<label for="company-{_e(pending_id)}">Link to an existing company</label>'
                f'<select id="company-{_e(pending_id)}" name="company_id" required><option value="">Choose a company…</option>{options}</select>'
                '<button class="button button-secondary" type="submit">Link evidence</button></form>'
            )
        else:
            link_action = '<p class="muted">Import a shortlisted company before linking this lead.</p>'
        promote_action = (
            f'<form class="resolve-promote-form" method="post" action="/sourcing/pending/{_e(pending_id)}/resolve">'
            f'<input type="hidden" name="csrf" value="{_e(context.get("csrf"))}">'
            '<input type="hidden" name="action" value="promote">'
            '<button class="button button-primary" type="submit">Promote as a new company</button></form>'
        )
        pending_cards.append(
            f'<article class="pending-card"><div class="pending-main"><div class="pending-title"><div><p class="eyebrow">{_e(item.get("capture_date"))} · {_e(item.get("run_id"))}</p>'
            f'<h3>{_e(item.get("name"))}</h3></div><span class="pill pill-hold">Held for review</span></div>'
            f'<p class="held-reason"><strong>Why it is held:</strong> {_e(item.get("reason"))}</p>'
            f'{_source_list(item.get("source_links"))}</div><div class="pending-actions">{link_action}{promote_action}</div></article>'
        )
    return (
        '<section class="page-intro"><div><p class="eyebrow">Workspace / Intake</p><h1>Sourcing</h1>'
        '<p>Import a completed shortlist, review its coverage and decide what to do with held leads.</p></div>'
        '<a class="button button-secondary" href="/pipeline">Open pipeline</a></section>'
        + _notice(context.get("error"), context.get("message"))
        + summary
        + '<section class="panel import-panel"><div class="section-heading"><div><p class="eyebrow">Add research</p><h2>Import a shortlist</h2></div></div>'
        f'<form class="upload-form" method="post" action="/sourcing/import" enctype="multipart/form-data"><input type="hidden" name="csrf" value="{_e(context.get("csrf"))}">'
        '<label for="shortlist">Completed shortlist file</label><div class="upload-row"><input id="shortlist" name="shortlist" type="file" accept="application/json,.json" required><button class="button button-primary" type="submit">Import shortlist</button></div>'
        '<p class="field-help">JSON is validated before it is added. Reimporting the same run is safe and keeps reviewer edits.</p></form></section>'
        '<section class="content-section"><div class="section-heading"><div><p class="eyebrow">Research history</p><h2>Imported runs</h2></div><span class="count-label">'+_e(len(runs))+' runs</span></div>'
        + ('<div class="run-grid">'+''.join(_run_card(run) for run in runs)+'</div>' if runs else '<div class="empty-state"><h3>No runs yet</h3><p>Import a shortlist to start the evidence record.</p></div>')
        + '</section><section class="content-section"><div class="section-heading"><div><p class="eyebrow">Reviewer queue</p><h2>Held leads</h2></div><span class="count-label">'+_e(len(pending))+' awaiting a decision</span></div>'
        + ('<div class="pending-list">'+''.join(pending_cards)+'</div>' if pending else '<div class="empty-state"><h3>Queue is clear</h3><p>There are no leads waiting for an identity decision or corroboration.</p></div>')
        + '</section>'
    )


def _company_row(company) -> str:
    total = company.get("total")
    assessed = company.get("assessed")
    score = f'{_e(total)} points <small>{_e(assessed)} criteria assessed</small>' if total is not None else '<span class="muted">Not scored</span>'
    return (
        f'<article class="company-row"><div class="company-primary"><h3><a href="/companies/{_e(company.get("id"))}">{_e(company.get("name"))}</a></h3>'
        f'<p>{_link("https://" + str(company.get("domain")), company.get("domain")) if company.get("domain") else "<span class=\"muted\">Domain unverified</span>"}</p></div>'
        f'<span class="stage-chip">{_e(company.get("stage"))}</span>'
        f'<div class="company-metric"><span class="metric-label">Owner</span><span>{_value(company.get("owner"))}</span></div>'
        f'<div class="company-metric"><span class="metric-label">Latest research</span><span>{_value(company.get("latest_date"))}</span></div>'
        f'<div class="company-metric"><span class="metric-label">Score</span><span>{score}</span></div>'
        f'<div class="next-action"><span class="metric-label">Next action</span><span>{_value(company.get("next_action"))}</span></div></article>'
    )


def _pipeline(context) -> str:
    companies = context.get("companies") or []
    stages = context.get("stages") or []
    grouped = {stage: [] for stage in stages}
    for company in companies:
        grouped.setdefault(company.get("stage", "New"), []).append(company)
    blocks = []
    for stage in stages:
        group = grouped.get(stage, [])
        blocks.append(
            f'<section class="stage-section"><div class="stage-heading"><h2>{_e(stage)}</h2><span class="count-label">{_e(len(group))}</span></div>'
            + ('<div class="company-list">'+''.join(_company_row(company) for company in group)+'</div>' if group else '<p class="stage-empty">No companies in this stage for the current filters.</p>')
            + '</section>'
        )
    stage_options = '<option value="">All stages</option>' + ''.join(
        f'<option value="{_e(item)}"{" selected" if item == context.get("stage") else ""}>{_e(item)}</option>' for item in stages
    )
    owner_options = '<option value="">All owners</option>' + ''.join(
        f'<option value="{_e(item)}"{" selected" if item == context.get("owner") else ""}>{_e(item)}</option>' for item in context.get("owners") or []
    )
    return (
        '<section class="page-intro"><div><p class="eyebrow">Workspace / Follow-up</p><h1>Pipeline</h1>'
        '<p>Keep every shortlisted company tied to a stage, an owner and a practical next step.</p></div>'
        '<a class="button button-primary" href="/sourcing">Import research</a></section>'
        + _notice(context.get("error"), context.get("message"))
        + '<form class="filter-bar" method="get" action="/pipeline"><div><label for="stage-filter">Stage</label><select id="stage-filter" name="stage">'+stage_options+'</select></div>'
        + '<div><label for="owner-filter">Owner</label><select id="owner-filter" name="owner">'+owner_options+'</select></div><button class="button button-secondary" type="submit">Apply filters</button><a class="reset-link" href="/pipeline">Reset</a></form>'
        + '<div class="pipeline-summary"><strong>'+_e(len(companies))+'</strong> companies match these filters</div>'
        + ('<div class="stage-board">'+''.join(blocks)+'</div>' if stages else '<div class="empty-state"><h2>No stage data</h2></div>')
    )


def _fact_value(entry):
    if isinstance(entry, dict):
        if "value" in entry:
            return entry.get("value")
        if "note" in entry:
            return entry.get("note")
    return entry


def _fact_cards(evidence) -> str:
    facts = evidence.get("facts") or {}
    if not facts:
        return '<p class="muted">No structured facts were attached to this evidence item.</p>'
    rows = []
    for name, detail in facts.items():
        value = _fact_value(detail)
        status = detail.get("status") if isinstance(detail, dict) else None
        uncertain = isinstance(detail, dict) and (detail.get("uncertainty") or status in ("unknown", "unverified", "uncertain"))
        note = detail.get("note") if isinstance(detail, dict) else None
        rows.append(
            f'<div class="fact-item"><dt>{_e(str(name).replace("_", " ").title())}</dt><dd>{_value(value)}'
            + (' <span class="pill pill-uncertain">Unverified</span>' if uncertain else '')
            + (f'<p class="fact-note">{_e(note)}</p>' if note else '') + '</dd></div>'
        )
    return '<dl class="fact-list">'+''.join(rows)+'</dl>'


def _criteria(evidence) -> str:
    criteria = evidence.get("criteria") or {}
    if not criteria:
        return '<p class="muted">No scoring criteria were attached to this item.</p>'
    rows = []
    for name, detail in criteria.items():
        if not isinstance(detail, dict):
            detail = {"points": detail}
        points = detail.get("points", "Unknown")
        if points == "unknown":
            points = "Unknown"
        reason = detail.get("reason") or detail.get("verification_question") or detail.get("note")
        rows.append(
            f'<div class="criterion"><div><strong>{_e(str(name).replace("_", " ").title())}</strong>'
            f'<span>{_e(points) if points is not None else "Unknown"}</span></div>'
            + (f'<p>{_e(reason)}</p>' if reason else '<p class="muted">No reviewer rationale recorded.</p>') + '</div>'
        )
    return '<div class="criteria-list">'+''.join(rows)+'</div>'


def _evidence_card(evidence, index) -> str:
    is_held = bool(evidence.get("reason")) and not evidence.get("criteria") and evidence.get("total") is None
    label = "Held lead evidence" if is_held else ("Original evidence" if index == 0 else "New evidence")
    total = evidence.get("total")
    assessed = evidence.get("assessed")
    score = f'{_e(total)} points · {_e(assessed)} criteria assessed' if total is not None else "Not scored"
    return (
        f'<article class="evidence-card"><div class="evidence-heading"><div><p class="eyebrow">{label}</p>'
        f'<h3>{_e(evidence.get("capture_date"))}</h3></div><span class="run-tag">{_e(evidence.get("run_id"))}</span></div>'
        f'<div class="evidence-meta"><span>{score}</span></div>'
        + (f'<div class="held-reason"><strong>Held reason:</strong> {_e(evidence.get("reason"))}</div>' if evidence.get("reason") else '')
        + '<div class="evidence-columns"><section><h4>Facts and findings</h4>'+_fact_cards(evidence)+'</section>'
        + '<section><h4>Criteria assessed</h4>'+_criteria(evidence)+'</section></div>'
        + '<section class="evidence-sources"><h4>Source links</h4>'+_source_list(evidence.get("source_links"))+'</section></article>'
    )


def _history(history) -> str:
    if not history:
        return '<p class="muted">No stage changes have been recorded.</p>'
    return '<ol class="history-list">' + ''.join(
        '<li><span class="history-dot" aria-hidden="true"></span><div><strong>'
        + (_e(item.get("from_stage"))+' <span aria-hidden="true">→</span> ' if item.get("from_stage") else 'Entered pipeline as ')
        + _e(item.get("to_stage"))+'</strong><time>'+_e(item.get("changed_at"))+'</time></div></li>'
        for item in history
    ) + '</ol>'


def _company(context, *, demo=False) -> str:
    company = context.get("company") or {}
    top = (
        '<section class="breadcrumb"><a href="/demo">Demo directory</a><span aria-hidden="true">/</span><span>Company</span></section>' if demo
        else '<section class="breadcrumb"><a href="/pipeline">Pipeline</a><span aria-hidden="true">/</span><span>Company record</span></section>'
    )
    domain = company.get("domain")
    domain_display = _link("https://" + str(domain), domain) if domain else '<span class="pill pill-uncertain">No verified domain</span>'
    hero = (
        f'<section class="company-hero"><div><p class="eyebrow">{"Public demo record · synthetic" if demo else "Private company record"}</p>'
        f'<h1>{_e(company.get("name"))}</h1><div class="hero-meta">{domain_display}'
        + (f'<span class="stage-chip">{_e(company.get("stage"))}</span>' if not demo else '<span class="pill pill-demo">Read only</span>')
        + '</div></div><a class="back-link" href="'+('/demo' if demo else '/pipeline')+'">← Back to '+('directory' if demo else 'pipeline')+'</a></section>'
    )
    evidence = company.get("evidence") or []
    research = (
        '<section class="content-section"><div class="section-heading"><div><p class="eyebrow">Evidence record</p><h2>Research and findings</h2></div>'
        f'<span class="count-label">{_e(len(evidence))} evidence items</span></div>'
        + ('<div class="evidence-list">'+''.join(_evidence_card(item, index) for index, item in enumerate(evidence))+'</div>'
           if evidence else '<div class="empty-state"><h3>No evidence recorded</h3><p>Import a shortlist to attach dated findings to this company.</p></div>')
        + '</section>'
    )
    if demo:
        action = '<section class="demo-readonly"><span class="readonly-icon" aria-hidden="true">✓</span><div><h2>Read-only demo record</h2><p>This fictional company and its evidence are shown for product demonstration. Reviewer edits and private workspace records are not included.</p></div></section>'
    else:
        stages = context.get("stages") or []
        stage_options = ''.join(f'<option value="{_e(item)}"{" selected" if item == company.get("stage") else ""}>{_e(item)}</option>' for item in stages)
        action = (
            '<section class="detail-grid"><section class="panel edit-panel"><div class="section-heading"><div><p class="eyebrow">Reviewer fields</p><h2>Pipeline details</h2></div></div>'
            + _notice(context.get("error"), context.get("message"))
            + f'<form method="post" action="/companies/{_e(company.get("id"))}/edit" class="edit-form"><input type="hidden" name="csrf" value="{_e(context.get("csrf"))}">'
            + '<label for="company-stage">Stage</label><select id="company-stage" name="stage" required>'+stage_options+'</select>'
            + f'<label for="company-owner">Owner</label><input id="company-owner" name="owner" value="{_e(company.get("owner"))}" autocomplete="name">'
            + f'<label for="company-next-action">Next action</label><textarea id="company-next-action" name="next_action" rows="3">{_e(company.get("next_action"))}</textarea>'
            + f'<label for="company-relationship-notes">Relationship notes</label><textarea id="company-relationship-notes" name="relationship_notes" rows="4">{_e(company.get("relationship_notes"))}</textarea>'
            + f'<label for="company-intro-path">Known introduction path</label><textarea id="company-intro-path" name="intro_path" rows="3">{_e(company.get("intro_path"))}</textarea>'
            + '<p class="field-help">Keep notes factual and useful to the next reviewer.</p><button class="button button-primary" type="submit">Save pipeline details</button></form></section>'
            + '<section class="panel history-panel"><div class="section-heading"><div><p class="eyebrow">Audit trail</p><h2>Stage history</h2></div></div>'+_history(company.get("history") or [])+'</section></section>'
        )
    return top+hero+action+research


def _demo(context) -> str:
    companies = context.get("companies") or []
    cards = []
    for item in companies:
        total = item.get("total")
        assessed = item.get("assessed")
        score = f'{_e(total)} points · {_e(assessed)} criteria assessed' if total is not None else 'Evidence pending'
        cards.append(
            f'<article class="demo-company-card"><div class="demo-card-top"><span class="pill pill-demo">Synthetic</span>'
            f'<span class="stage-chip">{_e(item.get("stage"))}</span></div>'
            f'<h2><a href="/demo/companies/{_e(item.get("id"))}">{_e(item.get("name"))}</a></h2>'
            f'<p class="demo-domain">{_link("https://" + str(item.get("domain")), item.get("domain")) if item.get("domain") else "<span class=\"muted\">Domain unverified</span>"}</p>'
            f'<dl class="demo-card-metrics"><div><dt>Latest research</dt><dd>{_value(item.get("latest_date"))}</dd></div><div><dt>Score</dt><dd>{score}</dd></div></dl>'
            f'<p class="demo-next"><span class="metric-label">Next action</span>{_value(item.get("next_action"))}</p></article>'
        )
    return (
        '<section class="demo-hero"><div class="demo-hero-copy"><p class="eyebrow">Industrial sourcing · public demo</p><h1>Evidence-led sourcing, ready for human review.</h1>'
        '<p>Explore a fictional shortlist through its evidence, source links and pipeline context. Every company and note on this page is synthetic.</p>'
        '<div class="hero-actions"><a class="button button-primary" href="#companies">Browse companies</a><a class="button button-outline" href="/login">Operator sign in</a></div></div>'
        '<div class="demo-hero-graphic" aria-label="Sourcing pipeline stages"><span class="graphic-node node-one">Discover</span><span class="graphic-line"></span><span class="graphic-node node-two">Verify</span><span class="graphic-line"></span><span class="graphic-node node-three">Review</span><span class="graphic-line"></span><span class="graphic-node node-four">Connect</span></div></section>'
        '<section class="demo-notice"><strong>Synthetic, read-only demo</strong><span>This directory is separate from operator workspaces and contains no live company records.</span></section>'
        '<section class="content-section" id="companies"><div class="section-heading"><div><p class="eyebrow">Reviewed shortlist</p><h2>Companies in the demo</h2></div><span class="count-label">'+_e(len(companies))+' records</span></div>'
        + ('<div class="demo-company-grid">'+''.join(cards)+'</div>' if cards else '<div class="empty-state"><h2>Demo records are unavailable</h2><p>Try again after the local demo store has been seeded.</p></div>')
        + '</section>'
    )


def _login(context) -> str:
    return (
        '<section class="login-wrap"><div class="login-card"><p class="eyebrow">Private operator workspace</p><h1>Sign in</h1>'
        '<p>Use the local workspace passphrase to review shortlist imports and manage pipeline records.</p>'
        + _notice(context.get("error"))
        + f'<form method="post" action="/login" class="edit-form"><input type="hidden" name="csrf" value="{_e(context.get("csrf"))}">'
        + '<label for="password">Workspace passphrase</label><input id="password" name="password" type="password" autocomplete="current-password" required><button class="button button-primary" type="submit">Sign in</button></form>'
        + '<p class="field-help"><a href="/demo">Return to the public demo</a></p></div></section>'
    )


def _error(context) -> str:
    status = context.get("status", 500)
    return (
        '<section class="error-wrap"><p class="eyebrow">Request could not be completed</p>'
        f'<h1>{_e(status)}</h1><p>{_e(context.get("error"))}</p>'
        '<a class="button button-secondary" href="/">Return to the start page</a></section>'
    )


def render(page: str, **context) -> str:
    """Render a route named by ``CRMApplication`` as a complete HTML document."""
    if page == "sourcing":
        return _page("Sourcing", page, _sourcing(context), private=True, csrf=context.get("csrf", ""))
    if page == "pipeline":
        return _page("Pipeline", page, _pipeline(context), private=True, csrf=context.get("csrf", ""))
    if page == "company":
        company = context.get("company") or {}
        return _page(company.get("name") or "Company", page, _company(context), private=True, csrf=context.get("csrf", ""))
    if page == "demo":
        return _page("Public demo", page, _demo(context), description="A synthetic, read-only demo of the industrial sourcing CRM.")
    if page == "demo_company":
        company = context.get("company") or {}
        return _page(company.get("name") or "Demo company", page, _company(context, demo=True), description="Synthetic company evidence in a read-only demo.")
    if page == "login":
        return _page("Operator sign in", page, _login(context), description="Sign in to the private industrial sourcing workspace.")
    if page == "error":
        return _page("Request error", page, _error(context), description="The request could not be completed.")
    return _page("Not found", "error", _error({"status": 404, "error": "That page is not available."}))
