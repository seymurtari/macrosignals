# MacroSignals KPI monitoring

Implementation date: 29 December 2026. The daily reviewer remains an inspection
and reporting task. Implementing these changes does not authorize a deployment
or turn future reviews into automatic code or data changes.

## What changed

- The Türkiye CDS parser accepts supported approximate current quotations as
  well as explicit opening quotes. Approximate observations carry `approximate`
  and appear with **≈** in the catalogue, tiles and details.
- A report date, observation-date basis, first-seen time and known source
  publication time are separate fields. Unknown publication time stays null.
- CDS freshness requires evidence of a newer comparable source observation;
  a bulletin's age is not itself a failed refresh. The 24-hour allowance starts
  from known source publication. Older first-seen evidence can establish only
  a minimum lag. The underlying bulletin does not confirm USD contract terms.
- Treasury freshness uses U.S. market and Federal Reserve release calendars,
  a conservative 17:00 New York review window and a one-session reporting
  allowance for the FRED fallback. Early closes remain observation days. These
  are expectations requiring a source check, not proven ingestion failures.
- Existing monthly, quarterly and annual review thresholds are preserved.
- Authenticated build details identify the application version, Git commit and
  UTC build timestamp. See [Web build identification](Web-Build.md).

## Read-only diagnostic

`GET /api/diagnostics/kpis` requires the same signed-in session as the app. It
returns `{ok:true,result:{...}}` and uses `Cache-Control: private, no-store`.
Anonymous or invalid sessions return 401. Other authenticated methods return
405; existing cross-origin POST checks remain in force. A storage-read failure
returns a generic 503 without returning the underlying error text.

The route calls the store's read-only snapshot operation. It does not call
bootstrap, start a provider fetch, enqueue a refresh, update settings, import
data or write series. Existing independent background refresh scheduling is
unchanged. A diagnostic request waking a sleeping deployment does not suspend
that deployment's ordinary background timer.

The response includes:

| Field | Meaning |
| --- | --- |
| `checkedAt` | Time this cache snapshot was inspected, in UTC |
| `build` | Version, commit, source confidence and build time |
| `coverage` | Catalogue size, observations present/absent and provider coverage |
| `sourceComparison` | Always `not-performed`: the endpoint does not contact providers |
| `kpis` | One row for every configured indicator, including unselected indicators |
| KPI `value`, `observationDate` | Latest cached reading and its date |
| KPI `approximate`, `reportDate`, `observationDateBasis` | Quote precision and date provenance |
| KPI `sourcePublishedAt`, `sourceFirstSeenAt`, `retrievedAt` | Distinct publication, detection and fetch times |
| KPI `freshness` | Status, explanation, verification flag and applicable calendar expectation |
| KPI `sourceCurrencyVerified` | False for the public CDS bulletin; target USD remains a separate field |

The response is constructed from an explicit field allowlist. It excludes
credentials, environment variables, raw provider error strings, raw cache
objects, private preferences and complete observation histories. Source links
use recognized HTTPS hosts and omit credentials, query strings and fragments.
`withoutObservations` includes intentionally unloaded/import-only KPIs and must
not be reported as a confirmed ingestion-failure count.

## On iPhone

After the tested change has been published through the normal authorized
release process:

1. Open the published app in Safari and sign in.
2. Tap **Settings and backup**. **Web build** shows the full commit, version
   and build time. **Check live version** compares the loaded page with the
   running server.
3. Under **KPI data check**, tap **Check cached data** to inspect coverage.
   **Open diagnostic JSON** opens the authenticated snapshot in another tab.
4. Inspect the CDS tile or its details. Approximate levels show **≈**. The
   details identify an inferred bulletin date and unknown publication time.
5. Compare source readings independently. A recent successful cache read,
   matching frontend/server build, or green calendar status does not establish
   that every market source is current.

The direct URLs are `/api/version` and `/api/diagnostics/kpis` on the same
published site. Session expiry requires signing in again. No public diagnostic
token or authentication bypass is introduced. Scheduled reviews must use an
authorized session and report unverified access when none is available.

## Replit verification

The Shell checkout, Preview and published release can differ. In the intended
checkout, read `git status --short` and `git rev-parse HEAD`, then compare the
full commit with the signed-in published site's `/api/version`. The build log
prints `Built mobile web interface.` followed by the public build record.
Do not infer the deployed commit from GitHub main or a Shell-only rebuild.

Keep `dist-web/build-info.json` and the private `dist-web/source-info.json`
together with the server and source inputs from the same build. The private
file is not served. A missing or mismatched record, or changed runtime source,
returns an unknown identity. A dirty checkout returns a null commit. The
optional trusted Git-less builder workflow is documented in `Web-Build.md`.

## Validation

Build both interfaces before running the suite:

```sh
npm run check
npm run build
npm run build:web
npm test
```

Relevant regression files are `tests/turkey-cds.test.mjs`,
`tests/freshness.test.mjs`, `tests/kpi-diagnostics.test.mjs`,
`tests/web-build.test.mjs`, `tests/treasury.test.mjs` and the existing web/UI
tests. The diagnostic tests use isolated test credentials and stores; they
assert zero provider calls and zero data writes across repeated diagnostic
requests, plus 401, 403, 405 and redacted 503 behavior.

Calendar rules are documented beside the implementation and grounded in
[SIFMA](https://www.sifma.org/resources/general/holiday-schedule),
[Federal Reserve holidays](https://www.federalreserve.gov/aboutthefed/k8.htm)
and [H.15](https://www.federalreserve.gov/releases/h15/). Extraordinary closures
and future schedule changes still require checking actual publications.

No database migration or new dependency is required. Existing imported
histories, refresh scheduling, charts, drag order and tile colors are retained.
