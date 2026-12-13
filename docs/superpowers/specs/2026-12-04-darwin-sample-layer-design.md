# Darwin-derived sample layer

Design, 2026-12-04. Status: **proposed**. Gate: DS-916 clean-day comparison (first runs inconclusive: the Darwin feed stalled); phase 1 shadow not started.

File and line references below are approximate as of 2026-12 and point into the Distant-Signal repositories named in each paragraph. Config and metric names are proposals, not existing code.

## Outcome so far

The first DS-898 comparison runs were captured on 2026-12-04 and 2026-12-05, and again on 2026-12-11 and 2026-12-12. Results, treating the groups and aliases mapping as part of the match:

| Measure | Result | Phase 1 criterion (section 5.3) |
|---|---|---|
| Row match with the group and alias mapping | 99.6% (12-04/05 run, clean slots), 99.64% (12-11/12 run, toc-tolerant rerun on one evening) | at least 97% |
| Forecast within 1 minute | 91.3% (12-04/05, clean slots); 90.8% to 91.2% (12-11/12) | at least 97% |
| Delayed-class agreement | 97.8% (12-04/05, clean slots); 97.2% to 97.6% (12-11/12) | at least 98% |
| Destination agreement, with groups | 96.2% | at least 99% |

Notes on the table. The 12-04/05 figures come from its clean slots, measured before the Darwin Push Port feed stalled (see [the snapshot design](2026-12-11-darwin-pushport-snapshot-design.md)). The 99.64% row match for 12-11/12 is from the toc-tolerant rerun on one evening only (107 slots); the strict run gave 80.0%.

The forecast and delayed-class shortfalls are not an outage effect: the clean 12-04/05 slots showed forecast within 1 minute at 91.3%, delayed-class agreement at 97.8% and a delayed symmetry of 0.17, and the 12-11/12 run reproduced almost the same numbers (symmetry 0.14 to 0.15). They are most likely a measurement artefact. The comparison sets LDBWS's last-seen estimate (the sample is a snapshot every 5 minutes) against Darwin's final state (`darwin_calls` keeps only the latest values), so Darwin keeps updating after the last LDBWS poll. The forecast differences are symmetric at plus or minus 1 minute, and Darwin-only delayed counts exceed LDBWS-only by about 6 times. These measures are to be re-measured concurrently in shadow mode (phase 1), not judged from this offline comparison.

What the outages did spoil is coverage and the other figures. In the second run no 12-12 slot survived the stall filter, only the evening of 12-11 could be judged, and 39% of 12-11 Darwin services lacked an operator code because Darwin only resumed at 10:06Z. The cancellation counts and lag figures, and the touches (later-calls) agreement, are not reliable for the same reason.

The destination mapping gap (airport pseudo-CRS codes, terminus versus onward destinations, group and alias pairs) is a real finding, to fix before judging destination agreement. The gate (DS-916) is therefore still open. Next step: recapture once Darwin has been healthy for a full day, treat forecast and delayed-class agreement as a shadow-phase measurement, fix the destination mapping gap and rerun the destination comparison, and only then start phase 1 (shadow). No code for this design exists yet.

## Headline findings

- The aggregator consumes one board-shaped input, `HashMap<crs, StationSample>`. Everything downstream is a pure function of it. So the design is a Darwin adapter that builds the same map, selected per line, with `aggregate()` and `classify()` untouched.
- No grant change is needed to read Darwin. `darwin_*` have `aggregator: SD`, and the aggregator role is in `read_shared`, which also covers `tiploc_crs`, `station_crs_groups` and `ingest_freshness`. This was read from `db-grants.yaml` and not tested against a database.
- `darwin_calls` needs a station-first index. The DS-898 compare script already pays seconds per query for this reason. The proposal is a partial index `(tiploc, ssd, ptd) WHERE ptd IS NOT NULL`, built concurrently.
- The aggregator has no hysteresis on sample-inferred statuses. It reclassifies every 60 s, history rows are written on every normalised change, and the notifier pushes escalations at once (de-escalations wait the 20-minute cooldown). The main risk is a push burst when a line's Darwin reading has a different rank from its LDBWS reading. Mitigation is gating on shadow disagreement data and cutting over one line at a time.
- Daily and half-hourly stats do not use retained boards. They accumulate per cycle from an in-memory ledger keyed by `service_id`. So Darwin-derived stats need no new history table to match today, and `rid` is a better key.
- Not verified: all performance figures (no prod DB used), LDBWS's own row selection and ordering rules, `toc` vs `operatorCode` agreement, and destination-CRS agreement (DS-898 does not report it). Full list in 5.2.
- Config and metric names (`SAMPLE_SOURCE`, `SAMPLE_SOURCE_DARWIN_LINES`, `aggregator_darwin_shadow_*` and so on) are proposals, not existing code.
- Retiring `station_samples` is the long pole. Consumers beyond the aggregator are the api departures route and board overlay, per-station sample-stats, the station board LDBWS platform fallback, ds-store gaps and freshness, and the notifier skip check.

# Design: deriving the aggregator's sample-style delay signal from Darwin

Research and design only. No code, PRs or production writes were made. Sources read: ds-workers (aggregator, notifier, docs/sample-filter.md), ds-core (common crate, ds-store migrations and db-grants.yaml, lines catalogue, docs), ds-ingest (docs/darwin-pushport.md), ds-api (station board, station stats), ds-pollers (poller-ldbws), ds-deploy (values and aggregator template), and the landing repo's TRUST specs (2026-08-29 inference design, 2026-09-03 transition design). Section 5.2 lists what could not be verified.

## 0. Summary and recommendation

1. The aggregator consumes exactly one board-shaped input: `HashMap<crs, StationSample>` (each `StationSample` = `polled_at` + up to 10 `StationDeparture`). Everything downstream (the `touches` rule, `classify`, `MIN_AFFECTED_TRAINS`, availability, the dedup/daily/half-hourly stats, the incident escalation) is a pure function of that map. The lowest-risk design is therefore an **adapter that builds the same map from Darwin** (`darwin_calls` + `darwin_services`), selected per line, with `aggregate()` and `classify()` untouched. No threshold changes, no new status semantics in the first phases.
2. Darwin gives a strictly better row identity (RID, durable) and the full calling pattern (origin, all later calls, per-call cancellation), so `touches` and skipped-stop detection can be at least as good as with a board. The things Darwin lacks are small for the aggregator's purposes: delay reason text (cosmetic "Main cause" suffix), and "delayed, no time" parity questions.
3. The one real engineering item is **a station-first index on `darwin_calls`** (the PK leads with `rid`; the DS-898 compare script already pays seconds per query because of this). A partial index `(tiploc, ssd, ptd) WHERE ptd IS NOT NULL` makes a whole 560-station read a few tens of thousands of index entries per cycle.
4. Rollout is shadow first (both maps computed, only the legacy one used, disagreement metrics), then per-line cutover with LDBWS fallback, then default flip, then reducing poller-ldbws, then retiring `station_samples` (which has many non-aggregator consumers; that is the long pole).
5. The notifier has no protection against a source switch: the aggregator classifies instantaneously every 60 s with no hysteresis, history rows are written on every normalised change, and escalation pushes at once. The main risk is a push burst when a line's Darwin reading has a different rank from its LDBWS reading. The mitigation is gating on shadow disagreement data, one line at a time, plus an optional escalation confirm counter for the Darwin source.

## 1. Current-state data flow (what the aggregator reads per line per cycle)

Cycle: every `POLL_INTERVAL_SECS` = 60 s, single replica (the chart fixes the aggregator Deployment at 1 replica), in `crates/aggregator/src/main.rs::run_cycle`.

```text
Inputs loaded each cycle
  custom_lines                 -> merged into the static line catalogue (ds-core lines/*.toml, 258 files)
  incidents (layer 1)          -> matcher -> per-line IncidentMessage statuses
  station_samples              -> SELECT crs, polled_at, departures FROM station_samples (all ~579 rows, JSONB)
       drop_stale_samples      -> rows with polled_at older than 15 min removed (STATION_SAMPLE_MAX_AGE_MINUTES)
       drop_non_train_departures -> bus/ferry rows removed (mode Some)
       (truncated_to and station_sample_failures are NOT read by the aggregator: StationSample.truncated_to is
        hard-coded None in station_sample_from_row; a truncated board is treated as a full one)
  full_coverage_line_stats     -> layer 3 (TRUST), plain-UTC service_date today; full_coverage windows if mode != off
  station names                -> incident place resolution only

Per line (aggregation::aggregate)
  relevant_departures(line, samples, rule)
     for crs in line.sample_stations:  dep in samples[crs].departures
     keep dep if belongs_under(dep, crs, line, rule):
        legacy : dep.operator in line.operators
                 AND (line.destination_crs_filter empty OR dep.destination_crs in filter)
                 AND headcode_matches (headcode is always None from LDBWS, so never narrows; no catalogue line sets
                 headcode_prefixes today: 0 of 258 files)
        touches: legacy OR (operator in line.operators AND headcode ok AND pattern_touches)
                 pattern_touches = board station, destination, or any later calling point is in the line's
                 "distinguishing stations" (exclusive stations + those of its trunk_for lines). Applies only to
                 catalogue lines with a filter, not category=operator, and >= 1 distinguishing station.
                 (166 of 258 files set destination_crs_filter; 6 filtered lines have no distinguishing station.)
  compute_sample_availability:
     NoCoverage      = no sample_stations entry has a row in the (post-stale-gate) map
     BelowThreshold  = relevant.len() < min_sample_size (default 3)
     Available(stats)= common::compute_sample_stats(relevant, delay_threshold_minutes, skips-on-line)
  stats: total, cancelled (dep.is_cancelled), delayed (!cancelled && delay_minutes >= delay_threshold_minutes),
         skipped (!cancelled && any dep.skipped_stations CRS in line.stations), avg_delay_minutes over non-cancelled
  classify (rates, in this order):
     cancel_rate >= part_suspended_pct (0.60)  -> PartSuspended   (rank 4)
     cancel_rate >= reduced_service_pct (0.25) -> ReducedService  (rank 3)
     delay_rate  >= severe_delays_pct (0.50)   -> SevereDelays    (rank 4);  >= minor_delays_pct (0.25) -> MinorDelays (rank 3)
     skip_rate   >= severe_delays_skip_pct (0.50) / minor_delays_skip_pct (0.25) -> SevereDelays / MinorDelays
     (delay vs skip: the higher severity_rank wins; ties give a combined reason)
     defaults: delay_threshold_minutes = 5 (code uses >=, docs say "exceeds"; rates also use >=); per-line
     severity_overrides (e.g. gwr-atlantic-coast: minor 0.30, reduced 0.35, delay threshold 10 min)
  classify_gated (MIN_AFFECTED_TRAINS, default 2): affected = cancelled + max(delayed, skipped);
     a non-Good result with affected < 2 is held back to GoodService and counted in
     distant_signal_aggregator_single_train_reports_suppressed_total{severity}
  status assembly:
     no incident status          -> infer_from_samples_gated: if non-Good, push a LdbwsInferred status
                                    (disruption.source = "ldbws-sampling", affected_stops = the line's sample stations
                                    that have a row, "Main cause" from delay_reason/cancel_reason text)
     incident status in effect   -> escalate_from_sample_stats: ESCALATE-ONLY (strictly higher severity_rank), same gate
     every status                -> sample_stats + sample_availability attached
Layer 3 (post pass, merge_full_coverage, lines with full_coverage_enabled; today only tfw-conwy-valley)
     TRUST stats classified with the same thresholds; if the status is LdbwsInferred (no incident) and the TRUST
     severity has higher rank it REPLACES severity and flips data_quality to TrustInferred; otherwise escalate-only.
     Never demotes. Windowed full coverage (FULL_COVERAGE_WINDOW mode off/shadow/enforce) is a further layer.
     Third input, not a replacement (2026-08-29 and 2026-09-03 specs): sample data "keeps running forever as a cross-check".

Outputs
  line_status (UPSERT per line; chunked transactions), line_status_history (a row only when the normalised status
     changed: normalize_for_diff strips from_date, sample_stats, sample_availability and masks counts in reasons)
  stats rollups, fed by dedup::dedup_new_sample_stats (in-memory SeenServiceLedger keyed by (line, London day),
     service_id; a service counts once per day), shared by record_daily_stats and record_half_hourly_stats:
     line_status_daily_stats (retention 300 days), line_status_half_hourly_stats (840 hours)
     => the stats are accumulated per cycle; NO board history is retained anywhere for them.
  coverage rollups for full-coverage lines
```

Notifier (ds-workers `crates/notifier/src/decision.rs`): reads `line_status_history` rows by watermark; ranks via `common::severity_rank` only. `is_severity_transition` ignores the first row for a line (cold start). Per user: same rank as last notified is skipped; escalation (new rank > last notified rank, else > previous rank) notifies at once even inside the cooldown; de-escalation waits for the cooldown (`cooldown_minutes` default 20) and is re-checked later (`line_recheck`). Trains and skipped stops are escalation-only. There is no debounce on the line status itself and no handling of "the source of the signal changed".

Other consumers of `station_samples` (relevant to retirement, phase 5 in section 4.2): api departures route and board overlay (`data/queries.rs` latest_station_sample, tiplocs lookup), api `GET /public/stations/{crs}/sample-stats` (per-station per-operator stats computed on demand from the latest board), api station board's LDBWS platform fallback, ds-store `samples.rs` (board gaps, freshness `MAX(polled_at)`), notifier `skip_check`/queries (`SELECT ... FROM station_samples WHERE crs = $1`).

## 2. Semantic mapping: LDBWS board row to aggregator signals, and the Darwin equivalent

### 2.1 What poller-ldbws puts in a `StationDeparture` (ds-pollers `schema.rs`)

| Field | LDBWS source | Used by the aggregator? |
|---|---|---|
| `service_id` | LDBWS `serviceID`, a board-relative opaque token | yes: dedup ledger key; also `service_id_tiploc` hint elsewhere |
| `operator` | `operatorCode` (ATOC), empty string if absent | yes: `line.operators.contains` |
| `destination_crs` | `destination[0].crs`; a service with no destination is dropped | yes: `destination_crs_filter`, `touches` |
| `scheduled` | `std` (public departure, "HH:MM") | no (display) |
| `estimated` | `etd`: "On time", "Cancelled", "Delayed" or "HH:MM" | no (display) |
| `is_cancelled` | `isCancelled` | yes: `cancelled` |
| `delay_minutes` | `compute_delay_minutes(std, etd)`: 0 unless etd parses as HH:MM; diff < -720 min is treated as midnight wrap (+1440); any other negative diff clamps to 0; whole minutes | yes: `delayed` (>= threshold) and `avg_delay_minutes` |
| `skipped_stations` | CRS of subsequent calling points with `isCancelled` | yes: `skipped` |
| `calling_points` | flattened subsequent calling points (crs, st, et, at, x) | yes: `touches` (later calls) |
| `delay_reason`, `cancel_reason` | free text from Darwin via LDBWS | yes: only the "Main cause: ..." sentence |
| `platform`, `planned_platform` (poller reconstructs the earliest platform seen), `rsid`, `headcode` (always None), `mode` | | platform/rsid no; `mode` yes (bus/ferry dropped) |
| board `polled_at` | poll time | yes: 15-minute stale gate, and `NoCoverage` when the row is missing |
| board `truncated_to`, `station_sample_failures` | DS-638 labelling | not read by the aggregator today |

Board semantics baked into the thresholds: the board is the next 10 services (`numRows` 10, stepped down to 5/2/1 on a 500), departures only, trains plus bus/ferry rows, "On time" when Darwin has no delay (so unforecast far-future rows count as on time and dilute rates). The calibration of `min_sample_size` 3, 25%/50% rates and `MIN_AFFECTED_TRAINS` 2 was done against 10-row boards.

### 2.2 Darwin equivalents (`darwin_calls` joined to `darwin_services`)

All times are "HH:MM" (Europe/London) text; `darwin_minute` also accepts "HH:MM:SS" and truncates to the minute, matching LDBWS's minute resolution.

| Signal | Proposed Darwin derivation | Parity notes |
|---|---|---|
| Is this a board row | a `darwin_calls` row with `ptd IS NOT NULL` (a public departure call; pass-only and operational calls have no `ptd`), `departure_at IS NULL` (has not left), service not `is_deleted`, call row belongs to the newest schedule (see 3.2) | pass-only calls (`wtp` only) are not rows, as on a board. A call with only `pta` (terminating) is not a departure row, as on a departure board. |
| `service_id` | `rid` | durable and unique, better than LDBWS's board-relative token |
| `operator` | `darwin_services.toc` (ATOC code) | LDBWS `operatorCode` is also ATOC; agreement rate must be measured (DS-898 matched on toc, so the smoke run already implies it) |
| `destination_crs` | last public-arrival call of the RID (calls with `pta IS NOT NULL`, ordered by working time from the origin), `tiploc` mapped to CRS via `tiploc_crs` (+ Darwin aliases) | gap: DS-898 does not report destination agreement; sub-CRS (RDZ vs RDG, PDX vs PAD, SPL/SPX) can differ from what LDBWS prints; lines use `crs_aliases` for this |
| `scheduled` | `ptd` | identical baseline (public time) |
| `estimated` and `delay_minutes` | forecast = `departure_et`, else (no forecast) `departure_at` is excluded because the train has left; `delay = departure_et - ptd` in minutes, the same clamp as LDBWS (diff < -720 wraps, other negatives = 0) | see gaps G1 to G3 |
| `is_cancelled` | `darwin_calls.is_cancelled` at this call | set only from schedule messages (a Darwin cancellation arrives as a schedule update with `can`), so latency is the schedule message's; `darwin_services.cancel_reason` is a reason code, not text |
| "Delayed", no time | `departure_delayed = TRUE` with `departure_et IS NULL` | LDBWS maps this to delay_minutes 0, not cancelled, not delayed. Parity: do the same (count it in a metric). The api board treats it as Delayed; adopting that is a later, separately gated change because it moves rates |
| `skipped_stations` | CRS of later public calls of the same RID with `is_cancelled` | Darwin sees every later call, LDBWS only the board's subsequent points; equivalent or better |
| `calling_points` | later public calls of the RID, CRS via `tiploc_crs` | a full pattern; origin is also available (the current `touches` rule has no origin) |
| `headcode` | `darwin_services.train_id` | LDBWS rows have None, so headcode narrowing never bites today. No catalogue line sets prefixes (0 of 258), but to keep parity set `headcode = None` in the adapter until a line needs it |
| `delay_reason` | not stored (DS-512 is sampling whether the topic carries `LateReason`) | gap, cosmetic |
| `cancel_reason` | `darwin_services.cancel_reason` code mapped to text by the api's `train_reasons` map | the map lives in ds-api (`data/train_reasons.rs`); the aggregator needs a shared copy (ds-store) |
| platform | `platform` unless `platform_suppressed` or `platform_cis_suppressed` or `is_suppressed`; `planned_platform` is always NULL (feed carries no schedule platforms, measured 2026-11-28) | not used by any aggregator signal; matters only for api consumers of `station_samples` |
| bus/ferry | none in Darwin calls | no rows to drop; `mode` stays None |
| board `polled_at` | the `darwin-pushport` freshness marker (`ingest_freshness.fetched_at`, the newest Darwin ts clamped to the writer clock + 2 min) | lets the existing stale gate drop every Darwin station at once when the feed stalls (see 3.4) |
| truncated board | not applicable | |
| failed board | not applicable; the analogue is feed staleness (`DistantSignalDarwinPushPortStale` alert, freshness marker) | |
| `ssd`, `ts_ts`, `schedule_ts`, `updated_at` | `ssd` partitions by service date and drives pruning; `ts_ts` / `schedule_ts` are the guards for the newest-schedule filter | |

### 2.3 Gaps (rows where Darwin and the board disagree by construction)

- G1 Unforecast rows (about 46% of Darwin departure rows carry neither forecast nor actual per the DS-898 smoke numbers; far-future services). Parity rule: no forecast and no actual and not cancelled gives delay 0 ("On time"), exactly what LDBWS shows. This dilutes the delay rate the same way, so parity holds. Later option (not phase 1): exclude unforecast rows beyond a horizon from the denominator, which is more honest but changes rates and needs a threshold retune.
- G2 Departure forecast absent but an arrival forecast or actual exists (train late into the station). LDBWS would show Darwin's derived departure estimate. Darwin normally sends both; measure how many LDBWS-delayed rows have no `departure_et`. Optional fallback behind a flag: use arrival delay as a lower bound. Off in phase 1.
- G3 Departure actual present: the train has left; excluded from the board. Edge: LDBWS drops a departed train within about a minute; Darwin's `departure_at` arrives with TS latency under a minute. Differences here show up as row-presence disagreement of a row or so per station; not a classification issue.
- G4 33.8% of Darwin departures never appear on a 10-row board. With Darwin we can choose the window. Keep N = 10 for parity (calibration). A wider window is a different statistical regime and a later tuning, not a cutover side-effect.
- G5 Pass-only calls and non-public calls: not rows (same as boards). Operational-only calls (`OPIP`, `OPOR`, `OPDT`) have no `ptd`.
- G6 Late cancellations: Darwin's cancel flag comes via schedule messages and is guarded by `schedule_ts`; LDBWS reads Darwin's own state, so the two should move together. DS-898 smoke: 114 both, 11 LDBWS-only, 11 Darwin-only. Cancellation lag must be measured with Darwin's `schedule_ts` of the cancelling message against LDBWS first-seen-cancelled.
- G7 Delay reason text: absent (cosmetic). Cancel reason: code only; needs the text map.
- G8 Coverage: Darwin covers about 2,900 stations; 579 sampled CRS (576 from the catalogue today, the rest custom lines) must each resolve to at least one TIPLOC with Darwin public calls. Risks: platform-level CRS and TIPLOC mismatches (ds-api's `station_tiploc_aliases`: STP to STPANCI/SPX, SFA, EBD), `station_crs_groups` (PAD/PDX, RDG/RDZ, STP/SPL), TIPLOCs with no `tiploc_crs` row, non-passenger TIPLOCs (`darwin_services.is_passenger`). The unmapped list must be a shadow-phase output.
- G9 A `RID` may have several `darwin_services` rows for one `(uid, ssd)` and stale call rows from older schedule versions; both must be filtered (3.2).
- G10 No day offset: Darwin times are time-of-day; a call after midnight on a service that started the previous evening carries the previous `ssd`. Needs the midnight rule (3.2).
- G11 Retained state: latest state only, 2-day retention (aggregator prunes 2 days after `ssd`). Fine for live signals; see 5.1 item 5 for the stats.

## 3. The Darwin-derived sample source

### 3.1 Shape: a `StationSample` builder, not a new classifier

New module (shared, in ds-store so the api board can reuse `live_status`/`DarwinTimes` instead of the aggregator growing a third copy of the mapping):

```rust
// ds-store (or common): pub async fn darwin_station_samples(pool, stations: &[SampleStation], now: DateTime<Utc>,
//                                                          opts: &DarwinSampleOpts) -> Result<HashMap<String, StationSample>>
// SampleStation { crs, tiploc_set }   // from tiploc_crs + station_tiploc_aliases + station_crs_groups, cached 5 min
// DarwinSampleOpts { rows: 10, window_min: 120, lookback_min: 60, headcode: false, arrival_fallback: false }
```

Per station it returns `StationSample { crs, polled_at: darwin_freshness, departures: Vec<StationDeparture>, truncated_to: None }`, with the departures filled as in 2.2. Every sample station whose TIPLOCs resolved gets an entry even when it has no rows (an empty board), the analogue of an LDBWS empty board. That keeps `NoCoverage` meaning "no feed or unmapped", and `BelowThreshold` meaning "too few trains", as today.

Operator and line membership do not need a schedule join: operator is `darwin_services.toc`, and `touches` needs only the RID's own call pattern (destination, later calls, optionally origin). "Attach line membership via the existing `touches` logic" therefore means: the existing `belongs_under` runs unchanged on the adapter's `StationDeparture`s. A schedule join (`schedule_destination_departures`, which the aggregator may read) is not needed in the live path. It is useful in the shadow phase only as a diagnostic for "Darwin lacks a service the timetable has" (G9 and missing schedule messages).

### 3.2 The queries

Query A, the board (one round trip for all stations, set-based, a LATERAL per station):

```sql
-- $1 crs[]  $2 tiploc[]  (parallel arrays: every sample station's TIPLOCs incl. Darwin aliases/group members)
-- $3 date = London today   $4 text = 'HH:MM' of now - lookback   $5 text = 'HH:MM' of now + window
-- $6 int  = per-station fetch cap (40; the adapter trims to `rows` after the live filters)
SELECT m.crs, c.rid, c.tiploc, c.ssd, c.ptd, c.wtd,
       c.departure_et, c.departure_at, c.departure_delayed,
       c.arrival_et, c.arrival_at, c.is_cancelled, c.is_suppressed,
       c.platform, c.platform_suppressed, c.platform_cis_suppressed,
       s.uid, s.toc, s.train_id, s.rsid, s.cancel_reason, s.message_ts
FROM unnest($1::text[], $2::text[]) AS m(crs, tiploc)
CROSS JOIN LATERAL (
    SELECT * FROM darwin_calls c
    WHERE c.tiploc = m.tiploc AND c.ssd = $3
      AND c.ptd IS NOT NULL AND c.ptd >= $4 AND c.ptd <= $5
      AND c.departure_at IS NULL                      -- has not left
    ORDER BY c.ptd, c.rid
    LIMIT $6
) c
JOIN darwin_services s ON s.rid = c.rid AND NOT s.is_deleted           -- PK probe
WHERE s.schedule_ts IS NULL OR GREATEST(c.schedule_ts, c.ts_ts) >= s.schedule_ts;   -- newest-schedule locations only
```

Details that matter:
- Selection by `ptd` window is a superset; the adapter then keeps rows whose `expected = coalesce(departure_et, ptd)` is not older than about 1 minute, sorts by (`ptd`, rid), trims to `rows` (10). The lookback (60 min) is what lets a late train with a past `ptd` stay on the board, as it does on LDBWS.
- Newest-schedule filter: ds-store's `calls_for_trains` and the api's `DARWIN_SQL` compute `max(schedule_ts) OVER (PARTITION BY rid)` to drop stale call rows of re-timed schedules. `darwin_services.schedule_ts` is documented as "the newest schedule message applied", so comparing against it avoids a per-row probe. This equivalence is an assumption to be proven in a DB test against the max-over-calls formulation.
- Duplicates: several `darwin_services` rows can exist for one `(uid, ssd)`; the api picks `DISTINCT ON (uid, ssd) ORDER BY message_ts DESC`. In the adapter, dedup by `(uid, ssd)` keeping the newest `message_ts` (hence the over-fetch cap of 40).
- Midnight rule (no day offset in Darwin): run Query A a second time for `ssd = yesterday` when London time is before about 06:00 (or a late-running train could cross midnight), using the same time-of-day window, and treat a call as belonging to today's clock only when its time-of-day is earlier than the RID's origin `wtd` time-of-day (`origin = the call with wta = ''`, a PK-prefix probe). Heuristic fallback if that is skipped: for `ssd = yesterday` accept `ptd < '06:00'`. DS-898's compare script already tolerates the rollover; the exact rule must be validated against its output.

Query B, the pattern of each RID that is new in the window (needed for destination, later calls, skips; cached in memory by `(rid, schedule_ts)` so only newly seen RIDs are fetched, about 30k RIDs a day at most):

```sql
SELECT rid, tiploc, wta, wtd, wtp, pta, ptd, is_cancelled
FROM darwin_calls WHERE rid = ANY($1)          -- PK prefix on rid
```

Order calls by minutes since the origin's `wtd`, wrapped modulo 1440 (assumes a journey under 24 h and an origin with `wtd`). Destination = last public-arrival call; later calls = public calls after the board call; per refresh cycle only the cancelled flags of cached RIDs are re-read (`SELECT rid, tiploc, wta, wtd, wtp FROM darwin_calls WHERE rid = ANY($1) AND is_cancelled`, tiny).

Query C (once per 5 minutes, cached like the api's `crs_groups`): `tiploc_crs` (+ aliases + `station_crs_groups`) to build `SampleStation`s and the TIPLOC to CRS map; `ingest_freshness WHERE source = 'darwin-pushport'` each cycle for `polled_at`.

An alternative shape was considered: timetable-driven like the api board (`schedule_destination_departures` for the station, then `darwin_calls_at` by `(uid, ssd)`). It needs no new index, gives day offsets and `booked` (no-live-data) rows for free, and degrades to "booked" rather than "missing" when Darwin is silent. It is the fallback design if the index is unacceptable, but it needs timetable rows for services the CIF lacks (ad hoc, VSTP) and costs about three queries per station unless re-batched. Darwin-first with the index is preferred, with the timetable-driven view kept for diagnostics.

### 3.3 Index, materialised view, and read cost

Index (ds-core migration, expand-only, `-- no-transaction` first line, `CREATE INDEX CONCURRENTLY`, following the ds-core CLAUDE.md rules):

```sql
CREATE INDEX CONCURRENTLY darwin_calls_tiploc_ssd_ptd ON darwin_calls (tiploc, ssd, ptd) WHERE ptd IS NOT NULL;
```

- Keys are columns TS updates never change (`ptd` is `COALESCE`d to the same value, `ssd` re-set to the same value), so the index should not defeat HOT updates for the forecast churn. Adding any mutable column (`departure_et` and the like) would, so none are included, at the price of a heap fetch for the candidates.
- Size estimate: about 1.2 M calls retained (about 590k a day, 2 days) of which roughly half are public departures; tens of MB. Insert cost: one extra index entry per new call (about 590k a day). All estimates; confirm with `pg_stat_user_tables` (HOT ratio, fillfactor, table size) read-only on prod before the migration.
- Not recommended now: a materialised view (a refresh every cycle over the whole table costs more than the indexed read) or an ingest-maintained `darwin_station_departures` table (write amplification and writer complexity in ds-ingest). Reconsider only if EXPLAIN on a prod-sized copy shows the indexed read is too slow.
- Read cost per cycle (estimate, not measured): 579 stations with about 1 to 3 TIPLOCs; the window is about 3 hours of public departures per TIPLOC, say 15 to 150 index entries and heap rows each (average about 200 calls per station per day, about half public departures), so roughly 20k to 80k index entries and heap fetches, plus about as many PK probes into `darwin_services`, plus Query B for newly seen RIDs (a few hundred RIDs a cycle, 20 to 30 calls each). Expected tens to low hundreds of milliseconds, against the aggregator cycle's 60 s budget. Without the index each pass is a scan of all of `darwin_calls` (the DS-898 compare script needs "a few seconds each" per 40-TIPLOC batch for this reason), so the index is a prerequisite for running it every minute.
- The aggregator already holds the grants (section 4.1): `darwin_calls` and `darwin_services` are `class: ingest` with an explicit `aggregator: SD`, and the aggregator role is in the `read_shared` group (SELECT on every ingest, derived, reference and shared-train table), which also covers `tiploc_crs`, `station_crs_groups` and `ingest_freshness`.

### 3.4 Freshness and ordering semantics

- Freshness: Darwin rows update with TS latency under a minute. `polled_at` of every Darwin `StationSample` is the Darwin feed marker, so the 15-minute stale gate is unchanged and a feed stall drops all Darwin stations at once. A station-level staleness analogue (a station that has not heard a TS for hours) cannot be distinguished from a quiet station; this is accepted because only feed-level staleness is meaningful.
- Row order and window: ascending (`ptd`, rid) after the live filter, 10 rows (`DARWIN_SAMPLE_ROWS`), window 120 minutes ahead (a LDBWS default that is itself unverified for these requests). Row order only affects which 10 rows are cut, never a rate once the 10 are chosen.
- Rows are a snapshot per cycle (latest state), like a board. The dedup ledger, daily and half-hourly stats work unchanged on `service_id = rid`.
- A stale row guard: rows whose `updated_at` is older than a few hours and still have no live data are plain booked rows. Not filtered in phase 1 (parity with LDBWS, which also shows unforecast services).

### 3.5 Switching per station and per line, and shadow mode

Configuration (aggregator env, rendered by ds-deploy values; each step is a config change, reverted without a release, like `SAMPLE_FILTER_MODE`):

| Env | Values | Meaning |
|---|---|---|
| `SAMPLE_SOURCE` | `ldbws` (default), `shadow`, `darwin`, `both` | `ldbws`: today. `shadow`: LDBWS decides; the Darwin map is built, `rule_outcome` is computed on both for every line, disagreement metrics and logs are recorded, `line_status` is unaffected. `darwin`: Darwin decides for the lines in scope (no fallback). `both`: Darwin decides for the lines in scope when it has coverage this cycle, else LDBWS (precedence: Darwin, then LDBWS) |
| `SAMPLE_SOURCE_DARWIN_LINES` | comma list of line ids, or `*` | the lines that use Darwin in `darwin`/`both`. All other lines stay on LDBWS regardless |
| `SAMPLE_SOURCE_LDBWS_STATIONS` | comma list of CRS | stations pinned to LDBWS even on a Darwin line (the exclusion list found by the comparison: unmapped TIPLOC, group mismatches) |
| `DARWIN_SAMPLE_ROWS`, `DARWIN_SAMPLE_WINDOW_MIN`, `DARWIN_SAMPLE_LOOKBACK_MIN` | 10 / 120 / 60 | board shape; keep at parity until separately tuned |
| `DARWIN_SAMPLE_DELAYED_UNKNOWN_COUNTS`, `DARWIN_SAMPLE_ARRIVAL_FALLBACK` | false | the two non-parity options, off |

Implementation seam: replace the single `samples: &HashMap<String, StationSample>` argument of `aggregate()` and `dedup` with a per-line view: `samples_for(line)` returns, for each `crs` in `line.sample_stations`, the entry chosen by (line in scope? station pinned? Darwin has coverage?). Because `relevant_departures` already iterates `line.sample_stations` and looks each CRS up, a merged per-line map gives station-level switching for free; line-level scope is the unit of rollout because a station shared by two lines (shared trunk) must be able to serve one line from Darwin and the other from LDBWS. Fallback rule for `both`: a line uses Darwin when the Darwin map is fresh and at least one of the line's sample stations resolved (`has_any_row` analogue); otherwise it uses the LDBWS map and increments `source_fallback_total`.

Shadow metrics (same conventions as `sample_filter`: `distant_signal_` prefix, registered at 0, no line label; per-line detail goes to logs on start and end of a disagreement, as `sample filter:` does today):

- `aggregator_sample_source{mode}` gauge, `aggregator_darwin_sample_lines` gauge (lines in scope)
- `aggregator_darwin_shadow_line_cycles_total`
- `aggregator_darwin_shadow_relevant_departures_total{source=ldbws|darwin}`
- `aggregator_darwin_shadow_usable_cycles_total{source}`
- `aggregator_darwin_shadow_severity_disagreements_total{direction=darwin_worse|darwin_better}` by `severity_rank`, plus `aggregator_darwin_shadow_lines_disagreeing{direction}` gauge for the last cycle
- `aggregator_darwin_shadow_suppressed_total{source,severity}` (what `MIN_AFFECTED_TRAINS` holds back under each source; the existing `single_train_reports_suppressed_total` keeps its labels and stays on the live source)
- `aggregator_darwin_shadow_affected_trains_delta` histogram (|affected(darwin) - affected(ldbws)| per line)
- `aggregator_darwin_station_rows{result=matched|ldbws_only|darwin_only}` per cycle, from a cheap key match `(ptd == scheduled, destination_crs)` per station (the DS-898 key, minus operator), and `aggregator_darwin_unmapped_sample_stations` gauge
- `aggregator_darwin_sample_query_seconds` histogram, `aggregator_darwin_sample_fallback_total`
- Optional table `line_sample_shadow(line_id, observed_at, ldbws_severity, darwin_severity, ldbws_relevant, darwin_relevant, ldbws_affected, darwin_affected)` (class derived, aggregator SIUD, api S, 7-day retention) if logs prove too thin for a comparison dashboard; it is a ds-core release, so decide after the first week of logs and metrics.

## 4. Rollout plan

### 4.1 Grants, migrations, roles

- Reading Darwin needs no grant change: `darwin_services`, `darwin_calls`, `darwin_associations` are `class: ingest` with `aggregator: SD`; the aggregator role is `status: narrow` and a member of `read_shared`, giving SELECT on `tiploc_crs`/`station_crs_groups` (reference), `ingest_freshness` (ingest) and `schedule_*` (reference). This was read from `db-grants.yaml`, not tested against a database; the phase-1 PR's DB test should run as the narrowed role (`scripts/test-postgres-roles.py --narrow`).
- The index migration is expand-only (a concurrent build). A new table (the optional shadow table, a later `darwin_sample_history`) must be classified in `db-grants.yaml` in the same release and rendered into `postgres-grants.sql`. No contract migrations until phase 5.
- Every migration, grant or ACL change ships in a ds-core release; consumers bump their tag; ds-deploy bumps the chart's `migrate.image`.

### 4.2 Phases

| Phase | Repos and PRs | Config | Exit criteria | Rollback |
|---|---|---|---|---|
| 0. Decide (now to 2026-12-05) | none; DS-898 final comparison. Add three measurements it lacks: destination-CRS agreement, delayed-class (`>= 5` min) agreement and its error symmetry, cancellation lag from `schedule_ts`. Offline replay of the capture through `classify` per line to estimate disagreement (approximate: the Darwin side is final state, not concurrent) | none | section 5.3 criteria met, or a written list of stations/lines excluded | none |
| 1. Shadow, no behaviour change | ds-core: index migration + release. ds-core/ds-store: shared `darwin_station_samples`, `live_status`, reason-text map moved out of ds-api (api keeps working through the shared copy). ds-workers: adapter, `SAMPLE_SOURCE` handling (`ldbws`/`shadow`), metrics, logs. ds-deploy: values `aggregator.sampleSource`, `aggregator.darwinSampleLines`, `aggregator.ldbwsStations`, README rows, alert rules for the new counters, runbook note. Pin the new ds-core in ds-workers (`core-version`) | `sampleSource: shadow` | 7 days of shadow including a weekend and at least one disruption day; query p95 under 500 ms and cycle time unchanged (the 60 s cycle has not been missed more than today); unmapped sample stations at or below the agreed exclusion list; line-cycle rank disagreement within the criteria in 5.3; log review of every top disagreeing line (spot-check against incidents and TRUST status) | `sampleSource: ldbws`; the index can stay |
| 2. Per-line cutover | ds-deploy values only (chart already templated in phase 1); ds-workers: debounce counter if used (below) | `sampleSource: both`, `darwinSampleLines: <3 to 5 lines>`; choose by type: a dense unfiltered line, a sparse filtered line, a `touches` line, one with a TRUST full-coverage cross-check (tfw-conwy-valley is the only `full_coverage_enabled` line today, which gives an independent reference) | 14 days; no unexplained rank change on pinned lines; notifier pushes for those lines not above baseline; `fallback_total` near 0; stats volumes (daily `total`) within the shadow range | remove the line from the list (a config rollout; the in-memory dedup ledger resets: one bounded overcount, as with any deploy) |
| 3. Default flip | ds-deploy: default `darwinSampleLines: "*"`; custom lines last (they depend on the dynamic station list, which Darwin covers without polling but which the comparison has not sampled) | `sampleSource: both`, `*` | 14 days clean; custom-line spot check; flip at a quiet hour (about 04:00 London) so the dedup ledger switch overcounts little: the ledger is keyed by `service_id`, which changes from LDBWS tokens to RIDs, so trains in the window at the flip count once more (bounded, same shape as a restart) | back to `ldbws` or a shorter list |
| 4. Reduce poller-ldbws | ds-pollers: a sample-lane switch (today the lever is `SAMPLE_PINNED_LINES_ONLY`/`SAMPLE_MAX_STATIONS`/`HOURLY_REQUEST_BUDGET`; a dedicated off switch is cleaner than abusing "nothing pinned"); ds-deploy: `pollers.ldbws` values. Keep the tracked-stop departure and arrival lanes and the platform history | sample lane on only for the `ldbwsStations` exclusion list and, during a standby period, at full cadence (a reduced-cadence fallback cannot meet the 15-minute stale gate, so it is not a live fallback; fallback = flip `sampleSource: ldbws` and re-enable the lane) | standby period (suggest 4 weeks) with no Darwin outage that required fallback, or one outage rehearsed deliberately; RDM request volume down as intended (about 560 requests a minute removed) | re-enable the lane and flip `sampleSource` |
| 5. Retire `station_samples` | inventory and migrate each consumer first: api departures route and board overlay, station sample-stats (rewrite onto the Darwin board shape), station board LDBWS platform fallback, ds-store gaps/freshness, notifier skip check. ds-ingest: stop the `station-samples` stream handlers for the sample lane (`tracked-stop-boards` is separate). ds-core: contract migration with a `-- contract:` header after the consumers stopped using it; remove `STATION_SAMPLE_MAX_AGE_MINUTES` use; aggregator drops `prune_orphaned_station_samples` | n/a | nothing reads or writes `station_samples` for 2 releases | forward-fix only (contract migrations are not reversible), so the table drop is last and deliberately late; before it, a rollback is re-enabling the lane |

### 4.3 Notifier impact and flap damping

What exists: no hysteresis in the aggregator (every cycle reclassifies from scratch; a line oscillating around a threshold writes a history row on every flip); notifier de-escalation cooldown 20 minutes; escalation immediate; same rank never twice per user; first row per line never notifies. `severity_rank` groups: Good 0, Minor Delays and Reduced Service 3, Severe Delays and Part Suspended 4, so Minor to Reduced does not push.

What a source switch can do: (a) a rank-changing disagreement at the moment of cutover (Good to Minor pushes at once to every user pinning the line); (b) Darwin forecasts revise more continuously than a 120 s board, which may flap a line around the 25% line (the pre-existing exposure, possibly larger); (c) `both` precedence flapping between sources when Darwin coverage appears and disappears cycle to cycle.

Mitigations, in order of preference:
1. Gate cutover on shadow data: only lines whose rank disagreement rate is within criteria and whose Darwin-worse episodes were checked against incidents/TRUST; cut over a few lines at a time, off-peak, watching `line_status_history` and the notifier send counters.
2. In `both`, apply source precedence with a dwell: switch a line from Darwin to LDBWS only after N consecutive uncovered cycles (default 3) and back only after N covered ones, so a coverage flicker does not alternate sources.
3. Optional escalation confirm for the Darwin source (`SAMPLE_ESCALATE_CONFIRM_CYCLES`, default 1 = today): the aggregator keeps a per-line in-memory counter and only lets a sample-inferred severity with higher rank than the previously written one take effect after it has held for N cycles; de-escalation stays immediate in the aggregator (the notifier cooldown already damps it). This is new stateful behaviour; ship it as a flag and only turn it on if shadow shows flapping.
4. Optional notifier hold list for a line during its cutover hour: not implemented anywhere today; listed as an open item rather than a recommendation.

No change to `DataQuality::LdbwsInferred` or `disruption.source = "ldbws-sampling"` during the rollout: the api filters on that literal (`lines_currently_reporting_incident`), the frontend maps it to "Live departure boards" and the data-quality label "National Rail live board", and `merge_full_coverage_stats` uses `LdbwsInferred` to mean "no incident present". A rename is a separate contract change across ds-core, ds-api, ds-workers and the frontend (generated api types), after phase 3.

### 4.4 Which repository gets what

- ds-core: index migration, shared ds-store module (adapter, `live_status`), optional shadow table and grant classification, reason-code text map (moved from ds-api), later the contract migration.
- ds-workers: aggregator adapter integration, `SAMPLE_SOURCE` and friends, metrics, tests; docs/sample-filter.md successor doc.
- ds-deploy: chart values, templates (`aggregator-deployment.yaml` env), README, alerts, runbook; later poller-ldbws values.
- ds-ingest: nothing in phases 1 to 4 (Darwin ingest exists); possibly `LateReason` ingestion (DS-512) later; phase 5 stream handling.
- ds-pollers: phase 4 sample-lane switch.
- ds-api: moves `train_reasons` and `station_tiploc_aliases` to the shared module (or the aggregator copies them for now); phase 5 consumer migration. Landing repo: frontend copy only if the label is renamed.

## 5. Risks, open questions, and decision criteria

### 5.1 Risks and open questions

1. Licence. Darwin use is taken as permitted. Open: whether data derived from Darwin has its own retention ceiling. The daily and half-hourly stats retentions (300 days, 840 hours) were set from the LDBWS licence (Schedule 1 section 9); the rule for Darwin-derived rollups should be stated before phase 3, and the Darwin tables keep only 2 days.
2. Darwin outage. Handled by `both` precedence and the freshness-marker stale gate (all Darwin stations drop together, lines fall back to LDBWS or to NoCoverage). Fallback needs the LDBWS lane running, which is why phase 4 keeps it for a standby period.
3. London termini platform hiding is irrelevant to delay signals; it only matters to the api's board and platform consumers.
4. Unmapped or mismatched TIPLOCs and CRS groups (G8, G9): the shadow phase must publish the list; `SAMPLE_SOURCE_LDBWS_STATIONS` is the escape hatch.
5. Stats history: no board history is retained for the daily and half-hourly stats today; they are accumulated per cycle from the in-memory ledger. So Darwin-derived stats need no new history table to match today's behaviour: the same dedup by `rid` per London day works, and a RID is a more durable key than an LDBWS token (restarts still reset the in-memory ledger; the ledger could be rebuilt from `darwin_calls`' 2-day retention, a possible improvement, not a requirement). A history table is needed only if we want to recompute stats retrospectively or compare sources after the fact; for the comparison, the optional `line_sample_shadow` table or the DS-898 style offline capture is enough. Extending Darwin retention is not needed for this signal.
6. Behaviour change hidden in parity: rows with `departure_delayed` and no time, unforecast rows, wider windows, headcode narrowing, and arrival fallback are all deliberately left at LDBWS parity. Each is a separate decision with its own shadow comparison.
7. The signal changes character slightly: Darwin delay at a station is Darwin's own forecast, the same system LDBWS reads, so agreement is expected, not independent confirmation. The TRUST design docs make the same point (Darwin already fuses train describer and TRUST data) and kept TRUST as a third input rather than a replacement. This design keeps that: layer 3 and incidents are unchanged; only layer 2's source changes. A Darwin full-population delay stat (all calls, not 10-row windows) would blur layer 2 and layer 3; out of scope.
8. Custom lines: they can name any station; Darwin makes them coverable without polling, but only after the catalogue lines are proven.
9. Index build and write amplification on a hot table: use `CONCURRENTLY`, verify HOT ratio first; the aggregator prune of old service dates also touches the index.
10. In-memory pattern cache: bounded by about 30k RIDs a day, pruned with the service-date prune; restart cost is a re-read of the window's RIDs.
11. Aggregator restarts reset the dedup ledger and the debounce counters; config changes are rollouts. A hot-reloaded config (ConfigMap) would make per-line rollback instant; optional.

### 5.2 What could not be verified (honest list)

- No production database access was used; every performance figure (index size, per-cycle cost, HOT behaviour) is an estimate. EXPLAIN on a prod-sized copy is a phase 1 exit item.
- Whether `darwin_services.schedule_ts` always equals the newest `darwin_calls.schedule_ts` for the RID.
- LDBWS's own selection and ordering rules for the 10 rows (by scheduled or estimated time, window, treatment of departed and cancelled rows and how long a cancelled row stays). Inferred from code comments only.
- That `toc` equals LDBWS `operatorCode` for all rows, that destination CRS from `tiploc_crs` equals LDBWS's `destination[0].crs`, and the platform-group behaviour of main-CRS boards (PAD/PDX and similar). DS-898 matched on toc at the same minute but reports no destination agreement.
- Whether the midnight rule (origin-relative day offset) matches the compare script's tolerant handling.
- The actual rotation time (about 120 s as briefed; code comments say a 45 s per-cycle budget); the real board window parameters for the sample lane.
- Live notifier behaviour beyond `decision.rs` (the send path, `line_recheck` scheduling and any other hold or throttle were not read).
- The final DS-898 numbers (only the smoke figures were available).

### 5.3 Decision criteria the DS-898 comparison must satisfy to proceed to phase 1

Proposed thresholds, to be confirmed before use (smoke values in brackets):

| Criterion | Pass |
|---|---|
| Row match: LDBWS rows with a Darwin departure call at the same station, minute and operator | at least 97% overall [95.7%]; every station below 90% goes on the exclusion list or is fixed (mapping) before it can switch |
| Forecast agreement: Darwin forecast/actual within 1 minute of the last LDBWS estimate | at least 97% [97.3%] |
| Delayed-class agreement: both sides agree on `delay >= 5` (and the line's own threshold where overridden) | at least 98% of matched rows, with LDBWS-only and Darwin-only delayed counts within 0.8 to 1.25 of each other (no systematic bias) |
| Cancellations | at least 90% of the union cancelled on both [114 both, 11 and 11 one-sided]; Darwin first-cancelled time (the cancelling schedule message's `ts`) no later than LDBWS first-seen-cancelled by more than 2 minutes at the median and 5 at the 95th percentile |
| Destination agreement | at least 99% of matched rows (not measured by the smoke run) |
| Coverage | at least 99% of the 579 sample stations have at least one Darwin public departure on the day wherever LDBWS had one; unmapped TIPLOC list published; Darwin never-seen-on-board share (33.8%) recorded only as context |
| Pattern/touches | later-call set agrees (CRS sets of the next calls) on at least 95% of matched rows |
| Per-line replay (offline, approximate) | rank disagreement on at most 2% of line-cycles, near-symmetric in direction |

Then the shadow phase adds its own, stricter, criteria (section 4.2, phase 1) using the live metrics.