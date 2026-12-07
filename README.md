<img src="assets/banner.webp" width="100%" alt="field-inspections-dashboard banner"/>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

# Field Inspections Dashboard

A data pipeline and static-site dashboard that turns raw field-inspection records from a third-party
mobile app into a monitoring panel, monthly reports and certification spreadsheets for a
public-sector client. Built at **Intervalor Data** (2026).

> This repository is a **case study plus a clean-room reimplementation** of selected patterns.
> It contains no client code, data, names or infrastructure details. All sample data is synthetic.

---

## Context

- A team of field technicians runs compliance inspections across **~1,800 commercial sites** in
  **15 business lines** (retail, food & beverage, rentals, advertising, vending, banking…), capturing
  checklists and photos in a third-party inspection app.
- Monthly reporting was manual: exports pasted into Excel macros, Word reports assembled by hand,
  the certification sheet filled in cell by cell.
- The client had no real-time visibility; the team learned about data problems at month end.
- The data lives in a SaaS with a REST API whose documentation did not match production behaviour.

## My role

Sole designer and developer, end to end: architecture, data extraction, dashboard, CI/CD, auth,
reporting automation and operations. I worked directly with the operations team to turn their rules
into code and with the client's IT to get access approved. **~360 commits in ~5 months.**

## Architecture

```mermaid
flowchart LR
  A[Inspection SaaS<br/>REST API] -->|incremental pull<br/>every 3 h| B[Python extractor<br/>pandas + httpx]
  M[Master data<br/>Excel in M365] -->|Graph API| B
  B --> C[(CSV star schema<br/>cached between runs)]
  C --> D[Static renderer<br/>Plotly + vanilla JS]
  C --> R[Report generators<br/>Word + Excel]
  D --> E[Static Web App<br/>Entra ID auth]
  E --> F[Serverless functions<br/>photo proxy · file proxy · refresh · roles]
  F -->|token server-side| A
  G[GitHub Actions<br/>cron + on-demand] --> B
```

**Why this shape:** a design built around a SQL database, webhooks and a commercial BI tool had been
proposed. I replaced it with **static generation**: the data volume (tens of thousands of records)
fits comfortably in a precomputed site, so there is no database to run, no BI licences, nothing
to patch, and every build is reproducible from versioned code plus cached data.

## Key decisions

| Decision | Rejected alternative | Why |
|---|---|---|
| Pre-rendered static dashboard | SQL + BI tool + webhooks | Volume fits; zero servers, zero licences, deterministic builds |
| Cached history + 3-month live window with merge | Full re-extraction each run | ~20× fewer API calls; old periods stay frozen as reported |
| Deletions propagate only **inside** the queried window, with an abort threshold | Pure upsert (never delete) | Records deleted at source kept inflating counts; a blind delete would wipe data on a partial API response |
| Server-side photo proxy with domain allow-list | Direct links to the SaaS | Photos need a session; the token never reaches the browser; SSRF guarded |
| File proxy that answers **302 to a pre-signed URL** | Streaming bytes through the function | No payload limits, no egress through the function, original filename preserved |
| Client vs internal views removed **at build time** | Hiding tabs with CSS/JS | Hidden data is still in the HTML; the client build simply doesn't contain it |
| Roles assigned by an API function from an allow-list | Per-user invitations | Invitations expired silently; one source of truth, versioned |
| Heavy drill-down data in a separate lazily-fetched JSON | Everything inline | Main page went from 3.6 MB to 0.8 MB |

The full set (28 decision records) was kept in the original repo as ADRs.

## Results

| Area | Before | After |
|---|---|---|
| Data freshness | Monthly, manual | **Every 3 h** automatically + on-demand button (rate-limited) |
| Photo evidence linked to records | Shallow extractor | **85×** more photos found (recursive extractor over nested payloads) |
| Dashboard payload (client build) | 3.6 MB | **0.8 MB (−78 %)** |
| Archive build of the previous contract | 25 MB | **1.4 MB (−95 %)** |
| Records displayed on the wrong day | ~1.7 % (UTC read as local time) | **0**, with a 23-case regression test |
| "Unclassified" records | ~700 | **0** |
| Headline monthly count | Overstated by ~64 % (non-quality checks mixed in) | Quality and non-quality counted on separate axes |
| False "never visited" sites in the pending view | ~440 | **1** |
| Official monthly valuation report | Built by hand | Reproduced **16 of 16 rows** by code, locked by a golden-data test |
| Certification sheet | Filled in by hand | Generated; matches the hand-made one on all areas checked |
| Monthly report (Word) and certification (Excel with live formulas) | Manual assembly | Generated on every refresh |

## Engineering practices

- **CI gate before touching data:** ~200 offline checks across 22 test suites run before each
  extraction; if a business rule breaks, the pull doesn't run.
- **Golden-data tests** against real delivered documents, frozen with the master data of their period
  so editing today's master file doesn't turn them into false alarms.
- **Fail loudly, degrade softly:** an optional source missing shows an info box, the rest of the panel
  renders; a destructive operation above threshold aborts and shouts.
- **Defensive config loading:** files located by pattern and by the date in their name, header row
  detected instead of hard-coded, column names normalised, staleness warnings promoted to CI
  annotations.
- **Security:** least-privilege roles, token kept server-side, SSRF allow-list, client build stripped
  of internal analytics, a dedicated identity app with minimal scopes (`openid profile email`) so
  the client's IT could approve it.
- **Docs as code:** architecture doc, decision records, runbooks and a changelog with a table of
  *claims that turned out to be wrong*, so nobody reuses a debunked conclusion.

## Lessons

- [The API returned UTC; the UI already converted it](docs/lessons/01-utc-read-as-local.md)
- [Propagating deletions without trusting a partial response](docs/lessons/02-authority-window.md)
- [A temporal dead zone left the page dead with a green deploy](docs/lessons/03-temporal-dead-zone.md)
- [An empty CI secret is not an absent one](docs/lessons/04-empty-secret.md)
- [Search payloads by shape, not by field name](docs/lessons/05-search-by-shape.md)
- [Broken images were an expired session, not a broken token](docs/lessons/06-expired-session.md)

## Demos

Two clean-room reimplementations, each with its tests and no external services.

**1. Incremental refresh** — [`src/incremental_merge.py`](src/incremental_merge.py). Upsert by key,
**authority-window deletion** with cascade to child tables, and a safety threshold that aborts on a
suspiciously partial response.

```bash
python -m unittest discover -s tests -v        # 9 tests, needs pandas
```

**2. Secure proxies** — [`functions/`](functions/). Two serverless handlers written as pure functions
with injected `fetch`, so they run under any host (Azure Functions, Lambda, Express) with a thin adapter:

- [`photo-proxy.js`](functions/photo-proxy.js): serves private images from a third-party API. The token
  stays server-side; targets are checked against a host allow-list (https only, no userinfo, no custom
  port) and **every redirect hop is re-checked**, so an allowed host cannot bounce the proxy to an
  internal address. Non-image responses are refused (see lesson 06).
- [`file-proxy.js`](functions/file-proxy.js): answers **302 to a short-lived pre-signed URL** instead of
  streaming bytes, with a Microsoft Graph adapter and the `$select` gotcha documented in place.

```bash
cd functions && node --test                     # 19 tests, Node >= 20, zero dependencies
```

The tests were mutation-checked: removing the host check or the content-type check makes them fail.

## Stack

Python (pandas, httpx, tenacity, Plotly, python-docx, openpyxl, matplotlib) · vanilla JS ·
Node.js serverless functions · Azure Static Web Apps · Microsoft Entra ID · Microsoft Graph ·
GitHub Actions · Markdown docs and decision records.
