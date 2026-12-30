"""Tests for scripts/check-e2e-seed-clock.py's rule (no database)."""

import importlib.util
import sys
import unittest
from pathlib import Path
from types import ModuleType

SCRIPT = Path(__file__).resolve().parents[1] / "check-e2e-seed-clock.py"


def load() -> ModuleType:
    """Import scripts/check-e2e-seed-clock.py."""
    spec = importlib.util.spec_from_file_location("check_e2e_seed_clock", SCRIPT)
    if spec is None or spec.loader is None:
        msg = f"cannot load {SCRIPT}"
        raise ImportError(msg)
    module = importlib.util.module_from_spec(spec)
    sys.modules["check_e2e_seed_clock"] = module
    spec.loader.exec_module(module)
    return module


clock = load()


def facts(minute: int, trains: dict[str, tuple[str, float]]) -> object:
    """Facts at `minute` of the leg's date, window open and leg arrived."""
    return clock.Facts(
        minute_of_leg_date=minute,
        window_open=True,
        leg_arrived=True,
        leg_date="2026-11-18",
        trains=trains,
    )


class ProblemsTest(unittest.TestCase):
    """The rule the seed's fixtures are checked against."""

    def test_trains_on_the_legs_date_after_the_clock_pass(self) -> None:
        """Trains on the legs date after the clock pass."""
        both = {"E2EMS2": ("2026-11-18", 1660.0), "E2EMS3": ("2026-11-18", 1720.0)}
        self.assertEqual(clock.problems(facts(1427, both)), [])

    def test_the_next_date_is_not_searched_before_the_evening(self) -> None:
        """The next date is not searched before 20:00."""
        # A train on the next date at 19:59 on the leg's date: not looked at.
        next_date = {"E2EMS2": ("2026-11-19", 20.0), "E2EMS3": ("2026-11-19", 80.0)}
        found = clock.problems(facts(1199, next_date))
        self.assertEqual(len(found), 2)
        self.assertIn("not on a searched date", found[0])

    def test_the_next_date_is_searched_from_20_00(self) -> None:
        """The next date is searched from 20:00 and past midnight."""
        next_date = {"E2EMS2": ("2026-11-19", 20.0), "E2EMS3": ("2026-11-19", 80.0)}
        self.assertEqual(clock.problems(facts(1200, next_date)), [])
        self.assertEqual(clock.problems(facts(1450, next_date)), [])

    def test_a_train_that_has_left_is_reported(self) -> None:
        """A train that has left is reported."""
        gone = {"E2EMS2": ("2026-11-18", 600.0), "E2EMS3": ("2026-11-18", 1720.0)}
        self.assertEqual(clock.problems(facts(500, gone)), [])
        self.assertEqual(clock.problems(facts(700, gone)), ["E2EMS2 has already left"])

    def test_a_missing_train_a_closed_window_and_an_unarrived_leg_are_reported(
        self,
    ) -> None:
        """A missing train a closed window and an unarrived leg are reported."""
        shut = clock.Facts(
            minute_of_leg_date=100,
            window_open=False,
            leg_arrived=False,
            leg_date="2026-11-18",
            trains={"E2EMS2": ("2026-11-18", 400.0)},
        )
        self.assertEqual(
            clock.problems(shut),
            [
                "the miss window is closed",
                "the leg has not arrived",
                "E2EMS3 is not in the timetable",
            ],
        )

    def test_parse_facts_reads_the_database_json(self) -> None:
        """Parse facts reads the database json."""
        raw = (
            '{"minute_of_leg_date": 1427, "window_open": true, "leg_arrived": true,'
            ' "leg_date": "2026-11-18",'
            ' "trains": {"E2EMS2": {"date": "2026-11-18", "minute": 1660.0}}}'
        )
        parsed = clock.parse_facts(raw)
        self.assertEqual(parsed.trains, {"E2EMS2": ("2026-11-18", 1660.0)})
        self.assertEqual(parsed.minute_of_leg_date, 1427)


class LintSeedTest(unittest.TestCase):
    """The static lint of the seed: no fixture dated by the database's own clock."""

    def test_the_database_clocks_are_rejected(self) -> None:
        """CURRENT_DATE and friends are flagged."""
        for line in (
            "('tfl', 'e2e-v1', 's1', CURRENT_DATE)",
            "SELECT CURRENT_TIMESTAMP;",
            "SELECT LOCALTIMESTAMP;",
            "SELECT clock_timestamp();",
            "SELECT statement_timestamp();",
            "SELECT transaction_timestamp();",
        ):
            with self.subTest(line=line):
                self.assertEqual(len(clock.lint_seed(line)), 1, line)

    def test_now_made_a_date_or_zoned_is_rejected(self) -> None:
        """NOW() cast to a date, zoned or given to a date function is flagged."""
        for line in (
            "SELECT NOW()::date;",
            "SELECT (NOW() AT TIME ZONE 'Europe/London')::date;",
            "SELECT NOW() AT TIME ZONE 'Europe/Dublin';",
            "SELECT NOW() AT TIME ZONE 'America/New_York';",
            "SELECT (NOW() + interval '1 day')::date;",
            "SELECT (NOW() + interval '5 days') AT TIME ZONE 'UTC';",
            "SELECT date(NOW());",
            "SELECT NOW()::timestamp::date;",
            "SELECT CAST(NOW() AS date);",
            "SELECT date_trunc('day', NOW());",
            "SELECT to_char(NOW() + interval '1 day', 'YYYY-MM-DD');",
            "SELECT EXTRACT(dow FROM NOW());",
        ):
            with self.subTest(line=line):
                self.assertEqual(len(clock.lint_seed(line)), 1, line)

    def test_a_statement_across_lines_is_followed(self) -> None:
        """A to_char( on one line and NOW() on the next is flagged, at NOW()'s line."""
        text = "SELECT to_char(\n  NOW() + interval '1 day',\n  'YYYY-MM-DD'\n);"
        found = clock.lint_seed(text)
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0].startswith("seed.sql:2:"), found)
        zoned = "SELECT (NOW()\n  + interval '1 day')\n  AT TIME ZONE 'UTC';"
        self.assertEqual(len(clock.lint_seed(zoned)), 1)

    def test_instants_and_the_helpers_pass(self) -> None:
        """Instants, the e2e helpers, strings and comments pass."""
        for line in (
            "VALUES (NOW(), NOW() + INTERVAL '14 days', NOW() - INTERVAL '2 days');",
            "SELECT COALESCE(NULLIF(current_setting('e2e.now', TRUE), ''), NOW());",
            "SELECT pg_temp.e2e_london_today() + 1;",
            "SELECT pg_temp.e2e_now() AT TIME ZONE 'UTC';",
            "SELECT (pg_temp.e2e_now() + interval '1 day')::date;",
            "-- CURRENT_DATE is UTC",
            "SELECT 'NOW()::date and CURRENT_DATE';",
            "SELECT $$ CURRENT_DATE $$;",
        ):
            with self.subTest(line=line):
                self.assertEqual(clock.lint_seed(line), [], line)

    def test_a_clock_ok_comment_allows_a_line_with_its_reason(self) -> None:
        """A `-- clock-ok: reason` comment allows a line."""
        ok = "SELECT CURRENT_DATE; -- clock-ok: a date no spec reads"
        self.assertEqual(clock.lint_seed(ok), [])

    def test_an_allowance_needs_a_real_comment_and_a_reason(self) -> None:
        """A string, an empty or a one-word reason is not an allowance."""
        for line in (
            "SELECT CURRENT_DATE, '-- clock-ok: a date no spec reads';",
            "SELECT CURRENT_DATE; -- clock-ok:",
            "SELECT CURRENT_DATE; -- clock-ok: x",
            "SELECT CURRENT_DATE; -- clock-ok: ......",
            "SELECT CURRENT_DATE; -- clock-ok: 1234567890",
        ):
            with self.subTest(line=line):
                self.assertEqual(len(clock.lint_seed(line)), 1, line)

    def test_the_line_number_is_reported(self) -> None:
        """The report names the line."""
        found = clock.lint_seed("SELECT 1;\nSELECT CURRENT_DATE;")
        self.assertTrue(found[0].startswith("seed.sql:2:"))

    def test_the_comment_marker_inside_a_string_is_not_a_comment(self) -> None:
        """A `--` inside quotes does not hide the rest of the line."""
        self.assertEqual(len(clock.lint_seed("SELECT '--', CURRENT_DATE;")), 1)


class LintSpecTest(unittest.TestCase):
    """The static lint of the specs: dates come from e2e/dates.ts."""

    def test_hand_rolled_dates_are_rejected(self) -> None:
        """UTC dates, 24-hour steps, setDate, locales and formatters are flagged."""
        for line in (
            "new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);",
            "new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);",
            "new Date().toISOString().slice(0, 10);",
            "new Date().toISOString().split('T')[0];",
            "new Date(Date.now() + offsetDays * 24 * 3600 * 1000);",
            "new Date(Date.now() + DAY);",
            "new Date(Date.now() + 3 * DAY_MS);",
            "new Date(Date.now() + days * ONE_DAY);",
            "d.setDate(d.getDate() + 1);",
            "d.toLocaleDateString('en-GB');",
            "d.toLocaleString('sv-SE');",
            "new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' });",
            "new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' });",
        ):
            with self.subTest(line=line):
                self.assertTrue(clock.lint_spec("e2e/x.spec.ts", line), line)

    def test_a_statement_across_lines_is_followed(self) -> None:
        """A chain broken over lines is flagged at the line it starts on."""
        text = "const d = new Date()\n  .toISOString()\n  .slice(0, 10);"
        self.assertEqual(len(clock.lint_spec("e2e/x.spec.ts", text)), 1)

    def test_instants_and_the_helpers_pass(self) -> None:
        """Minute offsets, the shared helper and comments pass."""
        for line in (
            "new Date(Date.now() + m * 60_000).toISOString();",
            "new Date(Date.now() + minutes * 60_000);",
            "const tomorrow = londonDate(1);",
            "// new Date(Date.now() + 24 * 3600 * 1000)",
            "/* new Date().toISOString().slice(0, 10) */",
            "new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London' });",
            "new Date(Date.now() + 7 * 24 * 3600 * 1000); // clock-ok: an instant",
        ):
            with self.subTest(line=line):
                self.assertEqual(clock.lint_spec("e2e/x.spec.ts", line), [], line)

    def test_a_url_does_not_hide_the_rest_of_the_line(self) -> None:
        """A `//` inside a string is not a comment."""
        line = "const u = 'http://x'; new Date().toISOString().slice(0, 10);"
        self.assertEqual(len(clock.lint_spec("e2e/x.spec.ts", line)), 1)
        template = "const u = `http://x/${a}`; new Date().toISOString().slice(0, 10);"
        self.assertEqual(len(clock.lint_spec("e2e/x.spec.ts", template)), 1)

    def test_an_allowance_needs_a_real_comment_and_a_reason(self) -> None:
        """A string, an empty or a short reason is not an allowance."""
        bad = "new Date().toISOString().slice(0, 10);"
        for line in (
            f"{bad} const s = '// clock-ok: an instant, not a date';",
            f"{bad} // clock-ok:",
            f"{bad} // clock-ok: x",
            f"{bad} // clock-ok: ------",
        ):
            with self.subTest(line=line):
                self.assertEqual(len(clock.lint_spec("e2e/x.spec.ts", line)), 1, line)

    def test_the_shared_helper_may_do_the_arithmetic(self) -> None:
        """e2e/dates.ts is exempt."""
        line = "new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)"
        self.assertEqual(clock.lint_spec("e2e/dates.ts", line), [])
        self.assertTrue(clock.lint_spec("e2e/other.ts", line))

    def test_the_repository_is_clean(self) -> None:
        """The checked-in seed and specs pass the lint."""
        self.assertEqual(clock.lint(), [])


def data(**changes: object) -> object:
    """Facts a correctly seeded database gives at one instant."""
    base: dict[str, object] = {
        "london": "2026-12-18",
        "metrolink_today": True,
        "tfl_today": True,
        "metrolink_plus3": False,
        "disruption_covers_plus3": True,
        "a102_trains": 1,
        "a102_calls": 2,
        "mj": {"1": 3, "2": 3},
        "rp": {"1": 4, "2": 4},
        "rp_departures": {"1": 4, "2": 4},
        "midnightfield": 3,
        "on_timetable": clock.EXPECTED_ON_TIMETABLE,
        "board_rows": 9,
        "board_ahead": 9,
    }
    return clock.DataFacts(**{**base, **changes})


class DataProblemsTest(unittest.TestCase):
    """The fixtures the specs ask for by date, at a probe instant."""

    def test_a_complete_seed_has_no_problems(self) -> None:
        """A complete seed passes."""
        self.assertEqual(clock.data_problems(data(), board=True), [])

    def test_a_missing_service_day_is_reported(self) -> None:
        """A missing service day is named with the date."""
        found = clock.data_problems(data(metrolink_today=False), board=False)
        self.assertEqual(
            found, ["Metrolink's service day is missing for London's 2026-12-18"]
        )

    def test_service_three_days_on_is_reported(self) -> None:
        """The spec expects no service three days on."""
        found = clock.data_problems(data(metrolink_plus3=True), board=False)
        self.assertIn("expects none", found[0])

    def test_the_database_json_is_read(self) -> None:
        """parse_data reads DATA_SQL's JSON."""
        raw = (
            '{"london": "2026-12-18", "metrolink_today": true, "tfl_today": true,'
            ' "metrolink_plus3": false, "disruption_covers_plus3": true,'
            ' "a102_trains": 1, "a102_calls": 2, "mj": {"1": 3, "2": 3},'
            ' "rp": {"1": 4, "2": 4}, "rp_departures": {"1": 4, "2": 4},'
            ' "midnightfield": 3,'
            ' "on_timetable": ["ZBD", "ZQB", "ZQM", "ZQP", "ZQU", "ZQX", "ZQY"],'
            ' "boardfield": {"n": 9, "ahead": 9}}'
        )
        self.assertEqual(clock.parse_data(raw), data())

    def test_a_missing_a102_day_is_reported(self) -> None:
        """A102 must exist for Dublin's date."""
        found = clock.data_problems(data(a102_trains=0, a102_calls=0), board=False)
        self.assertEqual(len(found), 1)
        self.assertIn("A102", found[0])

    def test_a_train_day_that_is_missing_is_reported(self) -> None:
        """E2EMJ and E2ERP must exist two days on."""
        found = clock.data_problems(
            data(mj={"1": 3, "2": 0}, rp={"1": 4, "2": 3}), board=False
        )
        self.assertEqual(len(found), 2)

    def test_a_station_off_the_days_timetable_is_reported(self) -> None:
        """A board station needs a train on the day's timetable (DS-1297)."""
        some = clock.EXPECTED_ON_TIMETABLE - {"ZBD", "ZQM"}
        found = clock.data_problems(data(on_timetable=some), board=False)
        self.assertEqual(
            found, ["ZBD, ZQM not on the timetable for London's 2026-12-18"]
        )

    def test_the_board_is_only_checked_when_asked(self) -> None:
        """Boardfield is only held for a suite's minutes."""
        late = data(board_ahead=0)
        self.assertEqual(clock.data_problems(late, board=False), [])
        self.assertEqual(len(clock.data_problems(late, board=True)), 1)

    def test_the_extra_clocks_straddle_midnight_and_the_bst_hour(self) -> None:
        """The extra clocks include a seeding seconds before midnight."""
        self.assertIn("2026-12-17T23:59:52Z", clock.EXTRA_CLOCKS)
        self.assertIn("2026-07-14T23:20:00Z", clock.EXTRA_CLOCKS)


class TieLintTest(unittest.TestCase):
    """Rows of one INSERT may not share the value a list is ordered by (DS-991)."""

    MEMBERS = (
        "INSERT INTO group_members (group_id, user_id, role, joined_at)\nVALUES\n"
        "  ('g', 'a', 'owner', {first}),\n  ('g', 'b', 'member', {second})\n"
        "ON CONFLICT DO NOTHING;"
    )

    def members(self, first: str, second: str) -> str:
        """Return a group_members insert with the two joined_at expressions."""
        return self.MEMBERS.format(first=first, second=second)

    def test_repeated_instants_are_flagged(self) -> None:
        """Identical NOW() or e2e_now() joined_at values are flagged."""
        for value in ("NOW()", "pg_temp.e2e_now()", "NOW()  -  INTERVAL '1 minute'"):
            with self.subTest(value=value):
                found = clock.lint_seed(self.members(value, value))
                self.assertEqual(len(found), 1, found)
                self.assertTrue(found[0].startswith("seed.sql:4:"), found)

    def test_the_same_instant_in_different_groups_or_users_passes(self) -> None:
        """Only rows listed together tie: another group's member is not one."""
        text = (
            "INSERT INTO group_members (group_id, user_id, role, joined_at)\nVALUES\n"
            "  ('g1', 'a', 'owner', NOW()),\n  ('g2', 'b', 'owner', NOW());"
        )
        self.assertEqual(clock.lint_seed(text), [])

    def test_distinct_instants_pass(self) -> None:
        """Different offsets are fine."""
        text = self.members(
            "pg_temp.e2e_now() - INTERVAL '1 minute'",
            "pg_temp.e2e_now() - INTERVAL '2 minutes'",
        )
        self.assertEqual(clock.lint_seed(text), [])

    def test_repeated_literals_in_templates_are_flagged(self) -> None:
        """Two journey_templates rows with the same created_at are flagged."""
        text = (
            "INSERT INTO journey_templates (id, user_id, created_at, updated_at)\n"
            "VALUES\n  (1, 'u', '2026-09-01T08:00:00Z', NOW()),\n"
            "  (2, 'u', '2026-09-01T08:00:00Z', NOW());"
        )
        self.assertEqual(len(clock.lint_seed(text)), 1)
        later = text.replace("08:00:00Z', NOW());", "08:01:00Z', NOW());")
        self.assertEqual(clock.lint_seed(later), [])

    def test_other_columns_and_tables_are_not_checked(self) -> None:
        """Repeated updated_at, or a table nothing orders this way, passes."""
        same = (
            "INSERT INTO journey_templates (id, created_at, updated_at)\n"
            "VALUES (1, '2026-09-01T08:00:00Z', NOW()),\n"
            "  (2, '2026-09-02T08:00:00Z', NOW());"
        )
        self.assertEqual(clock.lint_seed(same), [])
        other = "INSERT INTO groups (id, created_at) VALUES ('a', NOW()), ('b', NOW());"
        self.assertEqual(clock.lint_seed(other), [])

    def test_a_clock_ok_comment_allows_a_repeat(self) -> None:
        """An allowance with a reason on the row's line passes."""
        text = self.members("NOW()", "NOW()").replace(
            "'member', NOW())",
            "'member', NOW()) -- clock-ok: the list is sorted by name",
        )
        self.assertEqual(clock.lint_seed(text), [])

    def test_the_seed_itself_is_clean(self) -> None:
        """The committed seed has no repeated ordering instants."""
        self.assertEqual(clock.lint_seed(clock.SEED.read_text()), [])


class TieDataTest(unittest.TestCase):
    """The data-level check for ties on the keys the api orders by (DS-991)."""

    def test_no_output_is_no_tie(self) -> None:
        """Distinct keys leave TIES_SQL with nothing to report."""
        self.assertEqual(clock.tie_problems(""), [])
        self.assertEqual(clock.tie_problems("\n  \n"), [])

    def test_each_tie_fails_with_its_description(self) -> None:
        """A line per tie, each carried into the message."""
        line = "group_members: group g has 2 members joined at 2026-12-18 10:00:00+00"
        found = clock.tie_problems(
            line + "\ngroups: user u is in 2 groups created at x"
        )
        self.assertEqual(len(found), 2)
        self.assertIn(line, found[0])
        self.assertIn("plan's", found[0])

    def test_the_query_covers_each_ordered_key(self) -> None:
        """The query reads the keys the api sorts by."""
        for fragment in (
            "FROM group_members GROUP BY group_id, joined_at",
            "journey_templates",
            "source_template_id",
            "GREATEST(",
            "JOIN groups g ON g.id = gm.group_id",
            "HAVING count(*) > 1",
        ):
            with self.subTest(fragment=fragment):
                self.assertIn(fragment, clock.TIES_SQL)


if __name__ == "__main__":
    unittest.main()
