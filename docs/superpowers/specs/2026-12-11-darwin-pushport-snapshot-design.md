# Darwin Push Port snapshot and resync

Design, 2026-12-11. Status: **decided: not built**. Watchdog (ds-ingest #55, off by default), alerts (ds-deploy #187) and the stale-feed note (ds-api #174) are the mitigation; revisit if RDM confirms a snapshot route.

Read-only research: no code, PRs or production writes. File references are approximate as of 2026-12.

## Outcome so far

Five Push Port stalls occurred in seven days from 2026-12-05, each starting at the nightly gap and failing to resume, and the feed then stayed silent from 2026-12-12 02:05Z (after the 56 hour stall that ended on 12-11). Both captures of the sample-layer comparison fell inside outage windows ([the sample-layer design](2026-12-04-darwin-sample-layer-design.md)).

Decision: the snapshot consumer (option A) is **not built**. The mitigation is the relay stall watchdog (ds-ingest #55, off by default), the stall alerts (ds-deploy #187) and the stale-feed note on boards (ds-api #174). Revisit option A if RDM confirms a snapshot or resync route; the RDM support ticket asks that, and asks for the cause of the stalls.

# Darwin Push Port stall: snapshot / resync design

Sources read:
- ds-ingest: `crates/darwin-relay`, `docs/darwin-pushport.md`.
- ds-core: `20261027130000_darwin_pushport.sql`, `ds-store/src/darwin.rs`, `db-grants.yaml`, the `ingest-stream` budget.
- ds-api: `station_board.rs`, `docs/station-board.md`.
- ds-deploy: the `values.yaml` darwinRelay block, `docs/alerts.md`.
- The Open Rail Data community forum and wiki, via web search.
- Prometheus, read-only, 30 days.

## 0. Headline findings

1. **The stalls are recurring and getting worse.** The query was `time() - max(distant_signal_darwin_relay_last_message_timestamp_seconds)` at 5 min steps from 2026-11-11 to 12-11, looking for age over 15 min.
   - The nightly 02:08-02:48 gap is ~25-36 min every night, and is excluded.
   - 11-25: 208 min (starts 23:31Z). 11-26: ~165 min.
   - **12-05: ~590 min. 12-06: ~600. 12-07: ~335, plus a 61 min blip at 19:16Z. 12-08: ~770. 12-09: from 02:11Z until 12-11 ~10:01Z (about 56 h).**
   - Cross-checked against `increase(records_total{outcome="document"})`. Documents and heartbeats are both zero for the same windows (12-05 02:11-11:56, 12-06 02:11-12:06, 12-07 02:11-07:16, 12-08 02:11-14:56, 12-09 02:11 to 12-11 10:01). So the whole feed goes silent, heartbeats included. Each stall starts at the nightly gap and fails to resume.
   - That is 5 stalls in the last 7 days, against 2 in the previous 23.
   - Today the feed is flowing: age 20-47 s, ~1,650 records/min, lag ~1,000-1,100 and steady.
2. **Upstream or our consumer?** Evidence for upstream:
   - The 12-05 pod did not restart and lag was 0.
   - The post-stall backlog covered only from 10:55Z. A wedged consumer resuming from its committed offset would have replayed from 02:08Z.
   - A March 2026 forum thread reports an RDM Push Port outage with "no heartbeat" and no data in the RDM portal preview.
   - **Open question:** the relay pod restarted at ~12-08 15:06Z, just as the 12-08 stall ended (zero documents until 14:56Z). It restarted again at 12-09 09:36Z with no resume. Metrics cannot show whether a restart ever un-wedges the consumer. Check the relay logs and librdkafka errors around 12-08 14:50-15:10Z and 12-09 09:30Z before calling it purely upstream.
3. **A snapshot would not replay lost messages either.** It is not verified that RDM offers one to us at all (section 1).
4. **CIF synthesis adds nothing the board does not already do** (section 2). What a stall loses is Darwin's own state:
   - TS forecasts, platforms and actuals;
   - schedule-borne cancellations and deletions;
   - VSTP and short-notice services.

   CIF cannot restore any of it.
5. **Recommendation: do not build the snapshot consumer yet. Do the cheap variant** (section 6). Make stalls loud and bounded now. Ask RDM about a snapshot or resync route. Let their answer decide whether to build A.

## 1. What the Push Port feed on RDM provides

Verified from our source:
- One RDM Kafka topic (the JSON rendering; its name is the `kafka-topic` key in Secret `distant-signal-darwin-pushport`). It has **one partition**, SASL_SSL and an RDM-issued consumer group.
- A record's value is a JSON envelope (`destination`, `messageID`, `properties`, `timestamp`, `bytes`). `bytes` holds the `Pport` document, possibly gzipped or base64.
- The document root has `ts` and `version`, plus `uR` (update), `sR` (snapshot response), or a heartbeat (`FailureResp`/`HBOK`).
- The relay keeps only `schedule`, `TS`, `association` and `deactivated`. It drops station messages, formations, loading, alarms and train orders.
- `parse_document` **already decodes `sR`** through the same path as `uR`. The 8 MiB gunzip cap is documented as sized for "a large snapshot fragment a few MB". What is missing is a way to get a snapshot, not the decoder.

Verified externally (web search; some wiki pages could not be fetched and forum threads were partly readable):
- The Open Rail Data wiki says Darwin "regularly creates Snapshot files containing the entire state of Darwin at a given point in time". They were historically fetched over FTP (`/pushport/pPortData.log.*.gz`) for cold starts. A 2019 post describes hourly push port logs from an experimental backup, "not guaranteed".
- Darwin XML timetable files (`*_v8.xml.gz`, `*_ref_v3.xml.gz`) cover at least 48 h of schedules and are generated roughly daily.
  - Announced by `TimeTableId` messages.
  - Downloadable from the RDM portal, or delivered to a bucket or SFTP.
  - This is Darwin's own timetable, not live state.
- A Nov 2025 forum thread asks whether snapshot archives will be on RDM and had no answer in the readable part. One participant says RDM has a "large functionality gap" against NRDP and "will need to handle snapshots somewhat better". The March 2026 outage thread (RDM tickets opened) is mentioned in finding 2.
- **Not verified:** whether our RDM subscription includes a snapshot product, and its route, frequency, retention and terms. Nothing in the repos or the searches confirms a delivery route. It needs an RDM support ticket, or the portal product page (no account access was available).

Option C, Kafka replay:
- The relay commits offsets only after Redis accepts the entry, so a lag or restart replays from the committed offset. That already works and DS relies on it.
- When the broker had no records, there is nothing to replay. Lag 0 during the stall and a backlog starting at the resume point both say the records were never on the topic. No consumer setting recovers messages RDM never published.
- Document this and leave the setting alone.

## 2. Options

| | What | Recovers | Verdict |
|---|---|---|---|
| A | Snapshot consumer (full state `sR` after a gap or on demand) | Schedules (cancellations, deletes, VSTP), current TS state, associations for the window | Best fidelity, but the delivery route is unverified. Do not build before it is confirmed. |
| B | CIF-derived skeleton `darwin_*` rows | Nothing live | Reject. |
| C | Rewind offset or `earliest` | Nothing when the topic was empty | Already works for lag and restart. Document only. |
| D | Detect and alert (DS-911) | Nothing, but a stall becomes visible within minutes | Do now, plus a watchdog (section 6). |

### Why B is not worth it
- `station_board.rs` is CIF-first. Darwin only overlays platform, forecasts/actuals and cancel flags per call.
  - A service with no Darwin row falls to `booked` status and the CIF platform (precedence rules 5-6).
  - `live_status` never claims `onTime` without a Darwin forecast or actual.
  - So "falls back to booked" is already the behaviour B would manufacture.
- What a Darwin row has that CIF lacks:
  - Live TS `et`/`at`, platform with `conf`/`platsup`, and deactivation.
  - `can` per call and schedule `deleted`/`cancelReason`, the only source of same-day cancellations.
  - VSTP, ad hoc and short-notice schedules. Ingest was not reviewed end to end, so it is not confirmed whether DS ingests VSTP.
  - The RID itself. A RID is `YYYYMMDD` plus 7 digits and cannot be derived from uid+ssd. Synthesised RIDs would be fake keys that real TS messages never match, so they would create duplicates rather than fill gaps.
  - `planned_platform` is NULL on every row anyway, because the feed's schedule locations carry no `plat`.
- `calls_for_trains` picks the newest `message_ts` RID per (uid, ssd). A synthetic skeleton row could shadow the real one. `is_cancelled` is `NOT NULL`, so a synthetic call would have to assert "not cancelled".
- The 4,904 services on 12-05 created from TS alone show TS carries rid, uid and ssd. Services running after the stall self-heal their live data. What stays missing for the day is schedule-borne state: cancellations, deletions and not-yet-running VSTP services.
- The useful CIF-adjacent feature is a "live data unavailable" indicator on the board (section 6, step 4).

## 3. Design of option A (only if RDM confirms a snapshot route)

### Components
- **Source adapter in darwin-relay** (ds-ingest, `crates/darwin-relay`): a `snapshot` module that fetches full state through whatever route RDM gives. That is either a Kafka topic of `sR` or a bucket/SFTP file.
  - It streams fragment by fragment through the existing `parse_document` into the same `Batch`.
  - It emits ordinary `darwin-pushport/1` entries.
  - No new schema version and no new tables.
- **Gap detector (relay-side).** It compares now with the last relayed Darwin `ts`: the relay's last-message gauge, and `ingest_freshness` `darwin-pushport` in Postgres, which survives restarts. It triggers when:
  - (a) the first message arrives after more than N min of silence (default N=20), or
  - (b) the relay starts with a marker older than N min, or
  - (c) an offset reset is counted (`distant_signal_darwin_relay_offset_resets_total`).

  It debounces to one resync per hour and one in flight at a time.
  - Nightly gap: the 02:08-02:48 gap is expected. Because UTC 02:08 is 03:08 in BST, either learn the window or accept one cheap resync per night.
- **On demand:** a config flag or annotation toggle flipped by an operator. There is no api surface.

### Merge and guard semantics (never overwrite fresher live data)
The writer already guards every row by the Darwin timestamp, using `WHERE d.x IS NULL OR d.x <= EXCLUDED.x OR d.x > now()+2min`:
- schedule calls by `schedule_ts`;
- TS calls by `ts_ts`;
- services by `schedule_ts` and `message_ts`;
- associations by `message_ts`.

Rules to add:
- Stamp snapshot rows with the snapshot's generation `ts`, never `now()`. A snapshot made at T then cannot beat a live message at T+1.
- Keep `deactivated` sticky, as the existing upsert already does (`NOT d.deactivated`).
- Never delete. The writer has no `DELETE` on the darwin tables, and the aggregator prunes by ssd after 2 days.
- Make it idempotent with a batch key `darwin-pushport:snapshot:<generation ts or id>`, deduplicated by `ingest_dedup`. The row guards also make a replay a no-op.
- **Do not let snapshot batches advance the `darwin-pushport` freshness marker.** Otherwise a stalled live feed would look fresh.
  - Exclude them from `record_ingest`, or record a distinct source such as `darwin-snapshot`.
  - This is a writer change, not a schema change.

### Size and cost
- Volume: ~590k `darwin_calls` rows per day (given) across ~33k services.
- Snapshot size is **not measured**; the estimate is tens of MB uncompressed. The relay's own comment says "a few MB" per fragment.
- Relay memory: stream decode per fragment. Peak is roughly one fragment's `Value` tree, ~5x its text, bounded by the 8 MiB cap, so ~50 MB. Never hold the whole snapshot.
- Redis:
  - `ds:ingest:darwin` has MAXLEN ~240 entries (a budget of 340 x 32 KiB design cap, ~22.6 MB reserved). Tens of MB would evict live entries.
  - Either pace the XADDs, waiting until the stream is under ~50% full, or add a separate stream `ds:ingest:darwin-snapshot`.
  - A separate stream needs an ACL entry in ds-core `redis-users.acl.tpl`, a budget row and a writer streams key.
  - Recommend the paced single stream first, since it needs no ds-core change.
- Postgres:
  - Up to ~600k conditional upserts through the existing writer path. Rate-limit to roughly 5k rows/s, so a day-long resync is about 2-5 min of writes.
  - Existing indexes: the PK `(rid,tiploc,wta,wtd,wtp)`, `darwin_calls_ssd`, `darwin_services_uid_ssd`, `darwin_services_ssd`. Most rows no-op on the guard after the first minutes, but any row that updates adds a tuple and index entries.
  - Autovacuum should cope. Retention already drops whole days.
- Relay CPU: seconds.

### Failure modes
- The snapshot is older than the gap: harmless because of the guards, but it does not heal. Alert on snapshot age.
- Partial snapshot mid-stall: log counts of newly created versus updated services.
- Oversized snapshot: abort on a byte budget with `snapshot_aborted{reason}`.
- Live and snapshot interleaving: safe, by timestamps.
- Redis eviction pressure is the main operational risk.
- The route serves nothing until upstream is back: retry with exponential backoff and give up after 6 h.
- Detector flapping at the nightly gap: the debounce above.
- Clock skew: reuse the `now + 2 min` clamp.

### Config (all off by default; chart value plus env, a ds-deploy PR after the image)
- `darwinRelay.snapshot.enabled=false`
- `.mode=off|shadow|apply`
- `.gapMinutes=20`
- `.minIntervalMinutes=60`
- `.maxBytes`
- `.source` (route-specific topic or secret names; no secrets in values)
- `.pacing.maxStreamFillPercent=50`

### Rollout
1. **Shadow mode:** fetch and decode, count `would upsert` per kind (`distant_signal_darwin_relay_snapshot_rows_total`), and log sampled counts only (no RID, uid or time, per the DS-512 convention). The writer is not touched. Also do one read-only diff against `darwin_services` to measure coverage.
2. `apply` on a quiet day with a manual trigger. Verify counts converge.
3. Turn the automatic gap trigger on.

### Tests
- A day's `sR` fixture, taken from a real one once obtained and anonymised, plus a synthetic ~200-service fixture for CI.
- Unit tests for fragment streaming and the 8 MiB cap.
- Writer DB tests for guard ordering: snapshot older than live is a no-op, newer than stale updates, deactivated stays sticky.
- A stream-budget test.
- Table tests for the gap detector, including the nightly window.

### Migration and grants
- Expand-only, and probably nothing: no new tables or columns.
- The writer already holds `SIU` on all three darwin tables (`db-grants.yaml`: `darwin_services`, `darwin_calls`, `darwin_associations`).
- A new Redis stream would need an ACL entry and a budget row, which the paced single-stream route avoids.
- A new freshness source is data, not schema. Check the `ingest_freshness` row policy that binds the writer role.

### Effort (days, one engineer, assuming a route is confirmed)
| Phase | What | Days |
|---|---|---|
| 0 | RDM ticket and portal check, obtain one real snapshot, measure it | 0.5 (plus RDM wait) |
| 1 | Adapter, fragment streaming, shadow mode, metrics, fixtures | 3-4 |
| 2 | Writer freshness exclusion, pacing, apply mode, DB tests | 2-3 |
| 3 | Gap detector, debounce, chart values, alerts and runbook | 2 |
| 4 | Rollout, validation, cleanup | 1-2 |

Total ~8-11 d, about 2 weeks calendar with the deploy gates (ds-ingest image, ds-core only if a stream is added, ds-deploy pin, passkey release).

## 4. Licence and terms
- RDM use is taken as permitted.
- The station-board attribution already carries `LicenseRef-RDM-Data-Sharing-Agreement` and "powered by NationalRail (Train Information Services Ltd)".
- A forum participant says RDM content is OGL3-licensed (redistribution permitted) for the open timetable bucket.
- No snapshot-specific terms were found in the docs or search. The ds-ingest docs say only "not built".
- **Not verified:** rate limits on snapshot requests, or whether a snapshot is a separate RDM product needing its own subscription or key.

## 5. Evidence and caveats
- **Frequency:** 5 stalls of 5-56 h in 7 days, and 2 earlier (11-25 and 11-26) in 30 days. At this rate a resync would run daily. That argues for fixing the root cause or resyncing, not for ignoring it.
- **Ranking by value per effort:**
  1. Find out why it stalls and whether a client-side reconnect un-wedges it.
  2. Shorten time-to-detection.
  3. The snapshot.
- **Gaps in the data:**
  - The last-message gauge is absent after a pod restart until the first message, so the age series has holes (12-07 17:41-19:16 and 12-09 09:16 to 12-11 10:11).
  - The 12-09 to 12-11 stall is therefore partly inferred from the `records_total` zero-runs.
  - It was not checked whether `DistantSignalDarwinPushPortStale` fired or who saw it. A 56 h stall suggests it did not reach a human.

## 6. Recommendation: do the cheap variant, defer A
Smallest first step is about 1 day plus an image build:
1. **Open an RDM support ticket** (an operator action, as in the March 2026 thread). Ask:
   - (a) whether a Push Port snapshot or resync route is on our subscription, with its route, frequency and terms;
   - (b) the cause of the 12-05 to 12-09 stalls (no heartbeat on the topic).

   Do not write A until this is answered.
2. **A relay-side stall watchdog** (small ds-ingest change, off by default). If no record, heartbeats included, arrives for more than M min outside the nightly window:
   - log loudly;
   - count `distant_signal_darwin_relay_stalls_total`;
   - optionally rebuild the librdkafka client.

   This tests the 12-08 restart hypothesis cheaply. It either fixes stalls or proves they are upstream. Today `/livez` treats a silent topic as idle, so a silent upstream passes liveness.
3. **Alert triage.** Confirm the existing Stale alert fired on 12-05 to 12-09 and routed somewhere a human saw. DS-911's alerts should page, with the nightly window excluded.
4. **Tiny api/frontend PR.** When the `darwin-pushport` freshness marker is older than ~15 min outside the nightly window, the board says "Live times are unavailable right now" (for example `liveDataAvailable: false`) instead of showing `booked` as if nothing is known.

**Decision rule after step 1:**
- If RDM confirms a snapshot route, build A in the phases above, shadow first.
- If it does not, stall windows stay `booked`, and steps 2-4 are the mitigation.
- If the stalls turn out to be the consumer wedging, fix the consumer and A becomes unnecessary.

## 7. What could not be verified
- Whether our RDM subscription offers a snapshot, and its route and terms.
- A real snapshot's size and shape.
- Whether the stalls are upstream or a wedged librdkafka consumer (one restart coincidence on 12-08).
- Whether the Stale alert fired and was seen.
- The topic's retention, and whether late messages were ever delivered.
- Whether VSTP services appear only via Darwin in DS.
- Peak memory and write-rate figures, which are estimates.

No production writes were made. Production reads were Prometheus queries, pod listings and the last relay heartbeat log lines.