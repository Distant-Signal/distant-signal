# Move the Rust services from chrono to jiff

Design, 2026-12-24. Status: **scope accepted 2026-12-24: all five repositories** (section 8). Reviewed twice and revised the same day; the conversion rule and the step 4 checks were added after the review of `ds-time`. Steps 1 to 3 are done, and ds-core v0.22.9 is the release the consumers move to before the first flip. Tracking issue: [#448](https://github.com/Distant-Signal/distant-signal/issues/448), following [#424](https://github.com/Distant-Signal/distant-signal/issues/424). Worklog: DS-1013.

chrono is marked unmaintained (RUSTSEC-2026-0543, no fixed version) and its maintainer recommends jiff. It is an informational notice, not a vulnerability. The decision of 2026-12-24 is to start moving off it. This document says what the move takes and what it does and does not achieve.

Everything here was read from shallow clones of the five repositories' `main` on 2026-12-24 and from the published source of the named crates. Nothing was compiled or run, apart from the lockfile resolutions named below. Counts come from text searches and include test code.

## 1. Can the advisory ignore be removed?

**In ds-core, ds-ingest and ds-pollers, yes. In ds-api and ds-workers, not by our own work alone.**

| Repository | What needs chrono once our code has moved | Ignore can go |
|---|---|---|
| ds-core | nothing upstream: `sqlx`, `schemars` and `ts-rs` take it only through features we switch on | yes, but last: `deny.toml` checks with all features, so the temporary `chrono-compat` feature and the equivalence tests count until ds-api has finished and both are gone |
| ds-ingest | nothing | yes, after `ds-store`'s last flip: until then it meets chrono types there and needs `chrono-compat` |
| ds-pollers | nothing (`gtfs-structures` already uses jiff) | yes, after `ds-store`'s last flip, for the same reason |
| ds-api | `oauth2` 5.0.0 and `openidconnect` 4.1.0 | no |
| ds-workers | `object_store` (aggregator's archive) and `web-push` 0.11.0 (notifier) | no |

Resolving a lockfile for `sqlx` 0.8.6 and 0.9.1 without the `chrono` feature leaves no chrono in it. Resolving `openidconnect` 4.1, `object_store` 0.14.3 or `web-push` 0.11 on its own brings it in.

Upstream state on 2026-12-24 (all four are the latest releases):

- **oauth2 / openidconnect**: pull requests exist (oauth2-rs 355, open; openidconnect-rs 264, a draft that waits on it). The owner says chrono is in the public API, so it needs a major version of both; he may look at it "around the holidays" but does not consider it urgent.
- **object_store**: issue 909 is open. A contributor wants chrono out of the public API, with jiff inside, in a breaking release. No date.
- **web-push**: no chrono issue found, and the last release was in February 2025. It uses chrono in one place, to parse a `Retry-After` date. It is already being replaced in ds-workers as separate work, which leaves `object_store` as the blocker there.

**The scope setting.** cargo-deny can limit unmaintained notices to direct dependencies of a repository's own crates (`unmaintained = "workspace"`). Our `deny.toml` files do not set it, and CI pins cargo-deny 0.20.2, where the default is `all`. The default became `workspace` in 0.22.0. So:

- with today's settings, ds-api and ds-workers keep the ignore until the four crates above have moved;
- with `workspace` (set by us, or by moving CI to 0.22 or later), each repository can drop the ignore as soon as its own crates stop naming chrono, although chrono is still compiled into two services;
- the same setting hides every other unmaintained transitive crate, so it is a policy decision, not a detail of this work.

Loosening it has not been decided, so notices keep covering every dependency, and each `deny.toml` gets an explicit `unmaintained = "all"` when it is next edited, so a cargo-deny upgrade cannot change it silently. The ds-api and ds-workers ignores therefore stay, renewed as they fall due, until upstream moves.

## 2. Inventory

`files` have the word `chrono` in Rust code; `paths` are `chrono::` references; `types` are mentions of the common chrono types and duration constructors.

| Repository | files | paths | types | Largest crates (files / paths) |
|---|---|---|---|---|
| ds-core | 90 | 522 | 1,097 | ds-store 52 / 413, common 17 / 63, schedule-query 10 / 23, ingest-stream 6 / 15 |
| ds-api | 216 | 1,644 | 2,366 | api 182 / 1,440, trip-planner 18 / 20, schedule-ingest 12 / 27, schedule-reference 4 / 157 |
| ds-ingest | 53 | 537 | 506 | ingest-writer 22 / 66, full-coverage-consumer 12 / 297, darwin-relay 6 / 17, trust-consumer 6 / 83, trust-backlog-consumer 5 / 60, movement-feed 2 / 14 |
| ds-pollers | 21 | 61 | 143 | poller-transit-schedule 8 / 14, poller-ldbws 5 / 13, six others 1 or 2 files each |
| ds-workers | 42 | 377 | 561 | enricher 21 / 42, notifier 14 / 272, aggregator 7 / 63 |
| **Total** | **422** | **3,141** | **4,673** | |

`poller-stations` declares chrono but no use was found in its code.

**ds-core's public API.** This is what couples the repositories. Counting single lines, so a lower bound:

| Crate | public fields | one-line functions | `FromRow` mentions |
|---|---|---|---|
| ds-store | 111 | 40 (and about 250 field or parameter lines) | 24 |
| common | 67 | 37 | 4 |
| schedule-query | 22 | 9 | 0 |
| ingest-stream | 1 | 4 | 0 |
| ds-lines, trust-schema | 0 | 3 | 0 |

**chrono-tz** is already gone from all five lockfiles. `common::zone` is the only module that uses a zone library, and it already runs on jiff 0.2 with the bundled database. It takes and returns chrono types, and computes every result with chrono from jiff's offset. About 156 lines elsewhere name it or `common::rail_day`, so the hardest part, the zone rules, is done and tested against Python's `zoneinfo`.

**sqlx.** sqlx (0.9.1) has no jiff support of its own; a pull request is open. `jiff-sqlx` supplies wrapper types, with these limits:

- it needs sqlx 0.9, which takes only `&'static str` or an explicit `AssertSqlSafe` as SQL text. At least 220 calls pass a built string, and each would need reading again;
- sqlx 0.9 also needs Rust 1.94. The MSRV is 1.88 today, with 1.89 (ds-pollers) and 1.95 (ds-workers) proposed in open pull requests, so this is the weaker reason;
- 1.0.0 needs jiff 1, while 0.2.2 needs jiff 0.2;
- values are wrapped, so row fields and binds convert each way;
- there is no zoned type (we store none) and it can decode an interval but not encode one;
- the binary encodings match sqlx's chrono ones (microseconds since 2000-01-01, days since 2000-01-01, microseconds since midnight).

**schemars and ts-rs** (the OpenAPI document and the generated TypeScript). The latest releases support jiff 0.2 only. Their jiff output matches chrono's for the types we use: `string` in TypeScript, and the same `date`, `date-time`, `partial-time` and `partial-date-time` formats.

**Formatting and parsing.** About 66 `.format("...")` calls (18 patterns), 152 `parse_from_*` calls, 119 `to_rfc3339()` and 15 `to_rfc3339_opts` calls, mostly in ds-api. 782 lines read the clock with `Utc::now()`.

## 3. Behaviour that must not change

| Area | Rule today | Where jiff differs |
|---|---|---|
| "Today" | `london_now()` and `london_today()` (ds-api) use the London calendar date and honour the pinned test instant | none if they stay on `common::zone` |
| Rail day | `current_rail_day` changes at 02:00 London; `transit::service_date` is the London calendar date | the two rules must stay separate |
| Repeated hour (autumn) | the first, BST, reading | jiff's `compatible` rule agrees |
| Skipped hour (spring) | two named rules: `to_utc_earliest` gives `None`, `to_utc_gap_shifted` reads it an hour on | `compatible` always gives an instant, so it must never replace `to_utc_earliest` |
| Trains over midnight | a service date plus a time of day and a day offset | adding days to a jiff `Timestamp` is an error, and a civil day is not always 24 hours; use civil dates for days and `SignedDuration` for elapsed time |
| Wall-clock times | `NaiveTime + Duration` wraps past midnight | `+` wraps on `civil::Time` too, but `checked_add` refuses, and `Time - Time` gives a `Span`, not a duration. chrono's `overflowing_*` calls also report that they wrapped, and ds-api depends on that (`data/journey_templates.rs`, `routes/journeys.rs`) |
| `HH:MM` parsing | `24:00` is refused; `NaiveTime`'s own parser allows missing seconds and some whitespace | accepted input must be compared, not assumed |
| Postgres `TIMESTAMPTZ` | microseconds; finer digits are cut towards 2000-01-01 | the same in `jiff-sqlx` |
| Postgres `TIME` | a stored `24:00:00` reads as `00:00:00` | `jiff-sqlx` returns an error |
| Range | about plus or minus 262,000 years; `MIN`/`MAX` values are used as sentinels and in the TRUST overflow guards | years -9999 to 9999 for dates; an instant goes from -9999-01-02T01:59:59Z to 9999-12-30T22:00:00.999999999Z, so `9999-12-31T23:59:59Z` is outside it. A feed value outside the range must stay a refusal and never panic |
| JSON times | 0, 3, 6 or 9 fractional digits, then `Z` | jiff drops trailing zeros, so `.120Z` becomes `.12Z` and `.123450Z` becomes `.12345Z`: about one microsecond value in ten would change |
| `to_rfc3339()` | writes `+00:00`, not `Z` (119 calls) | a jiff `Timestamp` writes `Z` |
| Local times with an offset | `zone::local` and its London and Dublin forms give an instant plus offset. Boards send `+01:00` in summer (ds-store `transit/read.rs`, ds-api `island_of_ireland_board.rs`). In winter `to_rfc3339()` ends in `+00:00`, but the JSON form ends in `Z` | jiff's `Timestamp` drops the offset and its `Zoned` text adds `[Europe/London]` |
| Text that is signed or compared | the ticket prefill token signs a time as nine digits and `Z`; `journeys.regular_plan_marker` holds `to_rfc3339()` text and is compared with `IS DISTINCT FROM` | one changed byte refuses a valid token, or plans every regular journey again |
| Schedule digests | `schedule/digests.rs` hashes days from year 1, seconds from midnight and nanoseconds | a changed byte republishes every date |
| Two-digit years | `%y`, in the timetable feed's dates: 69 is 2069 | 69 is 1969 |
| Default values | `NaiveDate::default()` is 1970-01-01, and derived defaults use it (`ScheduleDestinationDeparturesRow`, `ScheduleCallingPointsFullRow`; ds-api's `SummarisedLeg` and `TrainFacts`) | `civil::Date::default()` is in the year 0 |
| Stream envelope | `produced_at` always has 3 digits and `Z`; it is cut to milliseconds | needs a fixed precision of 3 |
| Leap second | chrono can hold `:60` | jiff cannot; it reads `:60` as `:59` |
| `Display` and `Debug` | `2026-12-24 10:00:00 UTC` | different text: check every use in a key, tag, cursor or log that something parses |

The JSON, Redis stream and Postgres bytes matter beyond style: services are released separately, so a chrono build and a jiff build will read each other's rows and messages.

## 4. Design

### 4.1 Our own thin time types

A new leaf crate in ds-core, **`ds-time`**, holds newtypes over jiff 1. `common` re-exports it. It cannot be a module of `common`: `trust-schema` and `schedule-query` do not depend on `common`, which brings in tokio through `ds-runtime`. `ds-time` depends on jiff and serde; `sqlx`, `ts` (ts-rs and schemars) and `chrono-compat` are optional features. `common::zone` stays where it is.

| Type | Holds | Replaces |
|---|---|---|
| `Instant` | `Timestamp` | `DateTime<Utc>` |
| `OffsetInstant` | `Timestamp` and `tz::Offset` | `DateTime<FixedOffset>` |
| `Day` | `civil::Date` | `NaiveDate` |
| `ClockTime` | `civil::Time` | `NaiveTime` |
| `DayTime` | `civil::DateTime` | `NaiveDateTime` |

Rules for all five:

- **No `Deref`.** The jiff value is reached through a named accessor, `jiff()`. With `Deref`, jiff's own `to_string`, `strftime` and arithmetic would be one missing method away and would compile.
- **Our own `Display`, `Debug`, `FromStr`, `Default`, `Ord` and `Hash`**, with chrono's text and chrono's defaults (`Day` defaults to 1970-01-01).
- **Arithmetic returns the wrapper.** Operators panic on overflow as chrono's do; `checked_*` and `overflowing_*` forms exist where they are used now.
- **serde is ours** and jiff's `serde` feature stays off, so no raw jiff value can reach JSON by accident.
- **Parsing keeps chrono's rules.** `FromStr` and serde accept what chrono accepts today and refuse what it refuses, including the forms the equivalence tests list: `2026-1-2`, `8:30` and surrounding spaces. No parser is built on jiff's `FromStr`, which refuses those and reads a date out of a full date and time. Two-digit years keep chrono's rule. The one exception is a leap second: jiff cannot hold `:60`, so it reads as `:59`. Tightening any of this is a change in behaviour, so it is a pull request of its own.
- **sqlx** has `Type`, `Encode`, `Decode` and array support. A value outside jiff's range, `infinity` included, is a decode error and never a panic. `24:00:00` still reads as midnight.
- **Schema and TypeScript names** equal those chrono gives today, so the generated files do not change.
- **`chrono-compat`** converts both ways, and is temporary. Going to these types it has checked functions and a `From` that clamps; section 4.2 says which to use.

Orphan rules stop us adding methods or traits to jiff's or std's types, so `ds-time` also has named helpers for what the services do with them:

- durations: whole minutes, hours and days cut towards zero, and rendering;
- weekdays: numbering and names as chrono has them;
- collections: converting a `Vec`, slice, `Option` or map of times at a seam.

Durations themselves become `jiff::SignedDuration`. These public constants change type with their crate: in `common`, `MATCH_TOLERANCE`, `NOT_SEEN_RECENTLY_AFTER`, `MAX_TIMESTAMP_SKEW_AHEAD_OF_RECEIPT` and `UPCOMING_WITHIN`; in `ds-store`, `HORIZON`, `FRESHNESS`, `BUCKET`, `ENDED_KEPT_FOR`, `STATUS_STALE_AFTER`, `FUTURE_SKEW` and `STALE_EN_ROUTE_QUIET`.

Why not use jiff's types directly:

- a wrapper is necessary for sqlx in any case;
- serde has to be ours to keep the bytes (jiff drops trailing zeros);
- the upgrades `jiff-sqlx` needs, and jiff 1 support in schemars and ts-rs, are not needed first.

If sqlx gains jiff support later, only this crate changes.

Rejected: `jiff-sqlx` (the sqlx 0.9 upgrade, and the `24:00:00` change); staying on jiff 0.2 (a second migration later); type aliases that flip in one release (the methods differ, so nothing would compile); and the `time` crate (no zone rules, and we already ship jiff).

### 4.2 Order of work

| Step | Repository | Change |
|---|---|---|
| 1 | ds-core | Equivalence tests, a pinned schedule digest, and `ds-runtime`'s log timestamps on jiff |
| 2 | ds-core | jiff 0.2 to 1, inside `common::zone` and `ds-runtime` only |
| 3 | ds-core | The `ds-time` crate, and `ds-time` versions of the `common::zone` and `rail_day` functions beside the chrono ones. An additive release: no public type changes |
| 4 | all consumers | Every consumer bumps to v0.22.9, which has `ds-time` with `Clamped`. A service coming from before v0.22.8 needs `ds-migrate` v0.22.8 or later to have run first. The comparison run of section 5.2 exists and reports no difference, and its production checks for the first flip have been run |
| 5 | ds-core | First flip: `trust-schema` and `ds-lines` only |
| 6 | all consumers | Every consumer merges its bump before the next flip. This repeats after each one |
| 7 | ds-core | Further flips, one per release: `ingest-stream`; `schedule-query`; `common`; then `ds-store` one domain at a time (schedule, trains, transit, Darwin, samples, the rest). Darwin includes `darwin_samples.rs`, about 1,580 lines, from [ds-core #172](https://github.com/Distant-Signal/ds-core/pull/172), which is later than the counts in section 2 |
| 8 | consumers | What no flip touched: each repository's internal code. Sizes are in section 2. In ds-api this includes the history range parameters, which keep today's answer for a far `from` or `to` (below) |
| 9 | all | Remove `chrono-compat`, the chrono dependencies, and the ignores that section 1 allows |

**A consumer that lags is cut off from every ds-core fix.** Releases go forward only and there are no backports, so once a flip is out, a consumer that has not taken it can get neither a bug fix nor a line catalogue change without converting first. Three rules follow:

- every consumer is on the last additive release before the first flip;
- after a flip, every consumer merges its bump before the next one is released, so none is ever more than one flip behind. A consumer that uses the flipped crate or domain has also deployed it and been watched; one that does not only has to merge;
- a contract migration waits for deployed code to be on a newer ds-core (`tag.yml` checks this), so none is scheduled in the middle of a flip and its bumps.

An urgent ds-core fix that arrives between a flip and its bumps ships on top of the flip. That is the reason to keep flips small.

**A bump finishes what it starts.** A consumer's bump fully converts the modules that use the flipped crate or domain. It does not scatter `.into()`, which would leave two time types in one function and work nobody returns to. A conversion is allowed only at the seam with a domain that has not flipped.

**Conversions at a seam are checked.** The new range is smaller than chrono's, so a value can be valid before a conversion and not after it.

- A value from a feed, a request or the database uses a checked conversion (`compat::try_instant` and its siblings, `DayTime::checked_and_utc`), and one outside the range is refused as any other bad value is there.
- The clamping conversions (`From`, `and_utc`) are for sentinels such as `MIN` and `MAX`, and for comparisons. Clamping a real value would store or show a time nobody sent.
- `local_time::london_to_utc` clamps too when a time has no instant. For a date nothing has checked, use `london_to_utc_gap_shifted`, which gives `None`.
- The collection helpers (`compat::vec`, `slice`, `option`, `map`) always clamp. At a database seam, collect the `try_` results instead.

A flip's review lists its seams and which kind each one uses, and looks for the collection helpers at database seams.

**Far dates already stored stay readable.** The pollers no longer write an end in the year 9999 (ds-pollers [#52](https://github.com/Distant-Signal/ds-pollers/pull/52) and [#54](https://github.com/Distant-Signal/ds-pollers/pull/54)), but rows they wrote before may hold `9999-12-31T23:59:59Z` in `jsonb`: the periods in `incidents` and `incident_history`, and the statuses in `line_status` and `line_status_history`. `ds_time::Instant` refuses that text, and one refused time loses the whole value it is in: ds-api's `parse_validity_periods` then reads an incident as having no periods. So before `common` flips (step 7), `common::ValidityPeriod` gets a tolerant reader:

- an end in the year 9999 or later reads as no end, and such a start as 9999-01-01T00:00:00Z, the rule the pollers write by. On ds-time that means reading through `Clamped<Instant>`;
- it is a pull request of its own, still on chrono, since it changes what the api answers for such a row;
- a test reads a stored row of each kind.

**History ranges keep their answer.** The `{from}/to/{to}` routes in ds-api's `routes/line_status.rs` and `routes/operator_history.rs` take any date or instant chrono can read and cut the range to what is kept, so `to=9999-12-31T23:59:59Z` means "until now". The plain parsers of the new types would refuse it with a 400. When ds-api converts these routes (step 8), their parameters are read as `ds_time::Clamped<Day>` and `Clamped<Instant>` (ds-core v0.22.9):

- a well-formed `to` too late for the type, or a `from` too early, becomes the end of the type's range and is then cut as today;
- malformed text is still a 400;
- a test covers instants and dates, at both ends and with years past 9999.

This is the one place where a request value is clamped, and it is safe because the range is cut straight afterwards. A `Clamped` keeps its order as sent, so compare `from` and `to` before taking `value()`: past the same end, the values are equal and a reversed range would lose today's 400. Nothing that stores or shows the value uses this type.

**The `common` flip is prepared in advance.** 124 files in ds-api name `common::`, so changing its functions in one release would mean one very large ds-api pull request. Step 3 therefore adds the `ds-time` versions of the zone and rail day functions beside the chrono ones. ds-api moves to them module by module, and the flip then only deletes the old ones.

**ds-api's login code is separate.** It meets chrono only through `oauth2` and `openidconnect`. That edge converts at one seam and changes when they release. The rest of ds-api does not wait for them, because ds-core's own ignore cannot clear until ds-api has finished.

`disallowed-types` in clippy's settings stops chrono coming back into a crate that has moved.

## 5. Proving equivalence

### 5.1 In ds-core

These compare the two libraries directly while both are dependencies. At step 9 they become fixed values, because a test dependency keeps the advisory alive too.

1. **Clock changes.** For every London change from 1970 to 2100, every minute for three hours each side: local date and time, `to_utc_earliest`, `to_utc_gap_shifted`. The zone answers are already checked against `zoneinfo` for selected years.
2. **Service dates.** For every date from 1970 to 2100: midnight, 01:59, 02:00 and 23:59 London through `current_rail_day`, `service_date` and `london_to_utc`; the date plus and minus up to 8 days; weekday and ordinal.
3. **Over midnight.** Every minute of the day plus up to 48 hours, on ordinary and clock-change days, and the wrapping time of day.
4. **Text.** Each `.format` pattern in use; every `SecondsFormat`, with `Z` and with an offset, in UTC and in London in winter and summer; every two-digit year; and lists of good and bad input for each parser, with the differences written out.
5. **Postgres numbers** for `TIMESTAMPTZ`, `TIME` and `DATE`. From step 3, real round trips in the database job: write with one library and read with the other, including arrays, sub-microsecond values, years 1 and 9999, `24:00:00` and `infinity`.
6. **Limits.** The overflow cases of section 3 refuse and do not panic.
7. **Digest.** A pinned schedule digest, computed by a separate implementation.

The ranges are small enough to test completely, so no property-testing dependency is needed.

**Step 3 tests the new types themselves**, not only the two libraries:

- real sqlx round trips against Postgres, as in point 5;
- `parse_from_rfc3339`;
- parsing with `%d/%m/%Y`, `%Y%m%dT%H%M%SZ` and `%Y-%m-%d %H:%M`;
- the `overflowing_*` forms, with the day they wrapped by;
- weekday names;
- `Display` and `Debug` of an instant;
- every input in the lists of point 4, with chrono's answer (`:59` for a leap second).

### 5.2 In the consumers

- **A conversion pull request does not change an expected value in a test.** It may change how a test builds its input. If an expected value has to change, behaviour changed, and that is a separate pull request.
- **Old and new ds-api images, compared.** Each side gets its own fresh restore of the same seed, so one side's writes cannot affect the other. Both get the same list of requests at the same frozen time, and the response bytes are compared once random ids and tokens are normalised. The moments are an ordinary day, three around the night the clocks go back, and the day before they go forward.
  - **When it runs.** By hand (ds-api's `compare-images.yml`), after a flip's bump merges in ds-api and before its deploy request, which links the run. The bump also moves `MIGRATE` in the script to the new release's `ds-migrate`, or the run refuses the new image; a unit test in ds-api checks it. It compares main's images from just before and just after that merge, so other changes do not show. If the bump changes an answer on purpose, the run fails on it, and the deploy request says which differences are meant.
  - **What it cannot show.** Push payloads, which ds-workers writes, and old and new builds reading each other's rows, since each image has its own database. Section 6 covers the second. The rest is listed by name in the script (`NOT_COVERED` in ds-api's `scripts/compare-api-images.py`).
  - **The clock.** The api's pinned clock exists only in its own tests, and it does not get a clock setting. `libfaketime` is preloaded in the test stack only, in both the api and Postgres containers (queries use `now()`), with the same frozen absolute time and `FAKETIME_DONT_FAKE_MONOTONIC=1` so that timers still run.
  - **Known risks.** With time frozen, Postgres's `statement_timeout` may never fire, so the harness has its own time limit. Rows written at one frozen instant tie when sorted by time, so an order that differs between runs may be a tie and not a regression.
  - **Proof.** Main's image compared with itself has no difference. The failing case was run once, on a development machine and not in CI: a local copy of that image, its binary patched to write one header's time and one body's times differently. The run failed and named both. Its output is in [ds-api #200](https://github.com/Distant-Signal/ds-api/pull/200).
  - **Malformed dates.** The requests include malformed dates and times on every route that puts the parser's wording in a 400 response: `routes/journey_irish_train.rs`, `routes/journey_itinerary.rs`, and axum's own `Query`, `Path` and `Json` refusals. That wording is the only difference allowed. The status must be the same, and the rest of the body too.
  - **Malformed and extreme history ranges.** Both lists include the `{from}/to/{to}` routes of `routes/line_status.rs` and `routes/operator_history.rs`, with dates and with instants: `9999-12-31T23:59:59Z` and a year past 9999 as `to`, `-9999-01-01T00:00:00Z` as `from`, and a reversed range past the end. The answers must be the same (section 4.2).
  - **Extreme dates.** The requests include 9999-12-31 and -9999-01-01 wherever a route takes a date it does not limit first:
    - `date` in `routes/lines.rs`, `routes/transit.rs`, `routes/trips.rs` and `routes/journey_repeat.rs`;
    - the date in the path of `/Train/by-uid/{train_uid}/{date}` (`routes/train.rs`) and of `trains/{train_code}/{date}` (`routes/island_of_ireland.rs`);
    - `serviceDate` in the leg search of `routes/journeys.rs`.
  - **What to expect of them.** Both sides must answer the same. For -9999-01-01 that is a 400 wherever the date reaches a query, since Postgres dates start in 4713 BC. It was a 500 until [ds-api #198](https://github.com/Distant-Signal/ds-api/pull/198). A panic is a 500, so the run reads `api_handler_panics_total` before and after on each side, and it must not rise. Outside the history ranges, a year past 9999 is left out: chrono takes it, the new types do not, so it becomes a 400.
- **Production values, read only, before any flip.** Anything found is settled before the domain that reads it flips. These are queries, not changes:
  - `infinity` and `-infinity` in every `timestamptz`, `timestamp` and `date` column. `-infinity` is the only value that can be before the new range, since Postgres starts in 4713 BC;
  - a `timestamptz` past 9999-12-30T22:00Z, and a `timestamp` or `date` past the year 9999;
  - `24:00:00` in every `time` column;
  - in `jsonb` columns that hold times: an instant past 9999-12-30T22:00Z, and a date past the year 9999.

  Each flip needs only the checks of the tables it reads, run before it merges:
  - **First flip** (`trust-schema` and `ds-lines`): `trust_event_backlog.service_date`, checked on 2026-12-25. No row is past the year 9999 or infinite.
  - **Tables that hold journeys**: ask the owner before running any check on them, counts included.
- **The OpenAPI document and generated TypeScript** are checked for no difference on every ds-core bump in ds-api, where they are generated.

## 6. Mixed versions and rollback

Services are released one at a time and can be rolled back, so old and new builds share data at every step. **Old reads new, and new reads old**, is a gate for each flip, not an assumption. It covers:

- **Redis streams and keys**: a message written by either build is read by the other, whichever is deployed first;
- **`jsonb` columns**: leg snapshots, journey revisions and anything else that stores a time as text;
- **cursors and tokens**: a page cursor or ticket token issued by one build and returned to the other;
- **text compared in SQL**, such as `regular_plan_marker`.

Each flip adds fixtures of the bytes the previous release wrote, and a test that reads them and writes the same bytes back. The `ingest-stream` flip also covers the pollers' start-up cursor, which reads the newest entry's `produced_at` back through `last_produced_at()`: ds-pollers' pinned entries test does not.

Rolling back:

- No step changes the schema or stored data, so rolling a service back is a redeploy of its previous image. Nothing has to be undone.
- A bad flip in ds-core is fixed forward, as releases are immutable. Consumers that have not bumped stay on the previous release until then.
- A consumer's bump is one pull request that can be reverted, which returns it to the previous ds-core tag, until the next flip is out. After that it is fixed forward. This is another reason to deploy and watch the bumps that use a flip before releasing the next one.

## 7. Risks

- **A quiet format change** in JSON, a cursor, a signed token, an ETag or a Redis key. Covered by sections 5 and 6, and by searching `Display` uses crate by crate.
- **A new panic.** jiff's operators panic on overflow, as chrono's do, but at a much nearer limit. Feed values must use checked arithmetic and checked conversions.
- **Days and hours confused.** chrono's `Duration::days(1)` is 24 hours on an instant and one day on a date. Each of the roughly 1,160 duration mentions has to be read, not replaced by script.
- **Memory.** An `Option<Timestamp>` may be larger than chrono's equivalent. ds-api keeps a day's connections and the timetable index in memory, so measure both (`schedule-query` has an `index_memory` example) before `schedule-query` flips.
- **Long-running conflict** with other ds-store and api work. Small pull requests, one crate or domain each, and no reformatting.
- **Little visible gain.** No user sees a difference, and ds-api and ds-workers still compile chrono until upstream moves.

## 8. Decisions

1. **Scope: all five repositories** (the owner, 2026-12-24). The alternatives were to move only ds-core, ds-pollers and ds-ingest, whose ignores can be cleared, or to wait for upstream. The ds-api and ds-workers ignores stay until `oauth2`, `openidconnect` and `object_store` move.
2. **cargo-deny scope: not decided, so nothing is loosened.** `unmaintained = "all"` is written out in each `deny.toml` when it is next edited.
3. **`web-push` is being replaced** in ds-workers, separately from this plan.

Nothing in the design is open. The comparison of ds-api images (section 5.2) is on ds-api's main. Its first run on two different images is the one for the first flip.
