# Türkiye five-year USD sovereign CDS — integration and source decision

**Review date:** 28 November 2026. **KPI:** `tr-cds-5y-usd`, priority 172; daily level, basis points; opt-in, existing Credit & banking group. This is the spread for five-year USD sovereign credit protection, not a USD bond yield, a default probability, an upfront price, or a TRY contract. 100 bp = 1 percentage point. A 300 bp spread remains 300 in the CSV, not 3 or 0.03.

## Provider verification and cost

| Provider | Publicly verified | Not verified / required |
|---|---|---|
| [World Government Bonds](https://www.worldgovernmentbonds.com/cds-historical-data/turkey/5-year/) | Its chart advertises coverage beginning 15 December 2015 (through 28 November 2026 when reviewed). Public browser viewing. | Daily completeness, source contract details (including USD), data license, authorized export/API, price. [Terms/privacy policy](https://www.worldgovernmentbonds.com/terms-privacy-policy/) primarily describes privacy and does not grant a machine-ingestion license. The site reserves rights and credits other providers. Do not scrape or extract chart payloads. |
| [Cbonds 13873](https://cbonds.com/indexes/13873/) | Daily basis-point data, ICE Data Derivatives, senior foreign debt (SNRFOR); Excel formula `CbondsIndexValue(13873, date)` documented. Numerical values masked without appropriate access. | Exact contract currency and quote convention, earliest available observation, number of rows, historical export, API method/entitlement, license for hosted use. USD is the target definition, not confirmed by the public Cbonds page. |
| [Cbonds API](https://cbonds.com/api/) | Application and quote required; company-only API access; pricing depends on data scope and onward transmission. API FAQ says historical quote data not available through API, with separate bulk historical file service; do not assume this general limitation resolves the specific index method. | Annual fee and historical file charge are not published for 13873. Confirm index-specific endpoint, historical export and rights with vendor. General limits: 1,000 rows/response, 30 calls/minute/endpoint, 10,000/day/endpoint; not a promise of entitlement. |
| [ICE Data Derivatives](https://www.ice.com/fixed-income-data-services/data-and-analytics/derivatives/credit) | Commercial single-name, sovereign and other CDS curves; general service advertises 18+ years of history and EOD/intraday delivery. | Exact Türkiye five-year USD history and cost; vendor quote needed, including third-party Cbonds delivery rights. |
| [Investing.com reference](https://www.investing.com/rates-bonds/turkey-CDS-5-year-usd-historical-data) | Explicit Turkey CDS 5 Years USD public chart, useful for instrument-definition cross-check. | No reusable API license or complete historical coverage established; not connected or scraped. |

[Cbonds user agreement](https://cbonds.com/user-agreement/), §§4.16 and 7.2: website automation is prohibited, and use/dissemination in third-party-accessible systems is restricted. Separate written data-feed permission is necessary. A browser account or Excel formula does not automatically entitle exports into MacroSignals. Ask specifically about encrypted/private hosted storage, the single authorized user, display, backups, raw/derived exports, retention, and expiry of entitlement. Do not upload entitled observations or credentials to GitHub. A private password-protected app does not by itself establish data rights. No paid subscription or test account has been opened.

## Integration decision

MacroSignals checks Tacirler Yatırım’s daily bulletin directory hourly while the app is running, and checks when the web app wakes. This runs independently of the watchlist and general auto-refresh preference. The parser accepts an explicit Türkiye five-year CDS opening quote in basis points and the date of its bulletin. The bulletin does not specify settlement currency or an ICE contract identifier. The series is indicative and may differ from an end-of-day USD dealer quote.

The latest bulletin link and dated observations are saved with the series. Corrections replace same-date values, missing publications leave a gap, and fetch failures preserve prior data. The freshness indicator uses a 24-hour upper bound measured from midnight in Istanbul on the observation day. Existing manually imported series retain their distinct history and source. A sleeping Autoscale instance checks again when it wakes.

## Import steps

1. Obtain a licensed consistent daily series for the exact USD five-year contract, and permission to use it in the target desktop or hosted environment.
2. Normalize to CSV columns `date,value` (optional `available_date`). Use `YYYY-MM-DD` and basis points. Leave missing values blank or `NA`; never substitute zero or interpolate. Confirm actual quote dates, not download dates. Keep provider metadata and entitlement alongside your source file.
3. In KPI catalogue, select Türkiye (Turkey) 5-year USD sovereign CDS (172), open Details, and choose Import CSV. Use ordinary revised/imported history unless the provider proves historical first-release values and their availability dates. The parser cannot verify that assertion.
4. Verify displayed spread, actual coverage dates and count against the vendor. Existing trends display monthly samples while underlying data and exported dates remain daily. Correlations, rules and analysis reuse the existing system. No 20-year promise.
5. For updates, combine the same vendor's historical and new observations in one normalized CSV (deduplicate and verify revised quotes), then reimport. Backup/exports only where permitted. If using the existing desktop app, rebuild locally; if using Replit, only republish after approval and successful testing.

## Live integration acceptance gate (not implemented/enabled)

Request a written quote for exactly one series: Republic of Türkiye, five-year USD sovereign CDS, senior foreign reference debt, daily EOD par spread (bps), all available history starting ideally 2006 or earlier, and continuing daily updates. Ask for the exact series identifier (is 13873 the correct USD contract?), historical first/last date, quote type, time zone and publication calendar, corrections policy, sample JSON/CSV, entitlement and total annual + one-time cost. Confirm whether the account must be a company and the permitted hosting and exports. If approved, implement the actual documented endpoint or licensed file delivery with server-side credentials, explicit opt-in, fixture and authenticated tests, history retention, stale-cache fallback and separate license review. Do not invent API endpoints or assume access based on a public chart.

## Verification

Run `node --test tests/turkey-cds.test.mjs`, then `npm test`, `npm run check`, `npm run build:web`, and `npm run build` in the complete checkout. Validate the actual UI and production storage with a permitted sample in an isolated development workspace before deploying. This patch requires no actual licensed observations to run its tests; all numerical fixtures are synthetic.
