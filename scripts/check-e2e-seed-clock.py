#!/usr/bin/env python3
# ruff: noqa: T201  # a CLI whose output is stdout
"""Check that the e2e seed's missed-train fixtures (DS-534) hold at any hour.

Seeds frontend/e2e/fixtures/seed.sql as if run at several clocks.

  PGHOST=... uv run scripts/check-e2e-seed-clock.py --template ds_tpl

journey-missed-train.spec.ts needs, whenever the suite runs: journey 900401's
leg finished and inside its miss window, and the trains E2EMS2 and E2EMS3,
hours ahead, in the timetable the api searches for it. The api searches the
leg's own service date, and the next one from 20:00 on it
(`EVENING_ROLLOVER_MINUTE`, ds-api #111) or past its midnight, so a train hours
ahead that falls on the next date must not be seeded before 20:00. This runs
the seed once per clock (`e2e.now`, which the seed's missed-train section
reads in place of NOW()) in a throwaway database cloned from a migrated
template, then checks each fixture against the api's rule at the seeding
instant and again after a suite's worth of minutes.

Two more checks (DS-986) guard the same class of bug, a fixture dated by the
seeding's day while a spec asks for London's (or Dublin's) date when it runs:

  * a static lint: seed.sql may not use CURRENT_DATE, CURRENT_TIMESTAMP,
    LOCALTIMESTAMP, clock_timestamp() and the like, nor NOW() cast to a date,
    put in a zone, or given to date(), to_char(), date_trunc(), EXTRACT() and
    such (across lines too; plain instants like `NOW() + INTERVAL '14 days'`
    are fine). The specs may not derive a date from `toISOString().slice(0,
    10)`, `Date.now() + n * 24h` (or a named day constant), setDate/getDate,
    toLocaleDateString or an ISO-shaped locale (e2e/dates.ts has the helpers).
    Either is allowed by a real comment on the line, `-- clock-ok: <reason>`
    (`// clock-ok:` in a spec), with a reason of a few words;
  * a data-level check: after each seeding, at probe instants a minute, forty
    minutes and three hours on (a suite that crosses midnight, a run in
    the BST 23:00 to 24:00 UTC hour), the fixtures the specs ask for by date
    exist for London's date then (Dublin's for A102): the Metrolink and TfL
    service days, the tram disruption, A102, E2EMJ and E2ERP, Boardfield and
    Midnightfield, and a train at each board station on that date's timetable
    (DS-1297: without one the api answers for less of the station's page).

A third lint (DS-991): rows of one INSERT may not share the value a list is
ordered by with no tie-break, `group_members.joined_at` (per group) and
`journey_templates.created_at` (per user), or the order is the plan's to pick;
`-- clock-ok: <reason>` on the row's line allows one. It is the early warning
and reads text only; the data-level check after each seeding (TIES_SQL) is the
one that cannot be fooled by how an instant is written: it fails when two rows a
list orders by one key share that key.

Needs a migrated template database (ds-migrate at the api's core-version) and
the libpq environment (PGHOST, PGPORT, PGUSER, ...) of a role that can create
databases. Exit status 1 when any clock leaves the spec unable to pass.
Stdlib only.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

# Past this many minutes on a service date is the next date's midnight.
DAY_MINUTES = 1440
# From this minute of the leg's date (20:00 London) the api's missed-train search
# also looks at the next date (ds-api's `EVENING_ROLLOVER_MINUTE`, #111).
EVENING_ROLLOVER_MINUTE = 1200

SEED = (
    Path(__file__).resolve().parent.parent
    / "frontend"
    / "e2e"
    / "fixtures"
    / "seed.sql"
)

# Instants the seed is run at. London is UTC in winter and an hour ahead in
# summer; the set covers the hours before midnight (four hours on is the next
# date), just after it, and the early morning, in both.
CLOCKS: tuple[str, ...] = (
    "2026-11-18T23:40:00Z",
    "2026-11-18T19:55:00Z",
    "2026-11-18T20:00:00Z",
    "2026-11-18T20:30:00Z",
    "2026-11-19T00:10:00Z",
    "2026-11-19T03:30:00Z",
    "2026-11-19T12:00:00Z",
    "2026-07-14T22:40:00Z",
    "2026-07-14T18:55:00Z",
    "2026-07-14T19:00:00Z",
    "2026-07-14T19:10:00Z",
    "2026-07-14T23:10:00Z",
    "2026-07-15T02:30:00Z",
)
# Instants that straddle a midnight or a clock change (DS-986): a seeding a few
# seconds before UTC midnight (the day a suite ran past it), BST's 23:00 to
# midnight UTC hour (London's date a day ahead of the database's), the evening
# before the clocks go forward (2027-03-27, the day after has 23 hours).
EXTRA_CLOCKS: tuple[str, ...] = (
    "2026-12-17T23:59:52Z",
    "2026-07-14T22:50:00Z",
    "2026-07-14T23:20:00Z",
    "2027-03-27T23:30:00Z",
    "2027-03-27T02:30:00Z",
)
# A suite runs for about this long after the seeding: checked at both ends.
RUN_AFTER_MINUTES: tuple[int, ...] = (1, 40)
# Where the dated fixtures are probed: also three hours on, when a seeding in
# the last hour before midnight is well into the next date.
DATA_PROBE_MINUTES: tuple[int, ...] = (1, 40, 180)
# The seed's Boardfield rows start an hour on: only a suite's worth of minutes
# is expected to find them ahead.
BOARD_PROBE_MINUTES: tuple[int, ...] = (1, 40)

# What the api reads of the fixture at `{at}`: the minutes since the leg's
# service date began in London, whether its miss window (until 04:00 London
# the morning after) is open, and where the fixture trains are timetabled.
FACTS_SQL = """
WITH leg AS (
  SELECT service_date FROM journey_legs WHERE journey_id = 900401
)
SELECT json_build_object(
  'minute_of_leg_date', (
    SELECT (EXTRACT(EPOCH FROM ('{at}'::timestamptz AT TIME ZONE 'Europe/London'
                                - leg.service_date::timestamp)) / 60)::int FROM leg),
  'window_open', (
    SELECT '{at}'::timestamptz
           < ((leg.service_date + 1)::timestamp + interval '4 hours')
             AT TIME ZONE 'Europe/London'
    FROM leg),
  'leg_arrived', EXISTS (
    SELECT 1 FROM train_movement_events e
    WHERE e.dedup_key = 'FIXTURE-E2EMS1-ARR'
      AND e.actual_timestamp <= '{at}'::timestamptz),
  'leg_date', (SELECT service_date FROM leg),
  'trains', (
    SELECT COALESCE(json_object_agg(uid, json_build_object(
      'date', service_date,
      'minute', EXTRACT(EPOCH FROM booked_departure) / 60
                + day_offset * 1440)), '{{}}'::json)
    FROM schedule_calling_points_full
    WHERE uid IN ('E2EMS2', 'E2EMS3') AND seq = 0)
)
"""


@dataclass(frozen=True)
class Facts:
    """What the api reads of the fixture at one instant."""

    minute_of_leg_date: int
    window_open: bool
    leg_arrived: bool
    leg_date: str
    trains: dict[str, tuple[str, float]]  # uid -> (service date, departure minute)


def parse_facts(raw: str) -> Facts:
    """Read the facts query's JSON."""
    data = json.loads(raw)
    trains = {
        uid: (str(t["date"]), float(t["minute"])) for uid, t in data["trains"].items()
    }
    return Facts(
        minute_of_leg_date=int(data["minute_of_leg_date"]),
        window_open=bool(data["window_open"]),
        leg_arrived=bool(data["leg_arrived"]),
        leg_date=str(data["leg_date"]),
        trains=trains,
    )


def next_date(date: str) -> str:
    """Return the ISO date after `date`."""
    return (datetime.fromisoformat(date) + timedelta(days=1)).date().isoformat()


def problems(facts: Facts) -> list[str]:
    """List what stops the spec passing at the instant `facts` describes.

    By the api's rules: the miss window, the leg having arrived, and the dates
    a journey's alternatives search covers.
    """
    found: list[str] = []
    if not facts.window_open:
        found.append("the miss window is closed")
    if not facts.leg_arrived:
        found.append("the leg has not arrived")
    searched = [facts.leg_date]
    if facts.minute_of_leg_date >= EVENING_ROLLOVER_MINUTE:
        searched.append(next_date(facts.leg_date))
    for uid in ("E2EMS2", "E2EMS3"):
        train = facts.trains.get(uid)
        if train is None:
            found.append(f"{uid} is not in the timetable")
            continue
        date, minute = train
        if date not in searched:
            found.append(
                f"{uid} is timetabled on {date}, not on a searched date "
                f"({', '.join(searched)})"
            )
        elif (
            0 if date == facts.leg_date else DAY_MINUTES
        ) + minute < facts.minute_of_leg_date:
            found.append(f"{uid} has already left")
    return found


# ---------------------------------------------------------------------------
# The static lint (DS-986).
# ---------------------------------------------------------------------------
ICASE = re.IGNORECASE
ALLOW = re.compile(r"clock-ok:\s*(\S.*)$")
MIN_REASON = 8
MIN_REASON_LETTERS = 4
# The database's own clocks: a fixture dated by any of them is the seeding
# day's, not the run's.
SQL_CLOCKS = re.compile(
    r"\b(CURRENT_DATE|CURRENT_TIMESTAMP|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME)\b"
    r"|\b(clock_timestamp|statement_timestamp|transaction_timestamp)\s*\(",
    ICASE,
)
SQL_NOW = re.compile(r"\bNOW\s*\(\s*\)", ICASE)
# What turns an instant into a date: a cast, a zone, or one of these functions.
DATE_CAST = re.compile(r"\s*::\s*(date|timestamp)\b(?!\s*tz)", ICASE)
ZONE = re.compile(r"\s*AT\s+TIME\s+ZONE\b", ICASE)
DATE_FUNCTIONS = frozenset(
    {"date", "to_char", "date_trunc", "extract", "date_part", "make_date", "timezone"}
)
CAST_AS_DATE = re.compile(r"\s+AS\s+(date|timestamp)\b(?!\s*tz)", ICASE)
USE_HELPER = "use londonDate(n) or dublinDate(n) from ./dates"
# A spec's own date arithmetic (outside e2e/dates.ts): (pattern, what is wrong).
SPEC_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"toISOString\(\)\s*\.\s*(slice\(\s*0\s*,\s*10\s*\)"
            r"|substring\(\s*0\s*,\s*10\s*\)|split\(\s*['\"]T['\"]\s*\)\s*\[\s*0\s*\])"
        ),
        f"a UTC date from toISOString: {USE_HELPER}",
    ),
    (
        re.compile(
            r"Date\.now\(\)\s*[+-]\s*[^;(),]*?"
            r"(\*\s*24\b|\b24\s*\*|86_?400|\*\s*3600\s*\*\s*1000|\*\s*3_?600_?000"
            r"|(?i:\b\w*day\w*\b)|\b[A-Z][A-Z0-9_]{2,}\b)"
        ),
        (
            "a day added to the clock in milliseconds (calendar days, not 24 hours): "
            f"{USE_HELPER}"
        ),
    ),
    (
        re.compile(r"\.setDate\(\s*[\w.]*getDate\(\)"),
        f"a day added with setDate/getDate (the machine's zone): {USE_HELPER}",
    ),
    (
        re.compile(r"\.toLocaleDateString\("),
        f"a date written in the machine's locale and zone: {USE_HELPER}",
    ),
    (
        re.compile(r"\.toLocale(Time)?String\(\s*['\"](en-CA|sv-SE|sv|fr-CA|lt-LT)"),
        f"an ISO-shaped date from a locale: {USE_HELPER}",
    ),
    (
        re.compile(r"DateTimeFormat\(\s*['\"](en-CA|sv-SE|sv|fr-CA|lt-LT)['\"]"),
        f"a hand-rolled date in a zone: {USE_HELPER}",
    ),
)
SPEC_DIR = SEED.parent.parent
# The one module allowed to do date arithmetic.
SPEC_EXEMPT = frozenset({"dates.ts"})


def reason_ok(reason: str) -> bool:
    """Whether an allowance's reason says something (not an empty gesture)."""
    text = reason.strip()
    letters = sum(ch.isalpha() for ch in text)
    return len(text) >= MIN_REASON and letters >= MIN_REASON_LETTERS


def allowance(comment: str) -> bool:
    """Whether a comment's text is `clock-ok: <a real reason>`."""
    found = ALLOW.search(comment)
    return found is not None and reason_ok(found.group(1))


@dataclass(frozen=True)
class Scanned:
    """A source file with its strings and comments set aside.

    `code` has every comment (and, for SQL, every string's content) blanked with
    spaces, offsets unchanged; `comments` maps a line number to its comment text.
    """

    code: str
    comments: dict[int, str]

    def line_of(self, offset: int) -> int:
        """Return the 1-based line number of `offset`."""
        return self.code.count("\n", 0, offset) + 1


def scan_sql(text: str) -> Scanned:
    """Blank a SQL file's comments, strings and dollar-quoted bodies."""
    out = list(text)
    comments: dict[int, str] = {}
    i, n, line = 0, len(text), 1

    def blank(start: int, end: int) -> None:
        for k in range(start, end):
            if text[k] != "\n":
                out[k] = " "

    while i < n:
        ch = text[i]
        if ch == "\n":
            line += 1
            i += 1
        elif text.startswith("--", i):
            end = text.find("\n", i)
            end = n if end < 0 else end
            comments[line] = text[i + 2 : end]
            blank(i, end)
            i = end
        elif ch == "'":
            j = i + 1
            while j < n and not (text[j] == "'" and text[j + 1 : j + 2] != "'"):
                j += 2 if text[j] == "'" else 1
            line += text.count("\n", i, j)
            blank(i + 1, j)
            i = j + 1
        elif ch == "$" and (tag := re.match(r"\$[A-Za-z_]*\$", text[i:])):
            close = text.find(tag.group(0), i + len(tag.group(0)))
            close = n if close < 0 else close
            line += text.count("\n", i, close)
            blank(i + len(tag.group(0)), close)
            i = close + len(tag.group(0))
        else:
            i += 1
    return Scanned("".join(out), comments)


def skip_string(text: str, start: int) -> int:
    """Return the offset after the string literal that opens at `start`."""
    quote, i = text[start], start + 1
    while i < len(text) and text[i] != quote:
        if text[i] == "\\":
            i += 1
        elif text[i] == "\n" and quote != "`":
            break
        i += 1
    return i + 1


def scan_ts(text: str) -> Scanned:
    """Blank a TypeScript file's comments, keeping strings (rules read them)."""
    out = list(text)
    comments: dict[int, str] = {}
    i, n = 0, len(text)
    while i < n:
        if text[i] in "'\"`":
            i = skip_string(text, i)
        elif text.startswith(("//", "/*"), i):
            line = text.count("\n", 0, i) + 1
            terminator = "\n" if text[i + 1] == "/" else "*/"
            end = text.find(terminator, i + 2)
            end = n if end < 0 else end + (0 if terminator == "\n" else 2)
            comments[line] = text[i + 2 : end]
            for k in range(i, end):
                if text[k] != "\n":
                    out[k] = " "
            i = end
        else:
            i += 1
    return Scanned("".join(out), comments)


def enclosing_groups(code: str, pos: int) -> list[tuple[int, int]]:
    """Return the parenthesis groups (open, close) around `pos`, innermost first."""
    groups: list[tuple[int, int]] = []
    depth = 0
    for k in range(pos - 1, -1, -1):
        if code[k] == ")":
            depth += 1
        elif code[k] == "(":
            if depth:
                depth -= 1
            else:
                close, level = k + 1, 0
                for m in range(k, len(code)):
                    level += code[m] == "("
                    level -= code[m] == ")"
                    if level == 0:
                        close = m
                        break
                groups.append((k, close))
    return groups


def derives_date(code: str, end: int) -> bool:
    """Whether the expression ending at `end` is cast to a date or put in a zone."""
    return any(p.match(code, end) for p in (DATE_CAST, ZONE))


def now_makes_a_date(code: str, match: re.Match[str]) -> bool:
    """Whether NOW() at `match` is cast, zoned or fed to a date function."""
    pos, end = match.start(), match.end()
    if derives_date(code, end):
        return True
    for open_at, close_at in enclosing_groups(code, pos):
        name = re.search(r"([A-Za-z_]\w*)\s*$", code[:open_at])
        if name and name.group(1).lower() in DATE_FUNCTIONS:
            return True
        if (
            name
            and name.group(1).lower() == "cast"
            and CAST_AS_DATE.search(code[end:close_at])
        ):
            return True
        if derives_date(code, close_at + 1):
            return True
    return False


# Tables whose list the api orders by one column with no tie-break (ds-api's
# `ORDER BY gm.joined_at`; `ORDER BY <last use> DESC, jt.created_at DESC`): rows
# inserted together with the same value there come back in whatever order the
# plan gives (DS-991). Value: the ordered column, and the column whose rows are
# listed together (a group's members, a user's regular journeys).
ORDERED_COLUMNS = {
    "group_members": ("joined_at", "group_id"),
    "journey_templates": ("created_at", "user_id"),
}
INSERT_VALUES = re.compile(r"\bINSERT\s+INTO\s+(\w+)\s*\(([^)]*)\)\s*VALUES\b", ICASE)


def value_tuples(code: str, start: int) -> list[tuple[int, list[tuple[int, int]]]]:
    """Return each `( ... )` row after `start` as (offset, [(field start, end)])."""
    rows: list[tuple[int, list[tuple[int, int]]]] = []
    depth, row_start, field_start = 0, 0, 0
    fields: list[tuple[int, int]] = []
    for i in range(start, len(code)):
        ch = code[i]
        if ch == "(":
            depth += 1
            if depth == 1:
                row_start, field_start, fields = i, i + 1, []
        elif ch == ")":
            depth -= 1
            if depth == 0:
                fields.append((field_start, i))
                rows.append((row_start, fields))
        elif ch == "," and depth == 1:
            fields.append((field_start, i))
            field_start = i + 1
        elif depth == 0 and not (ch.isspace() or ch == ","):
            break
    return rows


def lint_ties(text: str, scanned: Scanned) -> list[str]:
    """List rows of one INSERT that share the value a list is ordered by."""
    code, lines, found = scanned.code, text.splitlines(), []
    for m in INSERT_VALUES.finditer(code):
        table = m.group(1).lower()
        ordered = ORDERED_COLUMNS.get(table)
        columns = [c.strip().lower() for c in m.group(2).split(",")]
        if ordered is None or not set(ordered) <= set(columns):
            continue
        column, scope = ordered
        index, scope_index = columns.index(column), columns.index(scope)
        seen: set[tuple[str, str]] = set()
        for row_at, fields in value_tuples(code, m.end()):
            if max(index, scope_index) >= len(fields):
                continue
            value, group = (
                " ".join(text[fields[k][0] : fields[k][1]].split())
                for k in (index, scope_index)
            )
            number = scanned.line_of(row_at)
            if (group, value) in seen and not allowance(
                scanned.comments.get(number, "")
            ):
                found.append(
                    f"seed.sql:{number}: {table}.{column} repeats {value}, which the"
                    " api orders by with no tie-break: give each row its own instant"
                    f" (or `-- clock-ok: <reason>`): {lines[number - 1].strip()}"
                )
            seen.add((group, value))
    return found


def lint_seed(text: str) -> list[str]:
    """List the seed's uses of the database's own clock to date a fixture.

    Statement-aware: the check follows parentheses across lines, so a
    `to_char(` on one line and its `NOW()` on the next are caught. An
    allowance is a real `-- clock-ok: <reason>` comment on the line of the
    clock (a string that says it does not count).
    """
    scanned = scan_sql(text)
    code, lines = scanned.code, text.splitlines()
    use = "use pg_temp.e2e_now() or pg_temp.e2e_london_today()"
    hits: list[tuple[int, str]] = [
        (m.start(), f"the database's own clock is the seeding day's, in UTC: {use}")
        for m in SQL_CLOCKS.finditer(code)
    ]
    hits += [
        (m.start(), f"NOW() made a date or put in a zone ignores e2e.now: {use}")
        for m in SQL_NOW.finditer(code)
        if now_makes_a_date(code, m)
    ]
    found: list[str] = []
    for pos, why in sorted(hits):
        number = scanned.line_of(pos)
        if allowance(scanned.comments.get(number, "")):
            continue
        found.append(f"seed.sql:{number}: {why}: {lines[number - 1].strip()}")
    return found + lint_ties(text, scanned)


def lint_spec(name: str, text: str) -> list[str]:
    """List a spec's date arithmetic done by hand (outside e2e/dates.ts)."""
    if Path(name).name in SPEC_EXEMPT:
        return []
    scanned = scan_ts(text)
    lines = text.splitlines()
    found: list[str] = []
    for pattern, why in SPEC_RULES:
        for m in pattern.finditer(scanned.code):
            number = scanned.line_of(m.start())
            if allowance(scanned.comments.get(number, "")):
                continue
            found.append(f"{name}:{number}: {why}: {lines[number - 1].strip()}")
    return sorted(found, key=lambda item: int(item.split(":")[1]))


def lint(seed: Path = SEED, spec_dir: Path = SPEC_DIR) -> list[str]:
    """Lint the seed and every e2e spec and helper."""
    found = lint_seed(seed.read_text())
    for path in sorted(spec_dir.glob("*.ts")):
        found += lint_spec(f"e2e/{path.name}", path.read_text())
    return found


# What the specs ask for by date, at `{at}`: London's date then, and Dublin's.
# tramLeg(0) and (3), journey-repeat's and recently-deleted's days (1 and 2),
# journey-mid-change's tomorrow, ireland.spec.ts's Dublin today, the board.
DATA_SQL = """
WITH t AS (
  SELECT ('{at}'::timestamptz AT TIME ZONE 'Europe/London')::date AS l,
         ('{at}'::timestamptz AT TIME ZONE 'Europe/Dublin')::date AS dub,
         '{at}'::timestamptz AS at
), board AS (
  SELECT count(*) AS n,
         count(*) FILTER (WHERE ((cp.service_date + cp.day_offset)::timestamp
                                 + cp.booked_departure) AT TIME ZONE 'Europe/London'
                                >= t.at - interval '15 minutes') AS ahead
  FROM t, schedule_calling_points_full cp
  WHERE cp.tiploc = 'E2EBRDA' AND cp.uid LIKE 'E2EBD%'
)
SELECT json_build_object(
  'london', (SELECT l FROM t),
  'metrolink_today', EXISTS (SELECT 1 FROM transit_service_days d, t
    WHERE d.network = 'metrolink' AND d.service_date = t.l),
  'tfl_today', EXISTS (SELECT 1 FROM transit_service_days d, t
    WHERE d.network = 'tfl' AND d.service_date = t.l),
  'metrolink_plus3', EXISTS (SELECT 1 FROM transit_service_days d, t
    WHERE d.network = 'metrolink' AND d.service_date = t.l + 3),
  'disruption_covers_plus3', (SELECT COALESCE(bool_or(
      (v ->> 'start')::timestamptz <= ((t.l + 3)::timestamp + time '07:02') AT TIME ZONE 'Europe/London'
      AND (v ->> 'end')::timestamptz >= ((t.l + 3)::timestamp + time '07:27') AT TIME ZONE 'Europe/London'), FALSE)
    FROM t, transit_situations s, jsonb_array_elements(s.validity) v
    WHERE s.network = 'metrolink' AND s.situation_id = 'E2E-S3'),
  'a102_trains', (SELECT count(*) FROM t, island_of_ireland_trains a
    WHERE a.train_code = 'A102' AND a.train_date = t.dub),
  'a102_calls', (SELECT count(*) FROM t, island_of_ireland_train_calls a
    WHERE a.train_code = 'A102' AND a.train_date = t.dub),
  'mj', (SELECT json_object_agg(n, (SELECT count(DISTINCT cp.uid) FROM schedule_calling_points_full cp
      WHERE cp.uid LIKE 'E2EMJ_' AND cp.service_date = t.l + n)) FROM t, generate_series(1, 2) n),
  'rp', (SELECT json_object_agg(n, (SELECT count(DISTINCT s.uid) FROM schedule_services s
      WHERE s.uid LIKE 'E2ERP_' AND s.service_date = t.l + n)) FROM t, generate_series(1, 2) n),
  'rp_departures', (SELECT json_object_agg(n, (SELECT count(*) FROM schedule_destination_departures s
      WHERE s.train_uid LIKE 'E2ERP_' AND s.service_date = t.l + n)) FROM t, generate_series(1, 2) n),
  'midnightfield', (SELECT count(DISTINCT cp.uid) FROM t, schedule_calling_points_full cp
    WHERE cp.tiploc = 'E2EMIDA' AND cp.service_date = t.l),
  'on_timetable', (SELECT COALESCE(json_agg(DISTINCT s.origin_crs), '[]'::json)
    FROM t, schedule_destination_departures s
    WHERE s.service_date = t.l AND s.can_board IS DISTINCT FROM FALSE
      AND s.origin_crs IN ('ZBD', 'ZQP', 'ZQX', 'ZQY', 'ZQM', 'ZQU', 'ZQB')),
  'boardfield', (SELECT row_to_json(board) FROM board)
)
"""  # noqa: E501
EXPECTED_A102_CALLS = 2
EXPECTED_MJ = 3
EXPECTED_RP = 4
EXPECTED_BOARD = 9
EXPECTED_MIDNIGHT = 3
# Boardfield, Quayside's three and the three stops that aren't rail stations.
EXPECTED_ON_TIMETABLE = frozenset({"ZBD", "ZQP", "ZQX", "ZQY", "ZQM", "ZQU", "ZQB"})
DAYS_ON = ("1", "2")


@dataclass(frozen=True)
class DataFacts:
    """What the dated fixtures look like at one instant (DATA_SQL's JSON)."""

    london: str
    metrolink_today: bool
    tfl_today: bool
    metrolink_plus3: bool
    disruption_covers_plus3: bool
    a102_trains: int
    a102_calls: int
    mj: dict[str, int]
    rp: dict[str, int]
    rp_departures: dict[str, int]
    midnightfield: int
    on_timetable: frozenset[str]
    board_rows: int
    board_ahead: int


def parse_data(raw: str) -> DataFacts:
    """Read DATA_SQL's JSON."""
    data = json.loads(raw)
    board = data["boardfield"]
    return DataFacts(
        london=str(data["london"]),
        metrolink_today=bool(data["metrolink_today"]),
        tfl_today=bool(data["tfl_today"]),
        metrolink_plus3=bool(data["metrolink_plus3"]),
        disruption_covers_plus3=bool(data["disruption_covers_plus3"]),
        a102_trains=int(data["a102_trains"]),
        a102_calls=int(data["a102_calls"]),
        mj={str(k): int(v) for k, v in data["mj"].items()},
        rp={str(k): int(v) for k, v in data["rp"].items()},
        rp_departures={str(k): int(v) for k, v in data["rp_departures"].items()},
        midnightfield=int(data["midnightfield"]),
        on_timetable=frozenset(str(crs) for crs in data["on_timetable"]),
        board_rows=int(board["n"]),
        board_ahead=int(board["ahead"]),
    )


def day_problems(facts: DataFacts) -> list[str]:
    """List the missing service days, Irish train and trains two days on."""
    london = facts.london
    found: list[str] = []
    if not facts.metrolink_today:
        found.append(f"Metrolink's service day is missing for London's {london}")
    if not facts.tfl_today:
        found.append(f"TfL's service day is missing for London's {london}")
    if not facts.disruption_covers_plus3:
        found.append(
            f"the Metrolink disruption (E2E-S3) misses London's {london} + 3 days"
        )
    if facts.metrolink_plus3:
        found.append(
            f"Metrolink has service on {london} + 3 days: "
            "journey-timetabled-leg.spec.ts expects none"
        )
    if facts.a102_trains != 1 or facts.a102_calls != EXPECTED_A102_CALLS:
        found.append(f"A102 is not seeded for Dublin's {london} (ireland.spec.ts)")
    for n in DAYS_ON:
        if facts.mj.get(n) != EXPECTED_MJ:
            found.append(f"E2EMJ1-3 are not all timetabled on London's {london} + {n}")
        if facts.rp.get(n) != EXPECTED_RP or facts.rp_departures.get(n) != EXPECTED_RP:
            found.append(f"E2ERP1-4 are not all published on London's {london} + {n}")
    return found


def data_problems(facts: DataFacts, *, board: bool) -> list[str]:
    """List the fixtures the specs ask for by date that `facts` lacks.

    `board`: also check Boardfield, whose rows are only meant to last a suite.
    """
    found = day_problems(facts)
    if facts.midnightfield != EXPECTED_MIDNIGHT:
        found.append(f"Midnightfield's three departures are missing on {facts.london}")
    missing = sorted(EXPECTED_ON_TIMETABLE - facts.on_timetable)
    if missing:
        found.append(
            f"{', '.join(missing)} not on the timetable for London's {facts.london}"
        )
    if board and (
        facts.board_rows != EXPECTED_BOARD or facts.board_ahead != EXPECTED_BOARD
    ):
        found.append(
            f"Boardfield has {facts.board_ahead} of {facts.board_rows} departures "
            f"still ahead (want {EXPECTED_BOARD})"
        )
    return found


# Ties on the keys the api orders a list by with no id tie-break (DS-991): two
# rows with the same key come back in whatever order the plan gives. Each
# SELECT yields one line per tie. Keys, with where the api sorts by them:
#   group_members (group_id, joined_at)   ds-api data/groups.rs:511
#     `ORDER BY gm.joined_at`
#   journey_templates (user_id, last use, created_at)   data/journey_templates.rs:713
#     `ORDER BY GREATEST(jt.created_at, MAX(a journey of its created_at)) DESC,
#     jt.created_at DESC`; the frontend's pair card reads the same created_at
#   groups (created_at), per user that is a member   data/groups.rs:163
#     `ORDER BY g.created_at` over the user's groups
# To add one: read the api's ORDER BY, and if it has no unique last key add a
# SELECT here keyed on everything it sorts by, plus the grouping the list is
# scoped to (a group's members, a user's templates), and a case in the tests.
TIES_SQL = """
SELECT 'group_members: group ' || group_id || ' has ' || count(*)
       || ' members joined at ' || joined_at
FROM group_members GROUP BY group_id, joined_at HAVING count(*) > 1
UNION ALL
SELECT 'journey_templates: user ' || user_id || ' has ' || count(*)
       || ' templates last used at ' || last_used || ' created at ' || created_at
FROM (
  SELECT jt.user_id, jt.created_at,
         GREATEST(jt.created_at, (SELECT MAX(j.created_at) FROM journeys j
                                  WHERE j.source_template_id = jt.id)) AS last_used
  FROM journey_templates jt
) t GROUP BY user_id, last_used, created_at HAVING count(*) > 1
UNION ALL
SELECT 'groups: user ' || user_id || ' is in ' || count(*)
       || ' groups created at ' || created_at
FROM (
  SELECT DISTINCT gm.user_id, g.id, g.created_at
  FROM group_members gm JOIN groups g ON g.id = gm.group_id
) u GROUP BY user_id, created_at HAVING count(*) > 1
"""


def tie_problems(output: str) -> list[str]:
    """Return the ties TIES_SQL found, one per line of its output."""
    return [
        f"the api lists these by a key they share, so their order is the plan's: {line}"
        for line in output.splitlines()
        if line.strip()
    ]


def psql(
    args: Sequence[str], *, database: str, env: dict[str, str] | None = None
) -> str:
    """Run psql against `database` and return its output; exit on failure."""
    result = subprocess.run(  # noqa: S603  # fixed arguments, no shell
        ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-q", "-At", "-d", database, *args],  # noqa: S607
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, **(env or {})},
    )
    if result.returncode != 0:
        msg = f"psql failed: {result.stderr.strip()}"
        raise SystemExit(msg)
    return result.stdout.strip()


def check_clock(template: str, clock: str) -> list[str]:
    """Seed a clone of `template` at `clock` and list what the spec would trip on."""
    name = "seedclock_" + "".join(ch for ch in clock if ch.isdigit())
    psql(["-c", f'DROP DATABASE IF EXISTS "{name}"'], database="postgres")
    psql(["-c", f'CREATE DATABASE "{name}" TEMPLATE "{template}"'], database="postgres")
    try:
        psql(
            ["-o", os.devnull, "-f", str(SEED)],
            database=name,
            env={"PGOPTIONS": f"-c e2e.now={clock}"},
        )
        seeded = datetime.fromisoformat(clock)
        failures: list[str] = [
            f"{clock}: {item}"
            for item in tie_problems(psql(["-c", TIES_SQL], database=name))
        ]
        for minutes in RUN_AFTER_MINUTES:
            at = (seeded + timedelta(minutes=minutes)).isoformat()
            facts = parse_facts(psql(["-c", FACTS_SQL.format(at=at)], database=name))
            failures += [f"{clock} +{minutes}m: {item}" for item in problems(facts)]
        for minutes in DATA_PROBE_MINUTES:
            at = (seeded + timedelta(minutes=minutes)).isoformat()
            data = parse_data(psql(["-c", DATA_SQL.format(at=at)], database=name))
            failures += [
                f"{clock} +{minutes}m: {item}"
                for item in data_problems(data, board=minutes in BOARD_PROBE_MINUTES)
            ]
        return failures
    finally:
        psql(["-c", f'DROP DATABASE IF EXISTS "{name}"'], database="postgres")


def main(argv: Sequence[str] | None = None) -> int:
    """Check every clock; 1 when any leaves the spec unable to pass."""
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--template",
        help="a migrated database to clone per clock (not with --lint-only)",
    )
    parser.add_argument(
        "--lint-only",
        action="store_true",
        help="only the static lint of the seed and the specs: no database",
    )
    parser.add_argument(
        "--clock",
        action="append",
        help="seed at this UTC instant (repeatable); default: a set",
    )
    args = parser.parse_args(argv)
    failures: list[str] = lint()
    print(f"lint: {'ok' if not failures else 'FAIL'}")
    if args.lint_only:
        for failure in failures:
            print(f"  {failure}", file=sys.stderr)
        return 1 if failures else 0
    if not args.template:
        parser.error("--template is required without --lint-only")
    for clock in args.clock or (*CLOCKS, *EXTRA_CLOCKS):
        found = check_clock(args.template, clock)
        print(f"{clock}: {'ok' if not found else 'FAIL'}")
        failures += found
    for failure in failures:
        print(f"  {failure}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
