# Refresh recovery on the web

This cumulative patch targets GitHub main at 503c91a931e8caf18da77ebae1f60a290af2ec50. It includes the earlier build and KPI diagnostics patches. Apply it once to the unpatched base. No new dependencies, secrets or database migrations are required.

## Verify a release

1. In a clean local checkout, place the patch outside the repo. Run the commands below before committing. A staged build reports uncommitted changes by design.
2. Once the change has been reviewed and committed, rebuild from a clean tree. Compare the intended commit and the published build timestamp with [the build verification guide](Web-Build.md). A preview does not establish which code is live.
3. After an authorized release, sign in at the published address on your iPhone. Under the gear, open **Web build** and **Check live version**. Open **KPI data check** and use **Check cached data** to inspect saved readings. The read-only endpoints are GET `/api/version` and GET `/api/diagnostics/kpis`.
4. Open Trends, then tap refresh while the background CDS and Treasury checks run. Both paths should finish without an “already refreshing” message. Open **View details** for genuine failures. A tap on a tile shows its date and source. A series update means the check completed, not that the market value changed.
5. Compare the CDS report date and estimate marker with the linked Tacirler bulletin. Verify the Treasury observation against its release calendar. Check that P/E history retains monthly observations. Confirm the basket uses the six named companies and a common date.

```sh
git status --short
git rev-parse HEAD
git apply --check --index ../macrosignals-refresh-recovery.patch
git apply --index ../macrosignals-refresh-recovery.patch
git diff --cached --check
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
npm run check && npm run build && npm run build:web && npm test
```

Before committing, rollback on an otherwise unchanged checkout with `git apply --reverse --check --index ../macrosignals-refresh-recovery.patch` followed by the same command without `--check`. After committing, revert the reviewed commit and rebuild.

## What happens on provider failures

- Concurrent requests for a KPI share one operation per running server process. Separate Replit replicas have independent in-memory work queues. Failed requests deliver the same failure to all waiting callers. Later manual attempts can retry.
- The general Tacirler bulletin listing is backed up by its [daily directory](https://tacirler.com.tr/arastirma/gunluk-bulten). Report links are restricted to the same host and numeric bulletin paths. The adapter tries up to four distinct reports per index. Approximate quotes use ≈ and an inferred report date. The public commentary does not confirm the currency or exact publication time. No current value is hard-coded.
- [GuruFocus](https://www.gurufocus.com/economic_indicators/57/sp-500-pe-ratio) provides the daily trailing P/E for KPI 51. A permitted API token is required. The selected series checks every 24 hours while running, with at least 12 hours between failed automatic attempts in the running instance. Missing keys suspend automatic P/E requests. Existing values stay in place when access is denied or data is malformed, outdated or unavailable.
- The original legacy series is retained as a separate export, and the active series keeps earlier dates. New daily observations are not retroactively treated as final monthly-average observations. The same-date quote from the new source is used in the active series without deleting the original archived value. No HTML fallback, forward P/E, CAPE or operating earnings substitution.
- For a restricted Light price request, the original basket symbols can use the same FMP key on the [Full end-of-day endpoint](https://site.financialmodelingprep.com/developer/docs#historical-price-eod-full). The adapter takes only the matching symbol's close, discloses fallback members in coverage and preserves all six 200-session windows. Authentication and rate-limit stops still apply. If both endpoints decline access, **View details** names the denied symbols. Check the account's entitlements for those listings. Never paste credentials into the browser or a URL.
- A failed FMP dataset can be retried manually after five minutes. Successful dataset reuse and the existing authentication and rate-limit pauses remain 24 hours. Automatic runs keep their existing cadence. No missing member becomes a zero or changes the denominator. The original cache retrieval time and value survive a denied refresh.

See [KPI monitoring](KPI-Monitoring.md) for freshness and diagnostic limitations.
