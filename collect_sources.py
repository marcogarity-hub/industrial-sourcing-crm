"""Collect public source evidence for the PS5 sourcing skill."""

import argparse
from datetime import date
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


RESTRICTED_DOMAINS = ("reddit.com", "redd.it", "x.com", "twitter.com", "pitchbook.com")
QUERY_LIMITS = {"exa": 20, "nsf": 10, "reddit": 5}


def get_json(url, headers=None, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    request = Request(url, data=data, headers=headers or {})
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def public_link(url):
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    return (
        parsed.scheme == "https"
        and host
        and not any(host == domain or host.endswith(f".{domain}") for domain in RESTRICTED_DOMAINS)
    )


def source(provider, url, title, text, published_date):
    return {
        "id": f"{provider}-{sha256(url.encode()).hexdigest()[:16]}",
        "url": url,
        "source_type": provider,
        "title": title,
        "text": text,
        "published_date": published_date,
        "capture_date": date.today().isoformat(),
    }


def search_exa(query, key):
    payload = {
        "query": query["query"],
        "type": "lite",
        "numResults": 10,
        "excludeDomains": list(RESTRICTED_DOMAINS),
        "contents": {"highlights": True},
    }
    for field in ("category", "includeDomains", "startPublishedDate", "endPublishedDate"):
        if field in query:
            payload[field] = query[field]
    result = get_json(
        "https://api.exa.ai/search",
        {"x-api-key": key, "Content-Type": "application/json"},
        payload,
    )
    return [
        source("exa", hit["url"], hit.get("title"), "\n".join(hit.get("highlights") or []), hit.get("publishedDate"))
        for hit in result["results"] if public_link(hit.get("url") or "")
    ]


def search_nsf(query):
    params = {
        "keyword": query["query"],
        "awardeeCountryCode": query.get("country", "US"),
        "rpp": 10,
    }
    if query.get("state"):
        params["awardeeStateCode"] = query["state"]
    result = get_json(f"https://api.nsf.gov/services/v1/awards.json?{urlencode(params)}")
    records = []
    for award in result["response"].get("award") or []:
        recipient = award.get("awardeeName") or award.get("awardee", "Unknown recipient")
        location = ", ".join(filter(None, (award.get("awardeeCity"), award.get("awardeeStateCode"))))
        text = f"Award recipient: {recipient}\nRecipient location: {location}\n\n{award.get('abstractText', '')}"
        records.append(source(
            "nsf", f"https://www.nsf.gov/awardsearch/show-award?AWD_ID={award['id']}",
            award.get("title"), text, award.get("date"),
        ))
    return records


def search_reddit(query, token, user_agent):
    params = {"q": query["query"], "sort": "new", "t": "month", "limit": 20}
    result = get_json(
        f"https://oauth.reddit.com/search?{urlencode(params)}",
        {"Authorization": f"Bearer {token}", "User-Agent": user_agent},
    )
    # Only link discoveries go to the operator. Archive confirmed first-party evidence.
    links = [post["data"].get("url_overridden_by_dest") or post["data"].get("url", "")
             for post in result["data"]["children"]]
    return [url for url in links if public_link(url)]


def collect(run):
    searches = run.get("searches") if isinstance(run, dict) else None
    if not isinstance(searches, dict):
        raise ValueError("Run input requires a searches object")
    for provider, queries in searches.items():
        if provider not in QUERY_LIMITS or not isinstance(queries, list) or len(queries) > QUERY_LIMITS[provider]:
            raise ValueError(f"Invalid or over-limit search list for {provider}")
        for query in queries:
            if not isinstance(query, dict) or not isinstance(query.get("query"), str) or not query["query"].strip():
                raise ValueError(f"Each {provider} search requires a nonempty query string")
            if provider == "exa" and query.get("category") == "company" and (
                "startPublishedDate" in query or "endPublishedDate" in query
            ):
                raise ValueError("Exa company search does not support publication date filters")

    exa_key = os.getenv("PS5_EXA_STARTER_KEY")
    reddit_token = os.getenv("PS5_REDDIT_FREE_TOKEN")
    reddit_agent = os.getenv("PS5_REDDIT_USER_AGENT")
    sources = {record["url"]: record for record in run.get("sources", [])}
    coverage = []
    reddit_links = set()

    for provider, queries in searches.items():
        if provider == "exa" and not exa_key:
            coverage.append({"source": provider, "status": "unavailable", "reason": "Starter key not set"})
            continue
        if provider == "reddit" and not (reddit_token and reddit_agent):
            coverage.append({"source": provider, "status": "unavailable", "reason": "Approved free access not configured"})
            continue

        for query in queries:
            status = {"source": provider, "query": query["query"]}
            coverage.append(status)
            try:
                if provider == "exa":
                    results = search_exa(query, exa_key)
                elif provider == "nsf":
                    results = search_nsf(query)
                else:
                    results = search_reddit(query, reddit_token, reddit_agent)
            except HTTPError as error:
                status.update(status="failed", reason=f"HTTP {error.code}")
                if error.code in (401, 402, 403, 429):
                    break
                continue
            except (URLError, TimeoutError, ValueError, KeyError, TypeError) as error:
                status.update(status="failed", reason=type(error).__name__)
                continue

            status.update(status="results" if results else "no_matches", count=len(results))
            if provider == "reddit":
                reddit_links.update(results)
            else:
                for record in results:
                    sources.setdefault(record["url"], record)

    return {
        "target_region": "United States",
        **run,
        "sources": list(sources.values()),
        "coverage": coverage,
    }, sorted(reddit_links)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="run input.json containing a searches object")
    args = parser.parse_args()
    run = json.loads(args.input.read_text(encoding="utf-8"))
    try:
        evidence, reddit_links = collect(run)
    except ValueError as error:
        parser.error(str(error))

    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=args.input.parent, delete=False) as output:
        staged = Path(output.name)
        try:
            json.dump(evidence, output, indent=2, ensure_ascii=False)
            output.write("\n")
            output.close()
            staged.replace(args.input)
        finally:
            staged.unlink(missing_ok=True)
    print(json.dumps({"coverage": evidence["coverage"], "reddit_discovery_links": reddit_links}, indent=2))


if __name__ == "__main__":
    main()
