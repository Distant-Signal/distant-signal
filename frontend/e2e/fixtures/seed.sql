
-- ===========================================================================
-- Fixture seed data for the `frontend-e2e` CI job (.github/workflows/ci.yml)
-- and for the local dev screenshot-sweep job it was originally written for
-- (`.devdata/gen_seed.py`, not itself tracked in this repo). Every row here
-- backs one of the `E2E_*` env vars the specs in frontend/e2e/ read -- see
-- accessibility.spec.ts's own "Fixtures" comment for the full rationale on
-- each var.
--
-- Applied via `psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f frontend/e2e/fixtures/seed.sql` after
-- `sqlx migrate run` and before the `api` binary starts.
--
-- Idempotent (ON CONFLICT DO NOTHING/DO UPDATE throughout) so re-running it
-- against an already-seeded database is safe, EXCEPT for the two
-- `train_subscriptions` rows (see the unresolved one's own comment below for
-- why their insert order matters and why that one is not idempotent).
--
-- Dates: `2026-09-17` is hardcoded into `trains.service_date` and a few
-- `validity`/`validity_periods` JSONB payloads below. Checked against
-- `crates/api`'s actual staleness logic (`journey::may_have_arrived`,
-- crates/api/src/data/journey.rs) before committing to a fixed date rather
-- than a computed one: a service_date/ETA that far in the past relative to
-- real wall-clock `NOW()` makes `may_have_arrived` return `true`, which only
-- changes the train's rendered copy to past tense (commit 630c00a4, "stale
-- ETA under 'may have arrived' now reads past-tense") -- it does not 404,
-- error, or drop any content the accessibility/layout specs assert on.
-- `get_by_uid_and_date` (crates/api/src/routes/train.rs) also has no
-- age-based rejection of its own; it reads whatever the `trains` row says
-- regardless of how old `service_date` is. Kept as a fixed date (less
-- invasive than templating every JSONB blob with a computed one) on the
-- judgement that this suite only checks rendering/accessibility, never "is
-- this today".
-- ===========================================================================

-- ===========================================================================
-- The clock the dated fixtures read: the database's, unless the session sets
-- `e2e.now` (PGOPTIONS='-c e2e.now=2026-11-18T23:40:00Z'), which
-- scripts/check-e2e-seed-clock.py does to seed as if at any hour. The specs
-- ask for London's (or Dublin's) date when they run, so a fixture dated by
-- day is keyed to those, never to the database's CURRENT_DATE (UTC), and
-- scripts/check-e2e-seed-clock.py rejects CURRENT_DATE and the like here
-- unless the line says `-- clock-ok: <reason>`.
-- ===========================================================================
CREATE FUNCTION pg_temp.e2e_now() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('e2e.now', TRUE), '')::timestamptz, NOW())
$$;

-- London's and Dublin's date at the seeding clock.
CREATE FUNCTION pg_temp.e2e_london_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (pg_temp.e2e_now() AT TIME ZONE 'Europe/London')::date
$$;
CREATE FUNCTION pg_temp.e2e_dublin_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (pg_temp.e2e_now() AT TIME ZONE 'Europe/Dublin')::date
$$;

-- ---------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------
-- Neither user carries any group: `/chat` mounts `ChatPanel` for every
-- logged-in user (no access group since 2026-10-14), which chat.spec.ts's
-- logged-in cases rely on.
INSERT INTO users (id, name, username, groups, created_at, last_login_at)
VALUES
  ('fixture-owner', 'Ada Fixture', 'ada-fixture', '{}', NOW(), NOW()),
  ('fixture-member', 'Rider Fixture', 'rider-fixture', '{}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

-- fixture-owner has chosen England and Wales's bank holidays (regular
-- journeys phase 5), so the regular journey form shows its "Change" line,
-- not the one-time question, and the visual baselines don't depend on
-- whether an earlier test answered it. e2e/regular-journeys.spec.ts asks
-- the question by answering GET /api/preferences itself.
UPDATE users SET bank_holiday_division = 'england-and-wales' WHERE id = 'fixture-owner';

-- A third user with no journeys, groups, pins or tokens, for the empty-state
-- accessibility scans (e2e/accessibility.spec.ts, EMPTY_USER_SESSION_COOKIE).
-- Nothing else uses it, so no other spec or screenshot changes. Its session
-- stores the SHA-256 hex of the raw token 'fixture-empty-session-token-0123456789abcdef'.
INSERT INTO users (id, name, username, groups, created_at, last_login_at)
VALUES ('fixture-empty', 'Blank Fixture', 'blank-fixture', '{}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO sessions (id, user_id, refresh_token, created_at, expires_at)
VALUES ('2fec45ae28057518b67e48f9f610de5a2cce25a12d904749269d14e100afd249', 'fixture-empty', NULL, NOW(), NOW() + INTERVAL '14 days')
ON CONFLICT (id) DO NOTHING;

-- Session for fixture-owner. Cookie value is the RAW token (E2E_SESSION_COOKIE,
-- set on the browser via Playwright storageState); this row stores its
-- SHA-256 hex digest, per auth::hash_session_token.
INSERT INTO sessions (id, user_id, refresh_token, created_at, expires_at)
VALUES ('e28c7c24cdbfa7cfa61270be2478ba0fd1ff69251db2a127c1777769c6a8c973', 'fixture-owner', NULL, NOW(), NOW() + INTERVAL '14 days')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------
-- An UNRESOLVED train subscription for E2E_TRACKING_ID.
--
-- accessibility.spec.ts's `/train/by-id/[trackingId]` test needs a
-- subscription whose `resolution_status` is NOT 'resolved': a resolved one
-- `redirect()`s to `/train/[uid]/[date]`
-- (frontend/app/train/by-id/[trackingId]/page.tsx), which would make that
-- test silently audit the wrong route instead (it asserts the URL didn't
-- change specifically to catch this).
--
-- This MUST be the first row inserted into train_subscriptions (before the
-- resolved one further down) so it lands on a fresh database with
-- `id = 1`, matching E2E_TRACKING_ID=1 -- there is no other unique key on
-- this table to upsert against by value, so insert-order-on-a-fresh-db is
-- the only lever available. Safe for CI's always-fresh database; re-running
-- this script against an already-seeded one will insert a SECOND unresolved
-- row with a new id rather than updating this one, which is fine for local
-- iteration but is the one non-idempotent step in this file.
INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_scheduled_departure, pin_destination_crs, pin_operator, resolution_status, tracked_at, notifications_enabled)
VALUES ('fixture-owner', '2026-09-17', 'EUS', '2026-09-17T08:15:00Z', 'MAN', 'AW', 'pending', NOW(), TRUE);

-- ---------------------------------------------------------------------
-- Custom line (owned by fixture-owner)
-- ---------------------------------------------------------------------
INSERT INTO custom_lines (id, name, operators, stations, headcode_prefixes, destination_crs_filter, user_id, created_at)
VALUES ('custom-fixture-commute', 'My Fixture Commute', '{GR}', '{KGX,EUS}', '{}', '{}', 'fixture-owner', NOW())
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------
-- Line status + history (catalogue lines: lner-ecml, c2c)
-- ---------------------------------------------------------------------
INSERT INTO line_status (line_id, name, mode_name, operators, statuses, computed_at, source)
VALUES
  ('lner-ecml', 'LNER East Coast Main Line', 'national-rail', '{GR}',
   '[{"severity":9,"reason":"Fixture: signalling problems near Peterborough","validity":{"from_date":"2026-09-17T06:00:00Z","to_date":null,"is_now":true}}]'::jsonb,
   NOW(), 'aggregator'),
  ('c2c', 'c2c (London, Tilbury & Southend line)', 'national-rail', '{CC}',
   '[{"severity":10,"reason":"Good Service","validity":{"from_date":"2026-09-17T00:00:00Z","to_date":null,"is_now":true}}]'::jsonb,
   NOW(), 'aggregator')
ON CONFLICT (line_id) DO UPDATE SET
  statuses = EXCLUDED.statuses, computed_at = EXCLUDED.computed_at;

INSERT INTO line_status_history (line_id, statuses, computed_at)
VALUES
  ('lner-ecml', '[{"severity":9,"reason":"Fixture: signalling problems near Peterborough","validity":{"from_date":"2026-09-17T06:00:00Z","to_date":null,"is_now":true}}]'::jsonb, NOW() - INTERVAL '2 hours'),
  ('lner-ecml', '[{"severity":10,"reason":"Good Service","validity":{"from_date":"2026-09-16T00:00:00Z","to_date":"2026-09-17T06:00:00Z","is_now":false}}]'::jsonb, NOW() - INTERVAL '1 day'),
  -- Past statuses in the three severity groups no current status shows
  -- (severe, planned, informational), so the history page renders a
  -- `StatusBadge` in all five and accessibility.spec.ts's axe sweep checks
  -- every severity pill's contrast in both schemes. History only: the
  -- line's current status, and so every other page, is unchanged.
  ('lner-ecml', '[{"severity":6,"reason":"Fixture: a points failure at Grantham","validity":{"from_date":"2026-09-15T16:00:00Z","to_date":"2026-09-15T19:00:00Z","is_now":false}}]'::jsonb, NOW() - INTERVAL '1 day 3 hours'),
  ('lner-ecml', '[{"severity":4,"reason":"Fixture: engineering work between Peterborough and Grantham","validity":{"from_date":"2026-09-15T00:00:00Z","to_date":"2026-09-15T05:00:00Z","is_now":false}}]'::jsonb, NOW() - INTERVAL '1 day 6 hours'),
  ('lner-ecml', '[{"severity":0,"reason":"Fixture: a special timetable for an event at York","validity":{"from_date":"2026-09-14T18:00:00Z","to_date":"2026-09-14T23:00:00Z","is_now":false}}]'::jsonb, NOW() - INTERVAL '1 day 9 hours');

-- ---------------------------------------------------------------------
-- One TOC, so /operators has a card to search (list-filters.spec.ts)
-- ---------------------------------------------------------------------
-- c2c only: an operator is listed for a `tocs` row with a status row
-- (the c2c line above). Not GR, which the screenshotted line, station,
-- train and incident pages name: a GR row would rename it on most of the
-- visual baselines. No screenshotted page names CC.
INSERT INTO tocs (atoc_code, name, legal_name, atoc_member, station_operator)
VALUES ('CC', 'c2c', 'c2c Limited', TRUE, TRUE)
ON CONFLICT (atoc_code) DO NOTHING;

-- ---------------------------------------------------------------------
-- An empty train population for c2c, so its line page draws "Trains on
-- this line" with its links (list-filters.spec.ts). Yesterday to
-- tomorrow, London time, as the page asks for London's today. Not
-- lner-ecml, whose line page is a visual baseline.
-- ---------------------------------------------------------------------
INSERT INTO schedule_line_population (line_id, service_date, population)
SELECT 'c2c', pg_temp.e2e_london_today() + offset_days, '[]'::jsonb
FROM generate_series(-1, 1) AS offset_days
ON CONFLICT (line_id, service_date) DO NOTHING;

-- ---------------------------------------------------------------------
-- A line with no trains today, next tomorrow (no-trains.spec.ts): Heathrow
-- Express, with an empty timetable yesterday and today, and no train in the
-- planner's either. Tomorrow, so that the screenshots show no date. c2c's own
-- above is as empty, but the planner's has a train, so for it the api says
-- nothing.
--
-- The api only believes a day that has trains on at least half of the lines
-- it knows, so two more run today. A line's trains only count with the api's
-- fingerprint of its stations (ds-core's `derivation_fingerprint`): a change
-- to theirs in ds-core's catalogue needs the same one here.
-- ---------------------------------------------------------------------
INSERT INTO line_status (line_id, name, mode_name, operators, statuses, computed_at, source)
VALUES
  ('heathrow-express', 'Heathrow Express', 'national-rail', '{HX}',
   '[{"severity":10,"reason":"Good Service","validity":{"from_date":"2026-09-17T00:00:00Z","to_date":null,"is_now":true}}]'::jsonb,
   NOW(), 'aggregator')
ON CONFLICT (line_id) DO UPDATE SET
  statuses = EXCLUDED.statuses, computed_at = EXCLUDED.computed_at;

INSERT INTO schedule_line_population (line_id, service_date, population)
SELECT line_id, pg_temp.e2e_london_today() + offset_days, '[]'::jsonb
FROM (VALUES ('heathrow-express', -1), ('heathrow-express', 0),
             ('gwr-henley-branch', 0), ('gwr-henbury-loop', 0)) AS days(line_id, offset_days)
ON CONFLICT (line_id, service_date) DO NOTHING;

INSERT INTO line_train_summaries
  (line_id, service_date, uid, scope, direction, train_status, has_scope, derivation)
SELECT line_id, pg_temp.e2e_london_today(), 'E2ENT1', 'line', 'down', 'P', TRUE,
       encode(substring(sha256(convert_to('1|' || stations || '|', 'UTF8')) FROM 1 FOR 8), 'hex')
FROM (VALUES ('gwr-henley-branch', 'HOT,SHI,TWY,WGV'),
             ('gwr-henbury-loop', 'ASD,BBZ,BRI,FIT,LWH,SRD')) AS trains(line_id, stations)
ON CONFLICT DO NOTHING;

INSERT INTO tiploc_crs (tiploc, crs, station_name, stanox, source_sequence)
VALUES ('E2ENTP', 'PAD', 'E2E PADDINGTON', 'E2E01', 0), ('E2ENTH', 'HXX', 'E2E HEATHROW', 'E2E02', 0),
       ('E2ENTB', 'BSO', 'E2E BASILDON', 'E2E03', 0), ('E2ENTS', 'PSE', 'E2E PITSEA', 'E2E04', 0)
ON CONFLICT DO NOTHING;

-- The planner's timetable: c2c's train, Heathrow Express's next, and one
-- elsewhere for yesterday to be there.
INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, public_arrival, public_departure, day_offset)
SELECT pg_temp.e2e_london_today() + offset_days, uid, seq, tiploc, kind, arrival::time, departure::time, 0
FROM (VALUES (-1, 'E2ENT2', 0, 'ELSEWHR', 'origin', NULL, '09:00'),
             (0, 'E2ENT4', 0, 'E2ENTB', 'origin', NULL, '09:10'),
             (0, 'E2ENT4', 1, 'E2ENTS', 'terminate', '09:15', NULL),
             (1, 'E2ENT3', 0, 'E2ENTP', 'origin', NULL, '09:10'),
             (1, 'E2ENT3', 1, 'E2ENTH', 'terminate', '09:25', NULL))
     AS calls(offset_days, uid, seq, tiploc, kind, arrival, departure)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Stations with real accessibility payloads (captured production fixtures)
-- ---------------------------------------------------------------------
INSERT INTO stations (crs, name, latitude, longitude, station_operator, accessibility, fetched_at)
VALUES
  ('KGX', 'London Kings Cross', 51.5308, -0.1238, 'GR', $kgxacc${"carParks":{"accessibleParkingSpacesAvailable":true,"carParks":[{"accessibleLocations":[{"accessibilityInfo":{"accessibleParkingSpaces":"There is/are 3 accessible bay(s) available at this car parking location","evChargingAccessible":"There are No EV Charging points available in the accessible bays","evChargingNonAccessible":"There are no EV charging points in standard parking bays","helpPointClose":"There is a Help Point close to the accessible parking","location":"There is accessible parking outside the station","numberOfAccessibleParkingSpaces":3,"parkingDuration":"Parking is short stay","rampDeployable":"Ramps can be deployed from the rear and side of a vehicle","sizeOfOffRoadBays":"The car park bays measure 2.4 x 4.8m & 1.2m zone front & at least 1 side","sizeOfRoadBays":"There are no roadside bays"},"name":"near Taxi Drop- Off Pancras Road"}],"accessibleSpacesNotes":null,"cctv":null,"charges":null,"freeParking":null,"name":"Accessible Parking","notes":null,"numberOfAccessibleSpaces":3,"numberOfSpaces":null,"openingHours":null,"operator":null},{"accessibleLocations":null,"accessibleSpacesNotes":null,"cctv":false,"charges":{"annualRate":null,"dailyRate":null,"monthlyRate":null,"offPeakRate":null,"perHourRate":null,"saturdayRate":null,"sixMonthlyRate":null,"sundayRate":null,"threeMonthlyRate":null,"weeklyRate":null},"freeParking":false,"name":"Station Car Park","notes":null,"numberOfAccessibleSpaces":null,"numberOfSpaces":322,"openingHours":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"01:11:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"}],"operator":{"contactDetails":{"emailAddress":"info@cp-plus.co.uk","name":"London Kings Cross Car Park 1 Contact Details","note":null,"operatorName":"CP Plus","postalAddress":{"addressLine1":"-","addressLine2":"-","addressLine3":null,"addressLine4":null,"addressLine5":null,"postcode":null},"primaryTelephoneNumber":"0207 431 4001","url":"https://www.nationalrail.co.uk/"}}}],"numberOfAccessibleSpaces":3,"numberOfSpaces":322,"parkingSpacesAvailable":true},"cycling":{"cctv":true,"cycleHireNotes":null,"cycleStorageAvailable":true,"location":"<p>Platforms 1, 8 &amp; 9</p>","sheltered":true,"spaces":{"notes":null,"numberOfSpaces":204},"typesOfStorage":["Stands"]},"dropOffPickUp":{"available":true,"location":"<p>There are 3 accessible parking spaces with 1 hour parking outside Kings Cross station on Pancras Road for Blue Badge Holders. </p>","notes":"<p>There is a help point here that can be used to request Passenger Assistance from these spaces.</p>","points":[{"carAccommodationCount":"There is space for up to 5 vehicles to drop-off and/or pick-up","easyToDeployRamp":null,"helpPointClose":"There is no Help Point close to the drop-off and/or pick-up point","name":"Taxi Drop-off Point, Pancras Road (Island area)","sameSideAsStation":"The drop-off and/or pick-up point is accessed via an uncontrolled road crossing such as a zebra crossing","typeOfFacility":null,"waitingAreaForDisabledPickup":"This is a drop-off point only"},{"carAccommodationCount":"There is space for up to 5 vehicles to drop-off and/or pick-up","easyToDeployRamp":null,"helpPointClose":"There is no Help Point close to the drop-off and/or pick-up point","name":"Drop-off Point, Pancras Road (Station Side)","sameSideAsStation":"The drop-off and/or pick-up point is on the same side of the road as the station","typeOfFacility":null,"waitingAreaForDisabledPickup":"This is a drop-off point only"}]},"helpAndSupport":{"accessibilityInformation":"There is information about accessibility","announcements":"Announcements are made both visually and audibly","customerInformationScreens":["DepartureScreens","Announcements","ArrivalScreens"],"helpPoints":{"available":true,"inductionLoop":"Induction loops are only in Help Points","location":"Help Points are available inside and outside this station","notes":"<p>Customer help points are available at the platforms and at the taxi rank as well as using the rail information point at the centre of the main concourse.</p>"},"inductionLoops":"Induction loops are only in Help Points","informationPoints":"There are information points","printedLocalInformation":"There is printed information available","staffHelp":{"available":true,"location":"<p>.</p>","notes":"$34","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"00:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:30:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":null},"staffInformation":["Yes - from information point","Yes - from help point","Yes - from ticket office"]},"lifts":{"available":true,"liftsInfo":[{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift 6, Footbridge to Platforms 6 & 7 Mobility Impaired Person","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift 7, Footbridge to Platform 8 Mobility Impaired Person","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift which has a 1.5 metre turning circle inside","name":"Lift 1, Western Concourse (Behind Pret a Manger) Mobility Impaired Person","openingWidth":"Lift has clear door widths 1.1m wide","operationalAnnouncements":"There are audio announcements provided inside this lift only"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift which has a 1.5 metre turning circle inside","name":"Lift 2, Western Concourse behind Starbucks Mobility Impaired Person","openingWidth":"Lift has clear door widths greater than 1.1m wide","operationalAnnouncements":"There are audio announcements provided inside this lift only"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift which has a 1.5 metre turning circle inside","name":"Lift M, Concourse to First Class Lounge","openingWidth":"Lift has clear door widths 1.1m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls may not be accessible to some people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift for Fullers Pub only, Lift T, Accessible","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are no audio announcements or they are not audible in this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift 3, Footbridge to Platforms 0 & 1 Mobility Impaired Person","openingWidth":"Lift has clear door widths 1.1m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift 4, Footbridge to Platforms 2 & 3 Mobility Impaired Person","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift is a through lift with no turning circle","name":"Lift 5, Footbridge to Platforms 4 & 5 Mobility Impaired Person","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"}],"statement":"There are lifts"},"loungesAndWaiting":{"faithRoom":"There is no multi-faith room at this station","firstClass":{"available":true,"location":"<p><strong>Location:</strong> Next to Waitrose</p>","notes":"$35","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"21:25:00.000","startTime":"07:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"20:15:00.000","startTime":"08:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"20:15:00.000","startTime":"09:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":null},"firstClassLounges":[{"capableOfBeingHeated":"The First class lounge is capable of being heated and cooled","helpPointClose":"There is no Help Point close to the First Class lounge","inSightOfCis":"There is seating with a view of customer information screens but not trains in the First Class lounge","minimumSeatingProvision":"There is only bench seating","name":"First Class lounge(LNER), off of the South Side Concourse"}],"quietRoom":"There is no quiet room at this station","seatingArea":{"available":false,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"shelteredWaitingAvailable":true,"waitingFacility":{"available":true,"location":"<p>All platforms are partially or fully covered with a canopy.</p>","notes":null,"openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"23:30:00.000","startTime":"06:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"22:30:00.000","startTime":"06:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"23:30:00.000","startTime":"07:45:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":null},"waitingRooms":[{"automatedDoors":null,"heatingOrCoolingAvailable":null,"helpPointClose":null,"inSightOfCis":null,"minimumSeatingStandard":null,"name":"Family Lounge, main concourse"},{"automatedDoors":"The doors to the waiting room are automated","heatingOrCoolingAvailable":"The waiting area is capable of being heated and cooled","helpPointClose":"There is a Help Point close to the waiting room","inSightOfCis":"There is seating within view of the Customer Information Screen but not of trains in the waiting room","minimumSeatingStandard":"There is seating with backrests and armrests on both sides","name":"Elphick Room Mobility Assistance Lounge, off of the Main Concourse"}]},"platformFacilities":{"entranceLevels":"The platforms are level with the Main Entrance of the station","numberOfPlatforms":11,"platforms":[{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 4","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 5","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 6","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 7","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 9","seatingAtIntervals":"There is seating at regular intervals of 50 metres apart or less","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 10","seatingAtIntervals":"Seating is limited on this platform","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 0","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 1","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 2","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 3","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 8","seatingAtIntervals":"There is no seating on this platform","waitingType":null}],"tactileWarnings":"There are tactile warnings on all platforms in use"},"staffAssistance":{"announcements":"Announcements are made both visually and audibly","customerInformation":["DepartureScreens","Announcements","ArrivalScreens"],"customerServiceNotes":"<p>Help is available at the Rail Information Point in the centre of the Main Concourse.</p>","helpPoints":{"available":true,"inductionLoop":"All Help Points have induction loops","location":"Help Points are available inside and outside this station","notes":"<p>Customer help points are available at the platforms and at the taxi rank as well as using the rail information point at the centre of the main concourse.</p>"},"helpline":{"available":true,"location":null,"notes":"<p>0800 022 3720</p><p></p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":{"emailAddress":null,"name":"London Kings Cross Help Line Contact Details","note":"<p>If you wish to book assistance but are not sure which train operator you are travelling with, you can call 0800 022 3720. On calling, you will be referred to the appropriate train operator.</p>","operatorName":null,"primaryTelephoneNumber":"0800 022 3720"}},"informationAvailableFromStaff":["Yes - from information point","Yes - from help point","Yes - from ticket office"],"staffHelp":{"available":true,"location":"<p>.</p>","notes":"$36","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"00:36:00.000","startTime":"05:00:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"01:36:00.000","startTime":"05:30:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":null}},"stationAccessibility":{"escalatorInformation":null,"inductionLoop":{"provision":"Induction loops are only in Help Points","ticketCounters":null},"nearestAccessibleStations":null,"passengerAssistance":[{"available":true,"location":"<p>Customer information Point </p>","name":"London Kings Cross Passenger Assistance Meeting Point 0","notes":"<p>Customer information desk Located on the main concourse, left of the travel centre. Please check the opening times on National Rail Enquiries website</p>"},{"available":true,"location":"<p>First Class Lounge </p>","name":"London Kings Cross Passenger Assistance Meeting Point 1","notes":"<p>The first class lounge is located on the mezzanine level, accessed by lift under the departure boards or via an escalator near the information point.</p>"},{"available":true,"location":"<p>Assistance Meeting Point </p>","name":"London Kings Cross Passenger Assistance Meeting Point 2","notes":"<p>When the customer information point is closed, go to the contractors reception next to Leon food outlet located under the train information boards.</p>"}],"stepFreeCategory":{"category":"A, Compliant step-free access to all platform(s)","levelAccess":null,"notes":"<p>This is a Category A station. This station has step-free level access to all platforms.</p><p>Lifts also provided between concourse up to the Mezzanine and down to the London Underground ticket hall.</p><p>The Assistance Meeting Point varies - please check with your operator.</p>"},"tactilePaving":"There are tactile warnings on all platforms in use","ticketBarriers":{"available":true,"location":null,"names":["Ticket barriers, Station Concourse","Ticket barriers, from Platforms 6, 7 & 8 (Exit)","Ticket barriers, Platforms 0-8"],"notes":"<p>Yes there are ticket gates to all platforms. All platforms can be accessed by wide ticket gates.</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"trainRamp":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null,"storage":"Ramps are kept at this station to provide assistance"},"wheelchairsAvailable":true},"stationFacilities":{"atm":{"available":true,"location":"<p>Located on the main concourse</p>","notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"cctvAvailable":true,"currencyExchange":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"defibrillator":null,"limitedService":null,"lostProperty":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"17:30:00.000","startTime":"09:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"London Kings Cross Lost Property Contact Details","note":null,"operatorName":"Excess Baggage Company","primaryTelephoneNumber":"0330 024 0215"}},"luggageStorage":{"available":true,"location":"<p> </p>","notes":null,"openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"23:00:00.000","startTime":"07:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"London Kings Cross Luggage Storage Contact Details","note":null,"operatorName":"Excess Baggage Company","primaryTelephoneNumber":"020 3468 4690"}},"payPhones":false,"postBox":null,"refreshments":{"available":true,"location":"<p>Station concourse</p>","notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"requestStop":null,"shops":{"available":true,"location":null,"notes":"<p>Cafes, bars, kiosks, restaurants, delicatessens, confectioners, groceries,&#160; food and drink to eat in or take away. clothes, stationery, flowers, photo processing, mobile phones, bureau de change, shoe repairs, key cutting, Pharmacy and prescriptions, optician, fitness, health and beauty services.</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"trolleys":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"wifi":{"available":true,"location":null,"notes":"<p><a href=\"http://www.btwifi.co.uk/find/\" title=\"\">Find WiFi Hotspots around London Kings Cross station</a></p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null}},"toiletsAndChanging":{"showers":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"toilets":{"accessibleToiletsAvailable":true,"available":true,"babyChangingAvailable":true,"changingPlacesToiletsAvailable":true,"location":"<p>The toilets including accessible toilets are located next to platform 9. There also toilets on the Mezzanine Level.</p>","locations":[{"accessibleHandles":null,"name":"Male toilet, Mezzanine Level","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Female toilet, Mezzanine Level","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Male toilet, (LNER)First Class lounge","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Female toilet, (LNER) First Class Lounge","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Accessible toilet, Mezzanine Level","radarKeyAvailable":null},{"accessibleHandles":"The toilet entry handles may be operated by most people","name":"Accessible toilet, (LNER) First Class Lounge off of South Concourse","radarKeyAvailable":"This toilet is accessed with a RADAR key"},{"accessibleHandles":null,"name":"Baby changing facility, Ground Floor South Concourse","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Female toilet, Ground Floor South Concourse","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Male toilet, Ground Floor South Concourse","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Accessible toilet(1), Ground Floor South Concourse","radarKeyAvailable":"This toilet is not accessed with a RADAR key"},{"accessibleHandles":null,"name":"Accessible toilet(2), Ground Floor South Concourse","radarKeyAvailable":null},{"accessibleHandles":"The toilet entry handles may be operated by most people","name":"Changing Places toilet, off of South Concourse","radarKeyAvailable":"This toilet is not accessed with a RADAR key"},{"accessibleHandles":null,"name":"Baby change facility, Mezzanine Level","radarKeyAvailable":null}],"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null}},"transportLinks":{"airport":{"available":true,"notes":"<p>Connections from LUL available</p>"},"bus":{"available":true,"notes":"<p>There are bus stops in streets surrounding the station on Euston Road, Goods Way and York Way. More details at&#160;<a href=\"https://www.nationalrail.co.uk/posters/KGX.pdf\" title=\"\">https://www.nationalrail.co.uk/posters/KGX.pdf</a></p><p><strong>Accessibility on London Buses</strong></p><p>All Transport for London buses are accessible by step free access&#160;on Transport for London&#39;s website <a href=\"https://www.tfl.gov.uk/transport-accessibility/wheelchair-access-and-avoiding-stairs\" title=\"\">https://tfl.gov.uk/transport-accessibility/wheelchair-access-and-avoiding-stairs</a></p><p>More information about Transport for London buses can be found at&#160;<a href=\"https://tfl.gov.uk/modes/buses/\" title=\"\">https://tfl.gov.uk/modes/buses/</a></p>"},"carHire":{"available":false,"notes":null},"port":{"available":false,"notes":null},"replacementBus":{"available":true,"maps":[],"notes":"<p>Lumo: Drop-off &amp; Pick-up St Pancras Rd, left of Platform 9. Near station exit. </p>"},"taxi":{"available":true,"notes":"There is taxi provision","taxiRanks":[{"covered":"The taxi rank is partially covered","deployableRamp":"Ramps can only be deployed from the side of a vehicle at this Taxi Rank","helpPoint":"There is no help point close to this taxi rank","localityOnSameSide":"The Taxi rank is on the same side as station","name":"Taxi Rank, Pancras Road","taxiConfiguration":"Taxis only pick up at this taxi rank"}]},"underground":{"available":true,"notes":"<p>N/A</p>"}}}
$kgxacc$::jsonb, NOW()),
  ('EUS', 'London Euston', 51.5282, -0.1337, 'AW', $eusacc${"carParks":{"accessibleParkingSpacesAvailable":true,"carParks":[],"numberOfAccessibleSpaces":0,"numberOfSpaces":null,"parkingSpacesAvailable":null},"cycling":{"cctv":true,"cycleHireNotes":null,"cycleStorageAvailable":true,"location":"<p>At two locations - at the west exit, near platform 16 and at the east piazza opposite M&amp;S Food (to the rear of Nandos, and at the Euston Gardens taxi rank).</p>","sheltered":true,"spaces":{"notes":null,"numberOfSpaces":415},"typesOfStorage":["Stands"]},"dropOffPickUp":{"available":true,"location":"<p>.</p>","notes":"$35","points":[{"carAccommodationCount":"There is space for up to 3 vehicles to drop-off and/or pick-up","easyToDeployRamp":null,"helpPointClose":"There is no Help Point close to the drop-off and/or pick-up point","name":"Drop off and Pick Up Point, Eversholt Street","sameSideAsStation":null,"typeOfFacility":null,"waitingAreaForDisabledPickup":"This is a combined drop-off and pick-up point"},{"carAccommodationCount":"There is space for up to 3 vehicles to drop-off and/or pick-up","easyToDeployRamp":null,"helpPointClose":"There is a Help Point close to the drop-off and/or pick-up point","name":"Drop off and Pick Up Point, Euston Square Gardens","sameSideAsStation":"The drop-off and/or pick-up point is on the same side of the road as the station","typeOfFacility":"There is seating/waiting under a canopy","waitingAreaForDisabledPickup":"This is a combined drop-off and pick-up point"}]},"helpAndSupport":{"accessibilityInformation":"There is information about accessibility","announcements":"Announcements are made both visually and audibly","customerInformationScreens":["DepartureScreens","ArrivalScreens","Announcements"],"helpPoints":{"available":true,"inductionLoop":"Induction loops are at designated listening areas","location":"Help Points are only available in limited locations","notes":"<p>A dedicated Mobility Assistance Reception is located on the main concourse adjacent to the ticket office.</p><p>Monday-Saturday 07:00-23:00Sunday 08:00-23:00</p>"},"inductionLoops":"Induction loops are at designated listening areas","informationPoints":"There are information points","printedLocalInformation":"There is printed information available","staffHelp":{"available":true,"location":"<p>.</p>","notes":"$36","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday"],"openPeriod":[{"endTime":"01:30:00.000","startTime":"04:30:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Friday","Saturday"],"openPeriod":[{"endTime":"02:00:00.000","startTime":"04:30:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"01:30:00.000","startTime":"05:15:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"Avanti West Coast Assisted Travel Contact Details","note":null,"operatorName":null,"primaryTelephoneNumber":"0345 528 0253"}},"staffInformation":["Yes - from help point","Yes - from information point","Yes - from ticket office"]},"lifts":{"available":true,"liftsInfo":[{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift has a 1.5 metre turning circle inside","name":"Lift, (West), To Concourse","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"},{"liftControls":"Lift controls should be accessible to most people","liftManoeuvrability":"The lift has a 1.5 metre turning circle inside","name":"Lift, Concourse to Mezzanine level and  First Class Lounge","openingWidth":"Lift has clear door widths at least 0.9m wide","operationalAnnouncements":"There are audio announcements provided outside and inside this lift"}],"statement":"There are lifts"},"loungesAndWaiting":{"faithRoom":"There is no multi-faith room at this station","firstClass":{"available":true,"location":"<p>.</p>","notes":"$37","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"21:00:00.000","startTime":"06:45:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Saturday"],"openPeriod":[{"endTime":"20:00:00.000","startTime":"06:45:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"20:00:00.000","startTime":"08:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":null},"firstClassLounges":[{"capableOfBeingHeated":"The First class lounge is capable of being heated and cooled","helpPointClose":null,"inSightOfCis":null,"minimumSeatingProvision":"There is seating with backrests and armrests on both sides","name":"Caledonian Sleeper First Class Lounge, Platform 1"},{"capableOfBeingHeated":"The First class lounge is capable of being heated and cooled","helpPointClose":"There is no Help Point close to the First Class lounge","inSightOfCis":"There is seating with a view of customer information screens but not trains in the First Class lounge","minimumSeatingProvision":"There is seating with backrests and armrests on both sides","name":"Avanti West Coast First Class Lounge, Mezzanine"}],"quietRoom":"There is no quiet room at this station","seatingArea":{"available":true,"location":"<p>Under the balcony on the concourse, between platforms 11 and 12, opposite platform 4/opposite Camden Food, as well as additional seating on the upstairs balcony, accessible by a lift and escalators</p>","notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"shelteredWaitingAvailable":true,"waitingFacility":{"available":true,"location":"<p>Located by the entrance to platforms 16-18</p>","notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"waitingRooms":[{"automatedDoors":"The doors to the waiting room remain open when it is open","heatingOrCoolingAvailable":"The waiting area is capable of being heated and cooled","helpPointClose":"There is no Help Point close to the waiting room","inSightOfCis":"There is seating within view of the Customer Information Screen but not of trains in the waiting room","minimumSeatingStandard":"There is seating with backrests and armrests on both sides","name":"Assisted Travel Lounge & Passenger Assist Check In, adjacent to the ticket office"},{"automatedDoors":"The doors to the waiting room are automated","heatingOrCoolingAvailable":"The waiting area is capable of being heated and cooled","helpPointClose":"There is no Help Point close to the waiting room","inSightOfCis":"There is seating within view of the Customer Information Screen but not of trains in the waiting room","minimumSeatingStandard":"There is seating with backrests and armrests on both sides","name":"Waiting room, opposite Platform 16"}]},"platformFacilities":{"entranceLevels":"The platforms are below the level of the main entrance of the station","numberOfPlatforms":16,"platforms":[{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 1","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 7","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 6","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 5","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 4","seatingAtIntervals":"Seating is limited on this platform","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 3","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 2","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 13","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 12","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 11","seatingAtIntervals":"Seating is limited on this platform","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 10","seatingAtIntervals":"There is no seating on this platform","waitingType":null},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 9","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 8","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is a Help Point close to this platform","name":"Platform 16","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 15","seatingAtIntervals":"There is seating at regular intervals of 50 metres apart or less","waitingType":"There is seating/waiting under a roof or canopy on this platform"},{"helpPointClose":"There is no Help Point close to this platform","name":"Platform 14","seatingAtIntervals":"There is seating provided at more than 50 metres apart","waitingType":"There is seating/waiting under a roof or canopy on this platform"}],"tactileWarnings":"There are tactile warnings on all platforms in use"},"staffAssistance":{"announcements":"Announcements are made both visually and audibly","customerInformation":["DepartureScreens","ArrivalScreens","Announcements"],"customerServiceNotes":"<p>Monday-Sunday 07:00-23:00&#160;  </p><p>Customers can seek information and assistance&#160;from the ticket office or the Mobility Assistance Reception.</p>","helpPoints":{"available":true,"inductionLoop":"All Help Points have induction loops","location":"Help Points are only available in limited locations","notes":"<p>A dedicated Mobility Assistance Reception is located on the main concourse adjacent to the ticket office.</p><p>Monday-Saturday 07:00-23:00Sunday 08:00-23:00</p>"},"helpline":{"available":true,"location":null,"notes":"<p>We want everyone to travel with confidence. That is why, if you are planning on travelling on national rail services, you can request an assistance booking in advance - now up to 2 hours before your journey is due to start, any time of the day. For more information about Passenger Assist and how to request an assistance booking via Passenger Assist, please <a href=\"https://www.nationalrail.co.uk/stations_destinations/passenger-assist.aspx\" title=\"\">click here</a>.</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":{"emailAddress":null,"name":"London Euston Help Line Contact Details","note":"<p>If you wish to book assistance but are not sure which train operator you are travelling with, you can call 0800 022 3720. On calling, you will be referred to the appropriate train operator.</p>","operatorName":null,"primaryTelephoneNumber":null}},"informationAvailableFromStaff":["Yes - from help point","Yes - from information point","Yes - from ticket office"],"staffHelp":{"available":true,"location":"<p>.</p>","notes":"$38","openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday"],"openPeriod":[{"endTime":"01:30:00.000","startTime":"04:30:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Friday","Saturday"],"openPeriod":[{"endTime":"02:00:00.000","startTime":"04:30:00.000"}],"openingStatus":"Specific Hours"},{"daysOfTheWeek":["Sunday"],"openPeriod":[{"endTime":"01:30:00.000","startTime":"05:15:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"Avanti West Coast Assisted Travel Contact Details","note":null,"operatorName":null,"primaryTelephoneNumber":"0345 528 0253"}}},"stationAccessibility":{"escalatorInformation":null,"inductionLoop":{"provision":"Induction loops are at designated listening areas","ticketCounters":null},"nearestAccessibleStations":null,"passengerAssistance":[{"available":true,"location":"<p>Located next to the ticket office on the main concourse. </p>","name":"London Euston Passenger Assistance Meeting Point 1","notes":null},{"available":true,"location":"<p>Help Point (Taxi Rank)</p>","name":"London Euston Passenger Assistance Meeting Point 2","notes":"<p>Located at the accessible taxi rank and Euston Station taxi rank, both equipped with Help Points to contact staff who will be able to help</p>"}],"stepFreeCategory":{"category":"A, Compliant step-free access to all platform(s)","levelAccess":null,"notes":"<p>Suitable for disabled passengers. Level access to all platforms via ramps. Lifts provided between concourse, taxi and London Underground ticket hall.</p><p>Lift access is available to the Underground&#160;ticket hall, however the Underground station itself has only escalators &amp; stairs.&#160;Nearby Euston Square station has step-free access Westbound&#160;only to the Circle, Hammersmith &amp; City and Metropolitan Lines. </p><p>For more information on the accessibility on London Transport <a href=\"https://tfl.gov.uk/transport-accessibility/\" title=\"\">click here</a>.</p>"},"tactilePaving":"There are tactile warnings on all platforms in use","ticketBarriers":{"available":true,"location":null,"names":["Ticket barrier, Platform 3","Ticket barrier, Platform 2","Ticket barrier, Platform 1","Ticket barrier, Platform 8","Ticket barrier, Platform 9","Ticket barrier, Platform 10","Ticket barrier, Platform 11"],"notes":"<p>There are ticket gates at the entrances to platforms 1 - 3 &amp; 8 - 11 and can be accessed by wide gates.</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"trainRamp":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null,"storage":"Ramps are kept at this station to provide assistance"},"wheelchairsAvailable":true},"stationFacilities":{"atm":{"available":true,"location":"<p>Located outside the station Located on concourse Located outside main entrance</p>","notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"cctvAvailable":true,"currencyExchange":null,"defibrillator":null,"limitedService":null,"lostProperty":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"17:30:00.000","startTime":"09:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"London Euston Lost Property Contact Details","note":null,"operatorName":"Excess Baggage Company","primaryTelephoneNumber":"0330 024 0215"}},"luggageStorage":{"available":true,"location":"<p> </p>","notes":null,"openingHoursNotes":null,"openingTimes":[{"daysOfTheWeek":["Monday","Tuesday","Wednesday","Thursday","Friday"],"openPeriod":[{"endTime":"23:00:00.000","startTime":"07:00:00.000"}],"openingStatus":"Specific Hours"}],"operatorContactDetails":{"emailAddress":null,"name":"London Euston Luggage Storage Contact Details","note":null,"operatorName":"Excess Baggage Company","primaryTelephoneNumber":"020 3468 4670"}},"payPhones":false,"postBox":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"refreshments":{"available":true,"location":null,"notes":"<p>Coffee shop Caf&#233; Coffee kiosk Food vending machine Public House/Bar Food outlet (Seating available) Food outlet (Seating unavailable)</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"requestStop":null,"shops":{"available":true,"location":null,"notes":"<p>Wide range of shops - see the <a href=\"https://www.nationalrail.co.uk/stations-and-destinations/stations-made-easy/london-euston-station-plan\" title=\"\">Station Plan map</a>.</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"trolleys":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"wifi":{"available":true,"location":null,"notes":"<p>Find WiFi Hotspots around London Euston station</p>","openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null}},"toiletsAndChanging":{"showers":{"available":true,"location":null,"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null},"toilets":{"accessibleToiletsAvailable":true,"available":true,"babyChangingAvailable":true,"changingPlacesToiletsAvailable":true,"location":"<p>These are located&#160;by the entrance to platforms 1-3</p><p>There are also&#160;accessible showers located in the Caledonian Sleeper lounge on platform 1 .</p>","locations":[{"accessibleHandles":null,"name":"Female Toilet, First Class lounge","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Accessible toilet, across and further from comfort lounge","radarKeyAvailable":null},{"accessibleHandles":"The toilet entry handles may be operated by most people","name":"Accessible Toilet, First Class lounge","radarKeyAvailable":"This toilet is accessed with a RADAR key"},{"accessibleHandles":null,"name":"Female Toilets, near top of ramp to Platforms 1-3","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Male Toilets, near top of ramp to Platforms 1-3","radarKeyAvailable":null},{"accessibleHandles":null,"name":"Male Toilet, First Class lounge","radarKeyAvailable":null},{"accessibleHandles":"The toilet entry handles may be operated by most people","name":"Changing Places Toilet, opposite Platform 1","radarKeyAvailable":"This toilet is accessed with a RADAR key"}],"notes":null,"openingHoursNotes":null,"openingTimes":null,"operatorContactDetails":null}},"transportLinks":{"airport":{"available":false,"notes":null},"bus":{"available":true,"notes":"<p>Buses are available from Euston bus station next to the railway station. All Transport for London buses are accessible by step free access.</p><p>More information about Transport for London buses can be found <a href=\"http://www.tfl.gov.uk/modes/buses/?cid=fs013\" title=\"\">here</a></p>"},"carHire":{"available":false,"notes":null},"port":{"available":false,"notes":null},"replacementBus":{"available":true,"maps":[],"notes":"<p>Go to Platform 2, there is a gate adjacent to the station from the main road.</p>"},"taxi":{"available":true,"notes":"There is taxi provision","taxiRanks":[{"covered":"The taxi rank is partially covered","deployableRamp":"Ramps can only be deployed from the side of a vehicle at this Taxi Rank","helpPoint":"There is no help point close to this taxi rank","localityOnSameSide":"The Taxi rank is on the same side as station","name":"Taxi rank(1), Euston Square Gardens","taxiConfiguration":"Taxis only drop off at this taxi rank"},{"covered":"The taxi rank is partially covered","deployableRamp":"Ramps can only be deployed from the side of a vehicle at this Taxi Rank","helpPoint":"There is no help point close to this taxi rank","localityOnSameSide":"The Taxi rank is via controlled roadway crossing","name":"Taxi rank(2), Euston Square Gardens","taxiConfiguration":"Taxis only pick up at this taxi rank"}]},"underground":{"available":true,"notes":"<p>Euston Underground station has access to the Northern Line and the Victoria Line.&#160;Lift access is available to the Underground&#160;ticket hall, however the Underground station itself has only escalators &amp; stairs.&#160;Nearby Euston Square station has access to the Circle, Hammersmith &amp; City and Metropolitan Lines. For more information on the accessibility on London Transport <a href=\"https://tfl.gov.uk/transport-accessibility/\" title=\"\">click here</a>.</p><p>The Underground station is very busy, especially during the morning and evening peaks. It will likely be quicker for customers to walk or catch a bus to nearby Warren Street or King&#39;s Cross St. Pancras instead.</p>"}}}
$eusacc$::jsonb, NOW())
ON CONFLICT (crs) DO UPDATE SET accessibility = EXCLUDED.accessibility, fetched_at = EXCLUDED.fetched_at;

-- ---------------------------------------------------------------------
-- Incident
-- ---------------------------------------------------------------------
INSERT INTO incidents (
    incident_id, summary, description, operators, affected_stations,
    priority, validity_periods, is_planned, is_cleared, fetched_at,
    first_seen_at, affected_lines
)
VALUES (
    'FIXTURE-INCIDENT-1',
    'Signalling problems between London Kings Cross and Peterborough',
    'Fixture incident: due to a signalling failure, some LNER services between London Kings Cross and Peterborough are delayed by up to 20 minutes or altered. Disruption is expected to continue until end of service.',
    '{GR}', '{KGX,EUS}',
    2,
    '[{"from_date":"2026-09-17T06:00:00Z","to_date":null,"is_now":true}]'::jsonb,
    FALSE, FALSE, NOW(), NOW(), '{lner-ecml}'
)
ON CONFLICT (incident_id) DO UPDATE SET
  summary = EXCLUDED.summary, description = EXCLUDED.description,
  validity_periods = EXCLUDED.validity_periods, affected_lines = EXCLUDED.affected_lines;

-- An "Ended" incident (left the feed without RDM clearing it), so the
-- /incidents accessibility scan covers the third state badge too. See
-- docs/superpowers/specs/2026-10-06-incident-source-removal-design.md.
INSERT INTO incidents (
    incident_id, summary, description, operators, affected_stations,
    priority, validity_periods, is_planned, is_cleared, fetched_at,
    first_seen_at, affected_lines, source_missing_polls, source_removed_at
)
VALUES (
    'FIXTURE-INCIDENT-ENDED',
    'Planned engineering work between Peterborough and Grantham',
    'Fixture incident: planned engineering work the source stopped listing without clearing it.',
    '{GR}', '{}',
    4,
    '[{"from_date":"2026-09-17T22:00:00Z","to_date":null,"is_now":true}]'::jsonb,
    TRUE, FALSE, NOW() - interval '2 days', NOW() - interval '3 days', '{lner-ecml}',
    2, NOW() - interval '2 days'
)
ON CONFLICT (incident_id) DO UPDATE SET
  summary = EXCLUDED.summary, description = EXCLUDED.description,
  validity_periods = EXCLUDED.validity_periods, affected_lines = EXCLUDED.affected_lines,
  fetched_at = EXCLUDED.fetched_at, source_missing_polls = EXCLUDED.source_missing_polls,
  source_removed_at = EXCLUDED.source_removed_at;

-- An "Upcoming" incident: listed and uncleared, but its only validity
-- window is next week, so it is not in effect yet (2026-10-20,
-- docs/superpowers/specs/2026-10-20-incident-validity-state-design.md).
-- The window is relative to NOW() so it stays upcoming. First seen on a
-- fixed date more than 30 days before both today and visual.spec.ts's
-- FIXED_NOW (2026-09-17), so /incidents' default 30 days (and its
-- screenshot) leaves it out; `period=all` shows it. No "signal" or
-- "engineering" in its text: list-filters.spec.ts searches for both.
INSERT INTO incidents (
    incident_id, summary, description, operators, affected_stations,
    priority, validity_periods, is_planned, is_cleared, fetched_at,
    first_seen_at, affected_lines
)
VALUES (
    'FIXTURE-INCIDENT-UPCOMING',
    'Buses replace trains between Middlesbrough and Saltburn next week',
    'Fixture incident: buses replace trains on one day next week.',
    '{NT}', '{}',
    2,
    jsonb_build_array(jsonb_build_object(
        'from_date', to_char((NOW() + interval '5 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), -- clock-ok: an instant five days on, shown as a relative upcoming window
        'to_date', to_char((NOW() + interval '6 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), -- clock-ok: an instant six days on, as above
        'is_now', false)),
    TRUE, FALSE, NOW(), '2026-07-01T09:00:00Z', '{}'
)
ON CONFLICT (incident_id) DO UPDATE SET
  summary = EXCLUDED.summary, description = EXCLUDED.description,
  validity_periods = EXCLUDED.validity_periods, affected_lines = EXCLUDED.affected_lines,
  fetched_at = EXCLUDED.fetched_at, first_seen_at = EXCLUDED.first_seen_at;

-- Their causes, as the enricher stores them. The upcoming one has none, so
-- list-filters.spec.ts can check that a cause filter says so.
UPDATE incidents SET extracted_category = 'signal_failure' WHERE incident_id = 'FIXTURE-INCIDENT-1';
UPDATE incidents SET extracted_category = 'engineering_works' WHERE incident_id = 'FIXTURE-INCIDENT-ENDED';
UPDATE incidents SET extracted_category = 'other' WHERE incident_id = 'FIXTURE-INCIDENT-UPCOMING';

-- ---------------------------------------------------------------------
-- Shared train identity + a pinned RESOLVED subscription (the second
-- train_subscriptions row -- see the unresolved one's comment above for why
-- order matters) + live state + one event
-- ---------------------------------------------------------------------
-- The origin platform (`trains.platform`/`planned_platform`) has changed,
-- 6 to 9, so the train page shows a changed platform badge (6 struck
-- through, then 9; `PlatformBadge`) in both the progress line and the
-- calling-point table: e2e/journey-timeline.spec.ts checks no badge is
-- cut short at phone widths.
INSERT INTO trains (train_uid, service_date, origin_crs, scheduled_departure, destination_crs, calling_points, matched_line_id, schedule_matched_at, train_id, resolved_at, created_at, platform, planned_platform)
VALUES (
    'W12345', '2026-09-17', 'KGX', '2026-09-17T09:00:00Z', 'EDB',
    '[{"tiploc":"KNGX","kind":"Origin","bookedArrival":null,"bookedDeparture":"09:00:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"YORK","kind":"Intermediate","bookedArrival":"10:55:00","bookedDeparture":"10:57:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"EDINBUR","kind":"Terminate","bookedArrival":"13:30:00","bookedDeparture":null,"isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0}]'::jsonb,
    'lner-ecml', NOW(), 'TRUST-FIXTURE-1', NOW(), NOW(), '9', '6'
)
ON CONFLICT (train_uid, service_date) DO UPDATE SET
  train_id = EXCLUDED.train_id, calling_points = EXCLUDED.calling_points,
  matched_line_id = EXCLUDED.matched_line_id, schedule_matched_at = EXCLUDED.schedule_matched_at,
  resolved_at = EXCLUDED.resolved_at,
  platform = EXCLUDED.platform, planned_platform = EXCLUDED.planned_platform
RETURNING id;

-- The TIPLOC to CRS rows for the train's three calling points, without
-- which the page's calling-point table has a header and no rows. Fixture
-- STANOX codes (99xxx, no real location has one).
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('99001', 'KGX', 'KNGX', 'London Kings Cross', 1),
  ('99002', 'YRK', 'YORK', 'York', 1),
  ('99003', 'EDB', 'EDINBUR', 'Edinburgh', 1)
ON CONFLICT DO NOTHING;

-- Capture the trains.id we just created/updated for reuse below via a CTE-based insert.
WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W12345' AND service_date = '2026-09-17'
)
INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_scheduled_departure, pin_destination_crs, pin_operator, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-owner', '2026-09-17', 'KGX', '2026-09-17T09:00:00Z', 'EDB', 'GR', 'resolved', NOW(), t.id, TRUE
FROM t
ON CONFLICT DO NOTHING;

WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W12345' AND service_date = '2026-09-17'
)
INSERT INTO train_current_state (status, last_reported_location, last_event_type, delay_minutes, next_calling_point, eta_next, eta_source, updated_at, trains_id, event_time)
SELECT 'en_route', 'York', 'DEPARTURE', 4, 'Edinburgh Waverley', '2026-09-17T13:34:00Z', 'trust-propagated', NOW(), t.id, NOW()
FROM t
ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO UPDATE SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at;

WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W12345' AND service_date = '2026-09-17'
)
INSERT INTO train_movement_events (dedup_key, msg_type, event_type, loc_stanox, loc_crs, planned_timestamp, actual_timestamp, variation_status, raw_body, received_at, trains_id)
SELECT 'FIXTURE-DEDUP-1', '0002', 'DEPARTURE', '52let more', 'YRK', '2026-09-17T10:57:00Z', '2026-09-17T11:01:00Z', 'LATE', '{}'::jsonb, NOW(), t.id
FROM t
ON CONFLICT DO NOTHING;

-- A standalone journey ticket attached to this train subscription.
WITH sub AS (
  SELECT ts.id FROM train_subscriptions ts
  JOIN trains t ON t.id = ts.trains_id
  WHERE t.train_uid = 'W12345' AND t.service_date = '2026-09-17' AND ts.user_id = 'fixture-owner'
)
INSERT INTO tracked_train_tickets (tracked_train_id, user_id, operator, ticket_type, origin_crs, destination_crs, source, created_at)
SELECT sub.id, 'fixture-owner', 'LNER', 'single', 'KGX', 'EDB', 'manual', NOW()
FROM sub
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A train tracked by UID with a timetable and no Network Rail report
-- yet, on a far-future date: the api shows it as planned (trackingPhase,
-- docs/superpowers/specs/2026-10-20-untracked-legs-and-tracked-train-states-design.md
-- §4) until 45 minutes before its 07:10 departure from King's Cross, so
-- always. tracked-train-states.spec.ts finds it by its UID. The
-- unresolved pin above (no timetable match, no report) is the spec's
-- "not in the timetable" train.
-- ---------------------------------------------------------------------
INSERT INTO trains (train_uid, service_date, created_at)
VALUES ('W77777', '2099-01-05', NOW())
ON CONFLICT (train_uid, service_date) DO NOTHING;

INSERT INTO schedule_destination_departures (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs)
VALUES ('2099-01-05', 'EDB', '07:10', 'W77777', 'KGX', 'KGX')
ON CONFLICT DO NOTHING;

WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W77777' AND service_date = '2099-01-05'
)
INSERT INTO train_subscriptions (user_id, service_date, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-owner', '2099-01-05', 'pending', NOW(), t.id, TRUE
FROM t
WHERE NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id);

-- A journey for that train with an untracked walk to the station before
-- it (the same spec, §2): the first `journeys` row, so `id = 1` on a fresh
-- database, like E2E_TRACKING_ID above (visual.spec.ts's `journey` shot).
-- In 2099, so the walk is always "Planned". Named, so its title doesn't
-- depend on how journeys are named by default; its preview line starts
-- from the walk's place ("Islington"), which has no station code. Ten
-- minutes to get to the start gives it a leave-by (regular journeys design
-- §5): "Leave by 06:20", a countdown on the home page and the journey page.
INSERT INTO journeys (user_id, custom_name, created_at, updated_at, station_buffer_minutes)
SELECT 'fixture-owner', 'Fixture door to door', NOW(), NOW(), 10
WHERE NOT EXISTS (SELECT 1 FROM journeys WHERE custom_name = 'Fixture door to door');

WITH j AS (
  SELECT id FROM journeys WHERE custom_name = 'Fixture door to door'
)
INSERT INTO journey_legs (journey_id, leg_order, service_date, match_mode, kind, transit_mode, origin_place, destination_place, planned_departure, planned_arrival)
SELECT j.id, 1, '2099-01-05', 'manual', 'untracked', 'walk', 'Islington', 'London Kings Cross', '2099-01-05T06:30:00Z', '2099-01-05T06:50:00Z'
FROM j
ON CONFLICT (journey_id, leg_order) DO NOTHING;

WITH j AS (
  SELECT id FROM journeys WHERE custom_name = 'Fixture door to door'
), sub AS (
  SELECT ts.id FROM train_subscriptions ts
  JOIN trains t ON t.id = ts.trains_id
  WHERE t.train_uid = 'W77777' AND t.service_date = '2099-01-05' AND ts.user_id = 'fixture-owner'
)
INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT j.id, 2, 'KGX', 'EDB', '2099-01-05', sub.id, 'manual'
FROM j, sub
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- ---------------------------------------------------------------------
-- Group with fixture-owner as owner and fixture-member as member, plus
-- an active invite link and the tracked train shared into it.
-- ---------------------------------------------------------------------
INSERT INTO groups (id, name, created_by, created_at)
VALUES ('fixture-group-1', 'Fixture Family', 'fixture-owner', NOW())
ON CONFLICT (id) DO NOTHING;

-- The api lists members by `joined_at` alone (ds-api data/groups.rs, `ORDER BY
-- gm.joined_at`, no tie-break), so each needs its own instant. The owner joined
-- first, as at group creation, so they list first.
INSERT INTO group_members (group_id, user_id, role, joined_at)
VALUES
  ('fixture-group-1', 'fixture-owner', 'owner', pg_temp.e2e_now() - INTERVAL '2 minutes'),
  ('fixture-group-1', 'fixture-member', 'member', pg_temp.e2e_now() - INTERVAL '1 minute')
ON CONFLICT (group_id, user_id) DO NOTHING;

-- The invite token is stored hashed (`token_hash`, migration
-- 20260926150000_hash_share_and_invite_tokens.sql): the RAW token is
-- E2E_GROUP_INVITE_TOKEN in ci.yml, and this row stores its SHA-256 lowercase
-- hex digest -- the same value auth::hash_session_token (and so
-- unlisted_links::hash_link_token) produces when the api looks it up.
INSERT INTO group_invite_links (token_hash, group_id, created_by, created_at, expires_at)
VALUES (encode(sha256(convert_to('fixture-invite-token-123456789', 'UTF8')), 'hex'), 'fixture-group-1', 'fixture-owner', NOW(), NOW() + INTERVAL '7 days')
ON CONFLICT (token_hash) DO NOTHING;

WITH sub AS (
  SELECT ts.id FROM train_subscriptions ts
  JOIN trains t ON t.id = ts.trains_id
  WHERE t.train_uid = 'W12345' AND t.service_date = '2026-09-17' AND ts.user_id = 'fixture-owner'
)
INSERT INTO group_trains (group_id, train_subscription_id, added_by, added_at)
SELECT 'fixture-group-1', sub.id, 'fixture-owner', NOW()
FROM sub
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- What fixture-member shares into the group (trackingPhase on group and
-- shared rows, 2026-10-20): their own tracking of the planned W77777, a
-- timetabled bus (W88888) and a walk-and-Tube journey with no train, all
-- in 2099. The owner sees the two trains as shared rows on /journeys
-- ("Planned", "Bus service" + "Timetabled only", as on their own rows)
-- and everything on /groups/fixture-group-1, with the owner's
-- door-to-door journey above shared in too. Inserted after every row
-- whose id a spec reads (E2E_TRACKING_ID, E2E_PLANNED_TRACKING_ID,
-- E2E_JOURNEY_ID), so those ids don't move.
-- ---------------------------------------------------------------------
INSERT INTO trains (train_uid, service_date, created_at)
VALUES ('W88888', '2099-01-05', NOW())
ON CONFLICT (train_uid, service_date) DO NOTHING;

INSERT INTO schedule_destination_departures (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs)
VALUES ('2099-01-05', 'EUS', '09:00', 'W88888', 'KGX', 'KGX')
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, stp)
VALUES ('2099-01-05', 'W88888', 'bus', 'P')
ON CONFLICT DO NOTHING;

INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-member', '2099-01-05', 'KGX', v.destination, v.resolution, NOW(), t.id, TRUE
FROM (VALUES ('W77777', 'EDB', 'pending'), ('W88888', 'EUS', 'schedule_matched')) AS v(uid, destination, resolution)
JOIN trains t ON t.train_uid = v.uid AND t.service_date = '2099-01-05'
WHERE NOT EXISTS (
  SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id AND ts.user_id = 'fixture-member'
)
ORDER BY v.uid;

INSERT INTO group_trains (group_id, train_subscription_id, added_by, added_at)
SELECT 'fixture-group-1', ts.id, 'fixture-member', NOW()
FROM train_subscriptions ts
JOIN trains t ON t.id = ts.trains_id
WHERE ts.user_id = 'fixture-member' AND t.train_uid IN ('W77777', 'W88888') AND t.service_date = '2099-01-05'
ON CONFLICT DO NOTHING;

INSERT INTO journeys (user_id, custom_name, created_at, updated_at)
SELECT 'fixture-member', 'Fixture walk and Tube', NOW(), NOW()
WHERE NOT EXISTS (SELECT 1 FROM journeys WHERE custom_name = 'Fixture walk and Tube');

WITH j AS (
  SELECT id FROM journeys WHERE custom_name = 'Fixture walk and Tube'
)
INSERT INTO journey_legs (journey_id, leg_order, service_date, match_mode, kind, transit_mode, line_name, origin_place, destination_place, planned_departure, planned_arrival)
SELECT j.id, v.leg_order, '2099-01-05', 'manual', 'untracked', v.mode, v.line, v.origin, v.destination, v.departure::timestamptz, v.arrival::timestamptz
FROM j, (VALUES
  (1, 'walk', NULL, 'Islington', 'Angel', '2099-01-05T08:00:00Z', '2099-01-05T08:10:00Z'),
  (2, 'tube', 'Northern line', 'Angel', 'Bank', '2099-01-05T08:12:00Z', '2099-01-05T08:20:00Z')
) AS v(leg_order, mode, line, origin, destination, departure, arrival)
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO group_journeys (group_id, journey_id, added_by, added_at)
SELECT 'fixture-group-1', j.id, j.user_id, NOW()
FROM journeys j
WHERE j.custom_name IN ('Fixture door to door', 'Fixture walk and Tube')
ON CONFLICT DO NOTHING;

-- Two past journeys of fixture-member's, shared into the same group, for
-- the Journeys page's merged history (DS-178, journeys-page.spec.ts): one
-- the day after fixture-owner's planned journey 900001 (2026-09-17) and one
-- a week before, so its Past list reads shared, own, shared, newest first.
-- Fixed ids well clear of the serial ones, fixed dates long gone, nobody
-- follows them, and walks have no train for any other spec to meet.
INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES
  (900101, 'fixture-member', 'Fixture shared later walk', NOW(), NOW()),
  (900102, 'fixture-member', 'Fixture shared earlier walk', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, service_date, match_mode, kind, transit_mode, origin_place, destination_place, planned_departure, planned_arrival)
VALUES
  (900101, 1, '2026-09-18', 'manual', 'untracked', 'walk', 'Islington', 'Angel', '2026-09-18T08:00:00Z', '2026-09-18T08:20:00Z'),
  (900102, 1, '2026-09-10', 'manual', 'untracked', 'walk', 'Angel', 'Islington', '2026-09-10T17:00:00Z', '2026-09-10T17:20:00Z')
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO group_journeys (group_id, journey_id, added_by, added_at)
VALUES
  ('fixture-group-1', 900101, 'fixture-member', NOW()),
  ('fixture-group-1', 900102, 'fixture-member', NOW())
ON CONFLICT DO NOTHING;

-- Two upcoming train journeys of fixture-member's, shared into the same
-- group, for shared-journeys.spec.ts (DS-199): one on their own tracking
-- of the planned W77777 (so fixture-owner, who doesn't follow it, sees
-- the train fixture-member picked, not "Needs a train picked"), and one
-- whose train leg has no train picked yet ("No train picked yet" to
-- fixture-owner until they follow it). Fixed ids, nobody follows them.
INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES
  (900111, 'fixture-member', 'Fixture shared train', NOW(), NOW()),
  (900112, 'fixture-member', 'Fixture shared train to pick', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT 900111, 1, 'KGX', 'EDB', '2099-01-05', ts.id, 'manual'
FROM train_subscriptions ts
JOIN trains t ON t.id = ts.trains_id
WHERE t.train_uid = 'W77777' AND t.service_date = '2099-01-05' AND ts.user_id = 'fixture-member'
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, depart_after, match_mode)
VALUES (900112, 1, 'EDB', 'KGX', '2099-01-06', '09:00', 'unmatched')
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO group_journeys (group_id, journey_id, added_by, added_at)
VALUES
  ('fixture-group-1', 900111, 'fixture-member', NOW()),
  ('fixture-group-1', 900112, 'fixture-member', NOW())
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Transit: a small Manchester Metrolink network (transit networks spec;
-- the pages under /transit, shown because ci.yml's frontend-e2e job sets
-- API_TRANSIT_NETWORKS=metrolink). Two lines, three stations, a few trams
-- on 2026-09-17 (the visual tests pass ?date=2026-09-17) and today (so a
-- page without a date shows a board too), and one replacement bus. The
-- horizon runs from the fixed date to 60 days after the seeding.
-- ---------------------------------------------------------------------
INSERT INTO transit_feed_versions
  (network, feed_version, state, network_row, rail_links, content_sha256, counts,
   horizon_from, horizon_to, source, staged_at, produced_at, activated_at)
VALUES ('metrolink', 'e2e-v1', 'active',
  '{"name": "Manchester Metrolink", "mode": "tram", "timezone": "Europe/London", "attribution": {"licence": "OGL-UK-3.0", "text": "Contains public sector information licensed under the Open Government Licence v3.0. Timetables and disruptions: Bus Open Data Service (Department for Transport). Stops: NaPTAN (Department for Transport)."}}',
  '[]', repeat('e', 64), '{"lines": 2, "stops": 6, "patterns": 3, "trips": 5, "service_days": 4}',
  '2026-09-01', pg_temp.e2e_london_today() + 60, '{"url_kind": "e2e", "feed_version": null, "published_at": null}',
  NOW(), NOW(), NOW())
ON CONFLICT (network, feed_version) DO NOTHING;

INSERT INTO transit_networks
  (network, name, mode, timezone, attribution, active_feed_version, activated_at, updated_at)
VALUES ('metrolink', 'Manchester Metrolink', 'tram', 'Europe/London',
  '{"licence": "OGL-UK-3.0", "text": "Contains public sector information licensed under the Open Government Licence v3.0. Timetables and disruptions: Bus Open Data Service (Department for Transport). Stops: NaPTAN (Department for Transport)."}',
  'e2e-v1', NOW(), NOW())
ON CONFLICT (network) DO UPDATE SET active_feed_version = EXCLUDED.active_feed_version;

INSERT INTO transit_lines (network, feed_version, line_id, name, colour, sort_order, directions) VALUES
  ('metrolink', 'e2e-v1', 'blue', 'Blue Line', '#1f6fb5', 1,
   '[{"direction": "outbound", "headsign": "Eccles", "stations": ["9400ZZMAPIC", "9400ZZMAGMX", "9400ZZMAECC"]},
     {"direction": "inbound", "headsign": "Piccadilly", "stations": ["9400ZZMAECC", "9400ZZMAGMX", "9400ZZMAPIC"]}]'),
  ('metrolink', 'e2e-v1', 'green', 'Green Line', '#2e8b3e', 2,
   '[{"direction": "outbound", "headsign": "Deansgate-Castlefield", "stations": ["9400ZZMAPIC", "9400ZZMAGMX"]}]')
ON CONFLICT DO NOTHING;

INSERT INTO transit_stops (network, feed_version, stop_id, kind, parent_stop_id, name, indicator, lat, lon, wheelchair) VALUES
  ('metrolink', 'e2e-v1', '9400ZZMAPIC', 'station', NULL, 'Piccadilly', NULL, 53.4774, -2.2309, true),
  ('metrolink', 'e2e-v1', '9400ZZMAPIC1', 'platform', '9400ZZMAPIC', 'Piccadilly', 'To Eccles', NULL, NULL, NULL),
  ('metrolink', 'e2e-v1', '9400ZZMAGMX', 'station', NULL, 'Deansgate-Castlefield', NULL, 53.4746, -2.2507, true),
  ('metrolink', 'e2e-v1', '9400ZZMAGMX1', 'platform', '9400ZZMAGMX', 'Deansgate-Castlefield', 'To Eccles', NULL, NULL, NULL),
  ('metrolink', 'e2e-v1', '9400ZZMAECC', 'station', NULL, 'Eccles', NULL, 53.4836, -2.3343, true),
  ('metrolink', 'e2e-v1', '9400ZZMAECC1', 'platform', '9400ZZMAECC', 'Eccles', 'To City', NULL, NULL, NULL)
ON CONFLICT DO NOTHING;

INSERT INTO transit_patterns (network, feed_version, pattern_id, line_id, direction, headsign) VALUES
  ('metrolink', 'e2e-v1', 'p1', 'blue', 0, 'Eccles'),
  ('metrolink', 'e2e-v1', 'p2', 'green', 0, 'Deansgate-Castlefield'),
  ('metrolink', 'e2e-v1', 'p3', NULL, 0, 'Eccles')
ON CONFLICT DO NOTHING;

INSERT INTO transit_pattern_stops (network, feed_version, pattern_id, seq, stop_id, arr_offset_s, dep_offset_s, pickup, drop_off) VALUES
  ('metrolink', 'e2e-v1', 'p1', 0, '9400ZZMAPIC1', 0, 0, 0, 1),
  ('metrolink', 'e2e-v1', 'p1', 1, '9400ZZMAGMX1', 240, 240, 0, 0),
  ('metrolink', 'e2e-v1', 'p1', 2, '9400ZZMAECC1', 1500, 1500, 1, 0),
  ('metrolink', 'e2e-v1', 'p2', 0, '9400ZZMAPIC1', 0, 0, 0, 1),
  ('metrolink', 'e2e-v1', 'p2', 1, '9400ZZMAGMX1', 240, 240, 1, 0),
  ('metrolink', 'e2e-v1', 'p3', 0, '9400ZZMAPIC1', 0, 0, 0, 1),
  ('metrolink', 'e2e-v1', 'p3', 1, '9400ZZMAECC1', 2400, 2400, 1, 0)
ON CONFLICT DO NOTHING;

INSERT INTO transit_trips (network, feed_version, trip_id, line_id, pattern_id, service_id, start_s, headsign, replacement_bus) VALUES
  ('metrolink', 'e2e-v1', 'E2E-0702', 'blue', 'p1', 's1', 25320, 'Eccles', false),
  ('metrolink', 'e2e-v1', 'E2E-0714', 'blue', 'p1', 's1', 26040, 'Eccles', false),
  ('metrolink', 'e2e-v1', 'E2E-0706', 'green', 'p2', 's1', 25560, 'Deansgate-Castlefield', false),
  ('metrolink', 'e2e-v1', 'E2E-0730', NULL, 'p3', 's1', 27000, 'Eccles', true),
  ('metrolink', 'e2e-v1', 'E2E-0802', 'blue', 'p1', 's1', 28920, 'Eccles', false)
ON CONFLICT DO NOTHING;

INSERT INTO transit_service_days (network, feed_version, service_id, service_date) VALUES
  ('metrolink', 'e2e-v1', 's1', '2026-09-17'),
  ('metrolink', 'e2e-v1', 's1', pg_temp.e2e_london_today() - 1),
  ('metrolink', 'e2e-v1', 's1', pg_temp.e2e_london_today()),
  ('metrolink', 'e2e-v1', 's1', pg_temp.e2e_london_today() + 1)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Transit: a small TfL network (the TfL transit design; the /transit/tfl
-- pages, shown because ci.yml's frontend-e2e job lists `tfl` in
-- API_TRANSIT_NETWORKS). The Victoria line (Underground) and the DLR, a
-- few trains on 2026-09-17 and today, every few minutes between 07:00 and
-- 07:20 (the line page's frequency summary), through King's Cross St.
-- Pancras, whose TfL stop page (below) then shows its timetable. Ids and
-- times are invented.
-- No `tfl-*` line_status rows (see the TfL stops below): the lines show no
-- status.
-- ---------------------------------------------------------------------
INSERT INTO transit_feed_versions
  (network, feed_version, state, network_row, rail_links, content_sha256, counts,
   horizon_from, horizon_to, source, staged_at, produced_at, activated_at)
VALUES ('tfl', 'e2e-v1', 'active',
  '{"name": "London (TfL)", "mode": "metro", "timezone": "Europe/London", "attribution": {"licence": "TfL-Open-Data", "text": "Powered by TfL Open Data. Timetables: Transport for London''s journey planner timetables. Stops: NaPTAN (Department for Transport), under the Open Government Licence v3.0."}}',
  '[]', repeat('f', 64), '{"lines": 2, "stops": 10, "patterns": 2, "trips": 6, "service_days": 4}',
  '2026-09-01', pg_temp.e2e_london_today() + 60, '{"url_kind": "e2e", "feed_version": null, "published_at": null}',
  NOW(), NOW(), NOW())
ON CONFLICT (network, feed_version) DO NOTHING;

INSERT INTO transit_networks
  (network, name, mode, timezone, attribution, active_feed_version, activated_at, updated_at)
VALUES ('tfl', 'London (TfL)', 'metro', 'Europe/London',
  '{"licence": "TfL-Open-Data", "text": "Powered by TfL Open Data. Timetables: Transport for London''s journey planner timetables. Stops: NaPTAN (Department for Transport), under the Open Government Licence v3.0."}',
  'e2e-v1', NOW(), NOW())
ON CONFLICT (network) DO UPDATE SET active_feed_version = EXCLUDED.active_feed_version;

INSERT INTO transit_lines (network, feed_version, line_id, name, colour, sort_order, directions, mode) VALUES
  ('tfl', 'e2e-v1', 'victoria', 'Victoria', '#1f97d4', 1,
   '[{"direction": "outbound", "headsign": null, "stations": ["9400ZZLUBXN", "9400ZZLUVXL", "9400ZZLUKSX", "9400ZZLUWWL"]}]', 'tube'),
  ('tfl', 'e2e-v1', 'dlr', 'DLR', '#14a39a', 2,
   '[{"direction": "outbound", "headsign": null, "stations": ["9400ZZDLBNK", "9400ZZDLCAN"]}]', 'dlr')
ON CONFLICT DO NOTHING;

INSERT INTO transit_stops (network, feed_version, stop_id, kind, parent_stop_id, name, indicator, lat, lon, wheelchair) VALUES
  ('tfl', 'e2e-v1', '9400ZZLUBXN', 'station', NULL, 'Brixton', NULL, 51.4627, -0.1145, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUBXN1', 'platform', '9400ZZLUBXN', 'Brixton', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUVXL', 'station', NULL, 'Vauxhall', NULL, 51.4861, -0.1253, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUVXL1', 'platform', '9400ZZLUVXL', 'Vauxhall', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUKSX', 'station', NULL, 'King''s Cross St. Pancras', NULL, 51.5302, -0.1238, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUKSX1', 'platform', '9400ZZLUKSX', 'King''s Cross St. Pancras', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUWWL', 'station', NULL, 'Walthamstow Central', NULL, 51.5830, -0.0199, NULL),
  ('tfl', 'e2e-v1', '9400ZZLUWWL1', 'platform', '9400ZZLUWWL', 'Walthamstow Central', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLBNK', 'station', NULL, 'Bank', NULL, 51.5133, -0.0886, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLBNK1', 'platform', '9400ZZDLBNK', 'Bank', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLCAN', 'station', NULL, 'Canary Wharf', NULL, 51.5052, -0.0209, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLCAN1', 'platform', '9400ZZDLCAN', 'Canary Wharf', NULL, NULL, NULL, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLTWG', 'station', NULL, 'Tower Gateway', NULL, 51.5106, -0.0743, NULL),
  ('tfl', 'e2e-v1', '9400ZZDLTWG1', 'platform', '9400ZZDLTWG', 'Tower Gateway', NULL, NULL, NULL, NULL)
ON CONFLICT DO NOTHING;

INSERT INTO transit_patterns (network, feed_version, pattern_id, line_id, direction, headsign) VALUES
  ('tfl', 'e2e-v1', 'v1', 'victoria', 0, NULL),
  ('tfl', 'e2e-v1', 'd1', 'dlr', 0, NULL),
  ('tfl', 'e2e-v1', 'd2', 'dlr', 0, NULL)
ON CONFLICT DO NOTHING;

INSERT INTO transit_pattern_stops (network, feed_version, pattern_id, seq, stop_id, arr_offset_s, dep_offset_s, pickup, drop_off) VALUES
  ('tfl', 'e2e-v1', 'v1', 0, '9400ZZLUBXN1', 0, 0, 0, 1),
  ('tfl', 'e2e-v1', 'v1', 1, '9400ZZLUVXL1', 180, 180, 0, 0),
  ('tfl', 'e2e-v1', 'v1', 2, '9400ZZLUKSX1', 900, 900, 0, 0),
  ('tfl', 'e2e-v1', 'v1', 3, '9400ZZLUWWL1', 1500, 1500, 1, 0),
  ('tfl', 'e2e-v1', 'd1', 0, '9400ZZDLBNK1', 0, 0, 0, 1),
  ('tfl', 'e2e-v1', 'd1', 1, '9400ZZDLCAN1', 600, 600, 1, 0),
  ('tfl', 'e2e-v1', 'd2', 0, '9400ZZDLTWG1', 0, 0, 0, 1),
  ('tfl', 'e2e-v1', 'd2', 1, '9400ZZDLCAN1', 540, 540, 1, 0)
ON CONFLICT DO NOTHING;

INSERT INTO transit_trips (network, feed_version, trip_id, line_id, pattern_id, service_id, start_s, headsign, replacement_bus) VALUES
  ('tfl', 'e2e-v1', 'E2E-V0700', 'victoria', 'v1', 's1', 25200, NULL, false),
  ('tfl', 'e2e-v1', 'E2E-V0703', 'victoria', 'v1', 's1', 25380, NULL, false),
  ('tfl', 'e2e-v1', 'E2E-V0707', 'victoria', 'v1', 's1', 25620, NULL, false),
  ('tfl', 'e2e-v1', 'E2E-V0710', 'victoria', 'v1', 's1', 25800, NULL, false),
  ('tfl', 'e2e-v1', 'E2E-D0705', 'dlr', 'd1', 's1', 25500, NULL, false),
  ('tfl', 'e2e-v1', 'E2E-D0715', 'dlr', 'd1', 's1', 26100, NULL, false),
  -- A DLR branch, from Tower Gateway, for the line page's route strip
  -- (transit.spec.ts, the transit-tfl-branch screenshot). Its service runs
  -- on no day, so no board, frequency or timetable changes: branches count
  -- a pattern's trips whatever their days.
  ('tfl', 'e2e-v1', 'E2E-D-TWG', 'dlr', 'd2', 's-branch', 25800, NULL, false)
ON CONFLICT DO NOTHING;

INSERT INTO transit_service_days (network, feed_version, service_id, service_date) VALUES
  ('tfl', 'e2e-v1', 's1', '2026-09-17'),
  ('tfl', 'e2e-v1', 's1', pg_temp.e2e_london_today() - 1),
  ('tfl', 'e2e-v1', 's1', pg_temp.e2e_london_today()),
  ('tfl', 'e2e-v1', 's1', pg_temp.e2e_london_today() + 1)
ON CONFLICT DO NOTHING;

-- Metrolink disruptions (transit plan 4.8): a delay on the Blue Line, a
-- lift out of service at Piccadilly (a stop notice), and works on the
-- Green Line three days from the seeding (upcoming), with the line
-- statuses the writer would derive from them. The situations' freshness
-- marker is stamped 12 hours ahead of the seeding, so the pages read the
-- disruptions as current however long the e2e job runs before its
-- screenshots (they turn "unavailable" 30 minutes after the marker). Only
-- this fixture does that; the writer never trusts a future marker.
INSERT INTO ingest_freshness (source, fetched_at)
VALUES ('transit-metrolink-situations', NOW() + interval '12 hours')
ON CONFLICT (source) DO UPDATE SET fetched_at = EXCLUDED.fetched_at;

INSERT INTO transit_situations
  (network, situation_id, version, progress, planned, reason, summary, description, info_url,
   validity, publication, consequences, line_ids, stop_ids, scope, observed_at, first_seen_at)
VALUES
  ('metrolink', 'E2E-S1', 1, 'open', false, 'equipment:pointsFailure',
   'Delays between Piccadilly and Eccles', 'A points fault at Cornbrook is causing delays.', NULL,
   '[{"start": "2026-09-01T05:00:00Z", "end": null}]', '[]',
   '[{"condition": "delayed", "severity": "slight", "all_lines": false, "line_ids": ["blue"], "unmapped_line_refs": [], "stop_ids": [], "advice": "Allow extra time."}]',
   '{blue}', '{}', 'line', NOW(), NOW()),
  ('metrolink', 'E2E-S2', 1, 'open', false, 'equipment:liftFailure',
   'Lift out of service at Piccadilly', 'Use the ramp from the main concourse.', NULL,
   '[{"start": "2026-09-01T05:00:00Z", "end": null}]', '[]',
   '[{"condition": "unknown", "severity": "slight", "all_lines": true, "line_ids": [], "unmapped_line_refs": [], "stop_ids": ["9400ZZMAPIC"], "advice": null}]',
   '{}', '{9400ZZMAPIC}', 'stop', NOW(), NOW()),
  ('metrolink', 'E2E-S3', 1, 'open', true, 'miscellaneous:engineeringWorks',
   'No trams to Deansgate-Castlefield', NULL, NULL,
   jsonb_build_array(jsonb_build_object(
     'start', to_char(((pg_temp.e2e_london_today() + 3)::timestamp + interval '5 hours') AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
     'end', to_char(((pg_temp.e2e_london_today() + 4)::timestamp + interval '23 hours') AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
   '[]',
   '[{"condition": "suspended", "severity": "severe", "all_lines": false, "line_ids": ["green"], "unmapped_line_refs": [], "stop_ids": [], "advice": "Use replacement buses."}]',
   '{green}', '{}', 'line', NOW(), NOW())
-- The window is dated by the seeding, so a database seeded again days later
-- takes the new one (the others never change).
ON CONFLICT (network, situation_id) DO UPDATE SET validity = EXCLUDED.validity;

INSERT INTO line_status (line_id, name, mode_name, operators, statuses, upcoming, computed_at, source, source_updated_at)
VALUES
  ('metrolink:blue', 'Blue Line', 'metrolink', '{}',
   '[{"severity": 9, "reason": "Delays between Piccadilly and Eccles", "validity": {"from_date": "2026-09-01T05:00:00Z", "to_date": null, "is_now": true}, "disruption": {"category": "RealTime", "description": "A points fault at Cornbrook is causing delays.", "affected_stops": [], "source": "transit-situation-E2E-S1"}, "data_quality": "transit"}]',
   '[]', NOW(), 'transit', NOW()),
  ('metrolink:green', 'Green Line', 'metrolink', '{}',
   '[{"severity": 27, "reason": "No disruption has been published for this line.", "validity": {"from_date": "2026-09-01T05:00:00Z", "to_date": null, "is_now": true}, "data_quality": "transit"}]',
   jsonb_build_array(jsonb_build_object(
     'from', to_char(((pg_temp.e2e_london_today() + 3)::timestamp + interval '5 hours') AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
     'to', to_char(((pg_temp.e2e_london_today() + 4)::timestamp + interval '23 hours') AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
     'summary', 'No trams to Deansgate-Castlefield',
     'incident_id', 'E2E-S3')),
   NOW(), 'transit', NOW())
ON CONFLICT (line_id) DO UPDATE SET upcoming = EXCLUDED.upcoming;

-- Piccadilly's link to National Rail (transit plan 5.1). MAN has no row in
-- `stations` here, so the stop page names it by its code.
INSERT INTO transit_rail_links (network, stop_id, crs, tiploc, kind, note, observed_at)
VALUES ('metrolink', '9400ZZMAPIC', 'MAN', 'MNCRPIC', 'interchange', NULL, NOW())
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A tiny timetable for /plan (plan.spec.ts and the plan screenshots in
-- visual.spec.ts), on the seed's service date. Made-up station codes (ZEA,
-- ZEC) and TIPLOCs, so no other page's data changes: they are in
-- `stanox_crs` only, not `stations`.
--   E2EPL3  ZEA 07:30 -> ZEC 08:20
--   E2EPL1  ZEA 08:00 -> ZEC 08:50
--   E2EPL2  ZEA 08:30 -> ZEC 09:20
-- and one on the next service date, 2026-09-18, for the overnight search
-- (both dates' trains: `acrossMidnight`):
--   E2EPL4  ZEA 00:10 -> ZEC 00:40
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EPLAN-ZEA', 'ZEA', 'E2EPLA', 'Fixture Junction', 1),
  ('E2EPLAN-ZEC', 'ZEC', 'E2EPLC', 'Fixture Central', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset)
VALUES
  ('2026-09-17', 'E2EPL3', 0, 'E2EPLA', 'origin', NULL, '07:30:00', 0),
  ('2026-09-17', 'E2EPL3', 1, 'E2EPLC', 'terminate', '08:20:00', NULL, 0),
  ('2026-09-17', 'E2EPL1', 0, 'E2EPLA', 'origin', NULL, '08:00:00', 0),
  ('2026-09-17', 'E2EPL1', 1, 'E2EPLC', 'terminate', '08:50:00', NULL, 0),
  ('2026-09-17', 'E2EPL2', 0, 'E2EPLA', 'origin', NULL, '08:30:00', 0),
  ('2026-09-17', 'E2EPL2', 1, 'E2EPLC', 'terminate', '09:20:00', NULL, 0),
  ('2026-09-18', 'E2EPL4', 0, 'E2EPLA', 'origin', NULL, '00:10:00', 0),
  ('2026-09-18', 'E2EPL4', 1, 'E2EPLC', 'terminate', '00:40:00', NULL, 0)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- More trains than one page of /plan lists, up to and past midnight
-- (plan.spec.ts), so the api says where the next page starts:
--   E2EPG1 to E2EPG7  ZUA 21:00 -> ZUB 21:40, then every 20 minutes
--   E2EPGS            ZUA 21:30 -> ZUB 22:50, overtaken by the 21:40
--   E2EPG8            ZUA 00:10 -> ZUB 00:50, still the 17th's train
--   E2EPG9            ZUA 00:20 -> ZUB 01:00, the 18th's own
-- Made-up codes in `stanox_crs` only, as above.
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EPAGE-ZUA', 'ZUA', 'E2EPGA', 'Fixture Pages', 1),
  ('E2EPAGE-ZUB', 'ZUB', 'E2EPGB', 'Fixture Midnight', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset)
VALUES
  ('2026-09-17', 'E2EPG1', 0, 'E2EPGA', 'origin', NULL, '21:00:00', 0),
  ('2026-09-17', 'E2EPG1', 1, 'E2EPGB', 'terminate', '21:40:00', NULL, 0),
  ('2026-09-17', 'E2EPG2', 0, 'E2EPGA', 'origin', NULL, '21:20:00', 0),
  ('2026-09-17', 'E2EPG2', 1, 'E2EPGB', 'terminate', '22:00:00', NULL, 0),
  ('2026-09-17', 'E2EPGS', 0, 'E2EPGA', 'origin', NULL, '21:30:00', 0),
  ('2026-09-17', 'E2EPGS', 1, 'E2EPGB', 'terminate', '22:50:00', NULL, 0),
  ('2026-09-17', 'E2EPG3', 0, 'E2EPGA', 'origin', NULL, '21:40:00', 0),
  ('2026-09-17', 'E2EPG3', 1, 'E2EPGB', 'terminate', '22:20:00', NULL, 0),
  ('2026-09-17', 'E2EPG4', 0, 'E2EPGA', 'origin', NULL, '22:00:00', 0),
  ('2026-09-17', 'E2EPG4', 1, 'E2EPGB', 'terminate', '22:40:00', NULL, 0),
  ('2026-09-17', 'E2EPG5', 0, 'E2EPGA', 'origin', NULL, '22:20:00', 0),
  ('2026-09-17', 'E2EPG5', 1, 'E2EPGB', 'terminate', '23:00:00', NULL, 0),
  ('2026-09-17', 'E2EPG6', 0, 'E2EPGA', 'origin', NULL, '22:40:00', 0),
  ('2026-09-17', 'E2EPG6', 1, 'E2EPGB', 'terminate', '23:20:00', NULL, 0),
  ('2026-09-17', 'E2EPG7', 0, 'E2EPGA', 'origin', NULL, '23:00:00', 0),
  ('2026-09-17', 'E2EPG7', 1, 'E2EPGB', 'terminate', '23:40:00', NULL, 0),
  ('2026-09-17', 'E2EPG8', 0, 'E2EPGA', 'origin', NULL, '00:10:00', 1),
  ('2026-09-17', 'E2EPG8', 1, 'E2EPGB', 'terminate', '00:50:00', NULL, 1),
  ('2026-09-18', 'E2EPG9', 0, 'E2EPGA', 'origin', NULL, '00:20:00', 0),
  ('2026-09-18', 'E2EPG9', 1, 'E2EPGB', 'terminate', '01:00:00', NULL, 0)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Two routes for /plan's Compare options (DS-196; plan.spec.ts), on the
-- seed's service date: the fast one calls at ZOS, the other at ZOC, 20
-- minutes slower, within the alternatives' detour bound.
--   E2EOP1  ZOA 08:00 -> ZOS 08:30 -> ZOD 09:00
--   E2EOP2  ZOA 08:05 -> ZOC 08:40 -> ZOD 09:20
-- Made-up codes in `stanox_crs` only, as above.
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EOPT-ZOA', 'ZOA', 'E2EOPA', 'Fixture Options', 1),
  ('E2EOPT-ZOS', 'ZOS', 'E2EOPS', 'Fixture Sidings', 1),
  ('E2EOPT-ZOC', 'ZOC', 'E2EOPC', 'Fixture Crossing', 1),
  ('E2EOPT-ZOD', 'ZOD', 'E2EOPD', 'Fixture Docks', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset)
VALUES
  ('2026-09-17', 'E2EOP1', 0, 'E2EOPA', 'origin', NULL, '08:00:00', 0),
  ('2026-09-17', 'E2EOP1', 1, 'E2EOPS', 'intermediate', '08:30:00', '08:31:00', 0),
  ('2026-09-17', 'E2EOP1', 2, 'E2EOPD', 'terminate', '09:00:00', NULL, 0),
  ('2026-09-17', 'E2EOP2', 0, 'E2EOPA', 'origin', NULL, '08:05:00', 0),
  ('2026-09-17', 'E2EOP2', 1, 'E2EOPC', 'intermediate', '08:40:00', '08:41:00', 0),
  ('2026-09-17', 'E2EOP2', 2, 'E2EOPD', 'terminate', '09:20:00', NULL, 0)
ON CONFLICT DO NOTHING;

-- Their operators, for /plan's operator filter (2026-10-31; plan.spec.ts):
-- the fast one VT, the other GR. No `tocs` rows, so the page shows the
-- codes themselves.
INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
VALUES
  ('2026-09-17', 'E2EOP1', 'train', 'VT', 'P'),
  ('2026-09-17', 'E2EOP2', 'train', 'GR', 'P')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A rail, tram, rail route for /plan (transit trip planning, DS-164;
-- plan.spec.ts, with ci.yml's API_TRIP_PLAN_TRANSIT_NETWORKS=metrolink),
-- on the seed's service date, riding the Blue Line tram already seeded
-- above (E2E-0702: Piccadilly 07:02 to Eccles 07:27):
--   E2ETR1  ZTA 06:20 -> MAN 06:50, then a walk to Piccadilly's tram stop
--   E2ETR2  ZTE 07:45 -> ZTB 08:15, after a walk from Eccles's tram stop
-- Made-up codes (ZTA, ZTB, ZTE) in `stanox_crs` only, and MAN's TIPLOC
-- (MAN has no `stations` row here, as above), so no page shows them. The
-- Eccles tram stop's link to ZTE is not on any screenshot. The same trains on
-- London's tomorrow, for journey-repeat.spec.ts.
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2ETRAM-ZTA', 'ZTA', 'E2ETRA', 'Fixture Tramway Junction', 1),
  ('E2ETRAM-ZTB', 'ZTB', 'E2ETRB', 'Fixture Tramway Central', 1),
  ('E2ETRAM-ZTE', 'ZTE', 'E2ETRE', 'Fixture Eccles Road', 1),
  ('E2ETRAM-MAN', 'MAN', 'MNCRPIC', 'MANCHESTER PICCADILLY', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset)
VALUES
  ('2026-09-17', 'E2ETR1', 0, 'E2ETRA', 'origin', NULL, '06:20:00', 0),
  ('2026-09-17', 'E2ETR1', 1, 'MNCRPIC', 'terminate', '06:50:00', NULL, 0),
  ('2026-09-17', 'E2ETR2', 0, 'E2ETRE', 'origin', NULL, '07:45:00', 0),
  ('2026-09-17', 'E2ETR2', 1, 'E2ETRB', 'terminate', '08:15:00', NULL, 0)
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset)
SELECT pg_temp.e2e_london_today() + 1, uid, seq, tiploc, kind, booked_arrival, booked_departure, day_offset
FROM schedule_calling_points_full
WHERE service_date = '2026-09-17' AND uid IN ('E2ETR1', 'E2ETR2')
ON CONFLICT DO NOTHING;

INSERT INTO transit_rail_links (network, stop_id, crs, tiploc, kind, note, observed_at)
VALUES ('metrolink', '9400ZZMAECC', 'ZTE', 'E2ETRE', 'interchange', NULL, NOW())
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A PLANNED three-leg journey for fixture-owner (journey-names.spec.ts and
-- the logged-in /journeys screenshot in visual.spec.ts): no leg has a
-- train yet, so there is no tracking data at all. Its row on /journeys
-- must name it from the first leg's origin (EUS) to the LAST leg's
-- destination (KGX), not the first leg's (MKC). EUS and KGX are the two
-- seeded `stations` rows, so both ends have names; MKC and PBO are not.
-- A fixed id far above the sequence so a spec's own POST /Journeys never
-- meets it (E2E_PLANNED_JOURNEY_ID, default 900001).
-- ---------------------------------------------------------------------
INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES (900001, 'fixture-owner', NULL, NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs
  (journey_id, leg_order, origin_crs, destination_crs, service_date, depart_after, match_mode)
VALUES
  (900001, 1, 'EUS', 'MKC', '2026-09-17', '08:00', 'unmatched'),
  (900001, 2, 'MKC', 'PBO', '2026-09-17', '10:00', 'unmatched'),
  (900001, 3, 'PBO', 'KGX', '2026-09-17', '12:00', 'unmatched')
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- ---------------------------------------------------------------------
-- Three trains on London's tomorrow, the day after and the one after that,
-- for the mid-journey changes flow (journey-mid-change.spec.ts: "I missed
-- this train", take another, Undo), which needs trains still to run.
-- London's date is what the specs ask for (the database's CURRENT_DATE is
-- UTC, a day behind London from 23:00 to midnight UTC while BST is in
-- force). The specs use tomorrow and the day after (recently-deleted.spec.ts
-- and journey-repeat.spec.ts, the day after); a run that crosses London
-- midnight after seeding has each a day closer, so three days are seeded. Made-up codes (ZMA, ZMB) and TIPLOCs in
-- `stanox_crs` only, as the /plan fixture above, so no other page changes.
--   E2EMJ1  ZMA 09:00 -> ZMB 09:40
--   E2EMJ2  ZMA 09:30 -> ZMB 10:10
--   E2EMJ3  ZMA 10:00 -> ZMB 10:40
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EMJ-ZMA', 'ZMA', 'E2EMJA', 'Fixture Halt', 1),
  ('E2EMJ-ZMB', 'ZMB', 'E2EMJB', 'Fixture Parkway', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure,
   public_arrival, public_departure, day_offset, can_board, can_alight)
SELECT d.service_date, uid, seq, tiploc, kind, arr::time, dep::time, arr::time, dep::time, 0,
       TRUE, TRUE
FROM (SELECT pg_temp.e2e_london_today() + n AS service_date
      FROM (VALUES (1), (2), (3)) AS o (n)) AS d
CROSS JOIN (VALUES
  ('E2EMJ1', 0, 'E2EMJA', 'origin', NULL, '09:00'),
  ('E2EMJ1', 1, 'E2EMJB', 'terminate', '09:40', NULL),
  ('E2EMJ2', 0, 'E2EMJA', 'origin', NULL, '09:30'),
  ('E2EMJ2', 1, 'E2EMJB', 'terminate', '10:10', NULL),
  ('E2EMJ3', 0, 'E2EMJA', 'origin', NULL, '10:00'),
  ('E2EMJ3', 1, 'E2EMJB', 'terminate', '10:40', NULL)
) AS t (uid, seq, tiploc, kind, arr, dep)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A two-leg route on London's tomorrow, the day after and the one after, for "Track
-- this journey again" and "Move this journey" (journey-repeat.spec.ts),
-- changing at ZRB. Each day's timetable is published
-- (`schedule_destination_departures`), which the repeat route checks
-- before it plans. Not today: /trains would find today's timetable
-- published. A stack seeded before London midnight and used after it has
-- tomorrow's become today's, so visual.spec.ts answers the
-- `trains-searched` shot's search itself rather than rely on this. Just
-- after midnight, so "track
-- again" starts on tomorrow, whenever the spec runs. A run that crosses
-- London midnight after seeding has the day after become the third, hence
-- three days. Made-up codes (ZRA,
-- ZRB, ZRC) and TIPLOCs in `stanox_crs` only, as the /plan fixture above.
--   E2ERP1  ZRA 00:05 -> ZRB 00:35  (SW)   E2ERP2  ZRB 00:45 -> ZRC 01:15  (SN)
--   E2ERP3  ZRA 01:05 -> ZRB 01:35  (SW)   E2ERP4  ZRB 01:45 -> ZRC 02:15  (SN)
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2ERP-ZRA', 'ZRA', 'E2ERPA', 'Fixture Again', 1),
  ('E2ERP-ZRB', 'ZRB', 'E2ERPB', 'Fixture Change', 1),
  ('E2ERP-ZRC', 'ZRC', 'E2ERPC', 'Fixture End', 1)
ON CONFLICT (stanox) DO NOTHING;

WITH days AS (
  SELECT pg_temp.e2e_london_today() + n AS service_date
  FROM (VALUES (1), (2), (3)) AS o (n)
), trains (uid, origin_tiploc, origin_crs, destination_tiploc, destination_crs, dep, arr, operator) AS (
  VALUES
    ('E2ERP1', 'E2ERPA', 'ZRA', 'E2ERPB', 'ZRB', '00:05', '00:35', 'SW'),
    ('E2ERP2', 'E2ERPB', 'ZRB', 'E2ERPC', 'ZRC', '00:45', '01:15', 'SN'),
    ('E2ERP3', 'E2ERPA', 'ZRA', 'E2ERPB', 'ZRB', '01:05', '01:35', 'SW'),
    ('E2ERP4', 'E2ERPB', 'ZRB', 'E2ERPC', 'ZRC', '01:45', '02:15', 'SN')
), points AS (
  INSERT INTO schedule_calling_points_full
    (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure,
     public_arrival, public_departure, day_offset, can_board, can_alight)
  SELECT d.service_date, t.uid, p.seq, p.tiploc, p.kind, p.arr::time, p.dep::time, p.arr::time,
         p.dep::time, 0, TRUE, TRUE
  FROM days d CROSS JOIN trains t
  CROSS JOIN LATERAL (VALUES
    (0, t.origin_tiploc, 'origin', NULL, t.dep),
    (1, t.destination_tiploc, 'terminate', t.arr, NULL)
  ) AS p (seq, tiploc, kind, arr, dep)
  ON CONFLICT DO NOTHING
), services AS (
  INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
  SELECT d.service_date, t.uid, 'train', t.operator, 'P' FROM days d CROSS JOIN trains t
  ON CONFLICT DO NOTHING
)
INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, destination_arrival, public_destination_arrival, operator_atoc)
SELECT d.service_date, t.destination_crs, t.dep::time, t.uid, t.origin_crs, t.origin_crs, 0,
       t.dep::time, t.arr::time, t.arr::time, t.operator
FROM days d CROSS JOIN trains t
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- The train finder's operator filter and train day (list-filters.spec.ts):
-- at a station nothing else uses (ZFX), on the seed's 2099-01-05, two c2c
-- departures either side of midnight -- the 00:30 is still 2099-01-05's
-- train (day_offset 1) -- and one with no operator.
-- ---------------------------------------------------------------------
INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, operator_atoc)
VALUES
  ('2099-01-05', 'KGX', '22:30', 'W61001', 'ZFX', 'ZFX', 0, '22:30', 'CC'),
  ('2099-01-05', 'KGX', '23:00', 'W61002', 'ZFX', 'ZFX', 0, '23:00', NULL),
  ('2099-01-05', 'KGX', '00:30', 'W61003', 'ZFX', 'ZFX', 1, '00:30', 'CC')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- The Trains section's views (trains.spec.ts), at stations nothing else
-- uses, on the seed's 2099-01-05: W62001, headcode 2Z42, leaves ZFA at
-- 10:00, calls at ZFB (arrives 10:28, leaves 10:30) and terminates at ZFC
-- at 11:00. A station's departures (ZFA), its arrivals (ZFB, and ZFC for a
-- terminating train), the trains between two stations (ZFA to ZFC) and
-- the headcode lookup all find it.
-- ---------------------------------------------------------------------
INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, calling_point_arrival, destination_arrival,
   public_destination_arrival, operator_atoc, headcode)
VALUES
  ('2099-01-05', 'ZFC', '10:00', 'W62001', 'ZFA', 'ZFA', 0, '10:00', NULL, '11:00', '11:00', 'CC', '2Z42'),
  ('2099-01-05', 'ZFC', '10:30', 'W62001', 'ZFB', 'ZFA', 0, '10:30', '10:28', '11:00', '11:00', 'CC', '2Z42')
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, headcode, operator_atoc, stp)
VALUES ('2099-01-05', 'W62001', 'train', '2Z42', 'CC', 'P')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- The /trains advanced options (trains.spec.ts, DS-210), at stations
-- nothing else uses, on the seed's 2099-01-05: W62003 leaves ZGA at 10:00,
-- calls at ZGB (arrives 10:20, leaves 10:22), runs through ZGJ without
-- stopping (a passing point) and terminates at ZGC at 10:50. Made-up codes
-- and TIPLOCs in `stanox_crs` only, as the /plan fixture above.
-- ---------------------------------------------------------------------
INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EADV-ZGA', 'ZGA', 'E2EADVA', 'Fixture Lane', 1),
  ('E2EADV-ZGB', 'ZGB', 'E2EADVB', 'Fixture Bridge', 1),
  ('E2EADV-ZGJ', 'ZGJ', 'E2EADVJ', 'Fixture Junction', 1),
  ('E2EADV-ZGC', 'ZGC', 'E2EADVC', 'Fixture Cross', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure,
   public_arrival, public_departure, day_offset, can_board, can_alight)
VALUES
  ('2099-01-05', 'W62003', 0, 'E2EADVA', 'origin', NULL, '10:00', NULL, '10:00', 0, TRUE, FALSE),
  ('2099-01-05', 'W62003', 1, 'E2EADVB', 'intermediate', '10:20', '10:22', '10:20', '10:22', 0, TRUE, TRUE),
  ('2099-01-05', 'W62003', 2, 'E2EADVJ', 'intermediate', NULL, NULL, NULL, NULL, 0, TRUE, TRUE),
  ('2099-01-05', 'W62003', 3, 'E2EADVC', 'terminate', '10:50', NULL, '10:50', NULL, 0, FALSE, TRUE)
ON CONFLICT DO NOTHING;

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, calling_point_arrival, destination_arrival,
   public_destination_arrival, operator_atoc)
VALUES
  ('2099-01-05', 'ZGC', '10:00', 'W62003', 'ZGA', 'ZGA', 0, '10:00', NULL, '10:50', '10:50', 'CC'),
  ('2099-01-05', 'ZGC', '10:22', 'W62003', 'ZGB', 'ZGA', 0, '10:22', '10:20', '10:50', '10:50', 'CC')
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
VALUES ('2099-01-05', 'W62003', 'train', 'CC', 'P')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Two TfL stops for the /tfl/stops/{id} page (DS-136, tfl-stop.spec.ts and
-- the `tfl-stop` visual baseline). The api asks TFL_BASE_URL for their
-- arrivals; the frontend-e2e job points it at scripts/tfl-arrivals-stub.py,
-- which answers King's Cross St. Pancras with a fixed board and Russell
-- Square with a 503. King's Cross links its National Rail station (KGX,
-- above) through the hub crosswalk. No `tfl-*` line_status rows: they
-- would join the /status and /lines baselines, so the page lists the
-- lines as links.
-- ---------------------------------------------------------------------
INSERT INTO tfl_stops (stop_id, name, search_name, modes, lines, hub_code, latitude, longitude, fetched_at)
VALUES
  ('940GZZLUKSX', 'King''s Cross St. Pancras', 'kings cross st pancras', '{tube}',
   '[{"id": "victoria", "name": "Victoria"}, {"id": "piccadilly", "name": "Piccadilly"}]', 'HUBKGX', 51.5302, -0.1238, NOW()),
  ('940GZZLURSQ', 'Russell Square', 'russell square', '{tube}',
   '[{"id": "piccadilly", "name": "Piccadilly"}]', NULL, 51.5231, -0.1243, NOW())
ON CONFLICT (stop_id) DO NOTHING;

-- Walthamstow Central, the end of journey-timetabled-leg.spec.ts's Victoria
-- line ride from King's Cross (DS-237): a timetabled leg's stops must be
-- TfL stops. The stub answers it with a 503; no page or baseline shows it.
INSERT INTO tfl_stops (stop_id, name, search_name, modes, lines, hub_code, latitude, longitude, fetched_at)
VALUES
  ('940GZZLUWWL', 'Walthamstow Central', 'walthamstow central', '{tube}',
   '[{"id": "victoria", "name": "Victoria"}]', NULL, 51.5830, -0.0199, NOW())
ON CONFLICT (stop_id) DO NOTHING;

INSERT INTO tfl_stop_crs (stop_id, crs, source)
VALUES ('940GZZLUKSX', 'KGX', 'hub')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A part-cancelled train (DS-181): W81181 on 2099-01-06 (in 2099, so the date never nears "today" and the
-- api's provisional-timetable banner always shows; far from every
-- other fixture date, King's Cross to Edinburgh, left King's Cross and
-- reached York, then cancelled en route at York (TRUST 0002 at
-- fixture STANOX 99811, code IB: "Points failure (including no fault
-- found)"). Its York and Edinburgh are fixture TIPLOCs and codes (ZYK,
-- ZED) named through `tiploc_locations`, so no other page's stations or
-- names change.
-- The public train page reads "Terminates at York" with the reason, and
-- strikes Edinburgh through (e2e/train-cancellation.spec.ts, the
-- `train-part-cancelled` visual). Untracked, so no list page changes.
-- ---------------------------------------------------------------------
INSERT INTO trains (train_uid, service_date, origin_crs, scheduled_departure, destination_crs, calling_points, matched_line_id, schedule_matched_at, train_id, resolved_at, created_at)
VALUES (
    'W81181', '2099-01-06', 'KGX', '2099-01-06T09:00:00Z', 'ZED',
    '[{"tiploc":"KNGX","kind":"Origin","bookedArrival":null,"bookedDeparture":"09:00:00","publicDeparture":"09:00:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSYORK","kind":"Intermediate","bookedArrival":"10:55:00","bookedDeparture":"10:57:00","publicArrival":"10:55:00","publicDeparture":"10:57:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSEDIN","kind":"Terminate","bookedArrival":"13:30:00","bookedDeparture":null,"publicArrival":"13:30:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0}]'::jsonb,
    'lner-ecml', NOW(), 'TRUST-FIXTURE-81', NOW(), NOW()
)
ON CONFLICT (train_uid, service_date) DO UPDATE SET
  train_id = EXCLUDED.train_id, calling_points = EXCLUDED.calling_points,
  matched_line_id = EXCLUDED.matched_line_id, schedule_matched_at = EXCLUDED.schedule_matched_at,
  resolved_at = EXCLUDED.resolved_at;

INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES ('99811', 'ZYK', 'ZDSYORK', 'York', 1), ('99812', 'ZED', 'ZDSEDIN', 'Edinburgh', 1)
ON CONFLICT DO NOTHING;

INSERT INTO tiploc_locations (tiploc, location_type, name, display_name, source_sequence)
VALUES ('ZDSYORK', 'station', 'York', 'York', 1), ('ZDSEDIN', 'station', 'Edinburgh', 'Edinburgh', 1)
ON CONFLICT DO NOTHING;

WITH t AS (SELECT id FROM trains WHERE train_uid = 'W81181' AND service_date = '2099-01-06')
INSERT INTO train_current_state (status, last_reported_location, last_event_type, delay_minutes, updated_at, trains_id, event_time)
SELECT 'cancelled', 'ZYK', 'ARRIVAL', 3, NOW(), t.id, '2099-01-06T10:58:00Z'
FROM t
ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO UPDATE SET
  status = EXCLUDED.status, last_reported_location = EXCLUDED.last_reported_location,
  last_event_type = EXCLUDED.last_event_type, delay_minutes = EXCLUDED.delay_minutes,
  updated_at = EXCLUDED.updated_at;

WITH t AS (SELECT id FROM trains WHERE train_uid = 'W81181' AND service_date = '2099-01-06')
INSERT INTO train_movement_events (dedup_key, msg_type, event_type, loc_stanox, loc_crs, planned_timestamp, actual_timestamp, gbtt_timestamp, variation_status, raw_body, received_at, trains_id)
SELECT * FROM (VALUES
  ('FIXTURE-DS181-1', '0003', 'DEPARTURE', '99001', 'KGX', '2099-01-06T09:00:00Z'::timestamptz, '2099-01-06T09:01:00Z'::timestamptz, '2099-01-06T09:00:00Z'::timestamptz, 'LATE', '{}'::jsonb, NOW(), (SELECT id FROM t)),
  ('FIXTURE-DS181-2', '0003', 'ARRIVAL', '99811', 'ZYK', '2099-01-06T10:55:00Z'::timestamptz, '2099-01-06T10:58:00Z'::timestamptz, '2099-01-06T10:55:00Z'::timestamptz, 'LATE', '{}'::jsonb, NOW(), (SELECT id FROM t))
) AS v
ON CONFLICT DO NOTHING;

WITH t AS (SELECT id FROM trains WHERE train_uid = 'W81181' AND service_date = '2099-01-06')
INSERT INTO train_reasons (trains_id, msg_type, reason_code, canx_type, loc_stanox, event_at)
SELECT t.id, '0002', 'IB', 'EN ROUTE', '99811', '2099-01-06T11:05:00Z' FROM t
ON CONFLICT (trains_id, msg_type) DO UPDATE SET
  reason_code = EXCLUDED.reason_code, canx_type = EXCLUDED.canx_type,
  loc_stanox = EXCLUDED.loc_stanox, event_at = EXCLUDED.event_at;

-- ---------------------------------------------------------------------
-- A journey leg that boards and alights partway along its train
-- (journey-leg-progress.spec.ts): W90901 on 2099-02-02 calls at five
-- fixture stations, ZLA to ZLE, and fixture-member's journey 900002 rides
-- it from ZLB to ZLD. The train has left ZLA and been reported there, so
-- the leg hasn't started: its progress line shows ZLB to ZLD only, as
-- not started, and its calling points show ZLB to ZLD with ZLA and ZLE
-- behind "Earlier stops" and "Later stops" toggles. Reached through an
-- unlisted share link (the RAW token is in the spec; this row stores its
-- SHA-256 hex digest, as for the group invite above), so it appears on no
-- list page or screenshot. Fixture TIPLOCs and codes named through
-- `stanox_crs` and `tiploc_locations` only, as for W81181 above.
-- ---------------------------------------------------------------------
INSERT INTO trains (train_uid, service_date, origin_crs, scheduled_departure, destination_crs, calling_points, train_id, resolved_at, created_at)
VALUES (
    'W90901', '2099-02-02', 'ZLA', '2099-02-02T09:00:00Z', 'ZLE',
    '[{"tiploc":"ZDSLPA","kind":"Origin","bookedArrival":null,"bookedDeparture":"09:00:00","publicDeparture":"09:00:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSLPB","kind":"Intermediate","bookedArrival":"09:20:00","bookedDeparture":"09:21:00","publicArrival":"09:20:00","publicDeparture":"09:21:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSLPC","kind":"Intermediate","bookedArrival":"09:40:00","bookedDeparture":"09:41:00","publicArrival":"09:40:00","publicDeparture":"09:41:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSLPD","kind":"Intermediate","bookedArrival":"10:00:00","bookedDeparture":"10:01:00","publicArrival":"10:00:00","publicDeparture":"10:01:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0},{"tiploc":"ZDSLPE","kind":"Terminate","bookedArrival":"10:20:00","bookedDeparture":null,"publicArrival":"10:20:00","isHalfMinuteArrival":false,"isHalfMinuteDeparture":false,"dayOffset":0}]'::jsonb,
    'TRUST-FIXTURE-90', NOW(), NOW()
)
ON CONFLICT (train_uid, service_date) DO UPDATE SET
  train_id = EXCLUDED.train_id, calling_points = EXCLUDED.calling_points, resolved_at = EXCLUDED.resolved_at;

INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('99901', 'ZLA', 'ZDSLPA', 'Fixture Ashby', 1),
  ('99902', 'ZLB', 'ZDSLPB', 'Fixture Brook', 1),
  ('99903', 'ZLC', 'ZDSLPC', 'Fixture Cross', 1),
  ('99904', 'ZLD', 'ZDSLPD', 'Fixture Dale', 1),
  ('99905', 'ZLE', 'ZDSLPE', 'Fixture End', 1)
ON CONFLICT DO NOTHING;

INSERT INTO tiploc_locations (tiploc, location_type, name, display_name, source_sequence)
VALUES
  ('ZDSLPA', 'station', 'Fixture Ashby', 'Fixture Ashby', 1),
  ('ZDSLPB', 'station', 'Fixture Brook', 'Fixture Brook', 1),
  ('ZDSLPC', 'station', 'Fixture Cross', 'Fixture Cross', 1),
  ('ZDSLPD', 'station', 'Fixture Dale', 'Fixture Dale', 1),
  ('ZDSLPE', 'station', 'Fixture End', 'Fixture End', 1)
ON CONFLICT DO NOTHING;

WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W90901' AND service_date = '2099-02-02'
)
INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-member', '2099-02-02', 'ZLB', 'ZLD', 'resolved', NOW(), t.id, FALSE
FROM t
WHERE NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id);

WITH t AS (
  SELECT id FROM trains WHERE train_uid = 'W90901' AND service_date = '2099-02-02'
)
INSERT INTO train_current_state (status, last_reported_location, last_event_type, delay_minutes, updated_at, trains_id, event_time)
SELECT 'en_route', 'Fixture Ashby', 'DEPARTURE', 0, NOW(), t.id, NOW()
FROM t
ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO UPDATE SET
  status = EXCLUDED.status, last_reported_location = EXCLUDED.last_reported_location, updated_at = EXCLUDED.updated_at;

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES (900002, 'fixture-member', 'Fixture partway ride', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

WITH sub AS (
  SELECT ts.id FROM train_subscriptions ts
  JOIN trains t ON t.id = ts.trains_id
  WHERE t.train_uid = 'W90901' AND t.service_date = '2099-02-02' AND ts.user_id = 'fixture-member'
)
INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT 900002, 1, 'ZLB', 'ZLD', '2099-02-02', sub.id, 'manual'
FROM sub
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO unlisted_links (token_hash, resource_type, resource_id, created_by, created_at, expires_at)
VALUES (encode(sha256(convert_to('fixture-leg-progress-token-12345', 'UTF8')), 'hex'), 'journey', '900002', 'fixture-member', NOW(), NOW() + INTERVAL '30 days')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Island of Ireland: a few Iarnród Éireann and NI Railways stations and
-- lines, and one live board (the /island-of-ireland pages,
-- docs/superpowers/specs/2026-11-04-island-of-ireland-pages-design.md;
-- e2e/ireland.spec.ts). Names are the display names the api serves (NI
-- Railways' tidied, the source's spelling in raw_name). Dublin Connolly has
-- the live code CNLLY, and its board is keyed by that code, as the poller
-- keys it; the departures route resolves the catalogue id through it.
-- Belfast Grand Central has no live code, so its page says it has no
-- board. The departures are stored as the poller writes them (snake_case);
-- their times are fixed, the page shows them as given.
-- ---------------------------------------------------------------------
INSERT INTO island_of_ireland_stations (id, name, network, latitude, longitude, live_code, raw_name)
VALUES
  ('8220IR0007', 'Dublin Connolly', 'republic-of-ireland', 53.3531, -6.2461, 'CNLLY', NULL),
  ('8300IR0074', 'Drogheda', 'republic-of-ireland', 53.7123, -6.3355, 'DGHDA', NULL),
  ('7020IR2162', 'Belfast Grand Central', 'republic-of-ireland', 54.5953, -5.9395, NULL, NULL),
  ('nir-belfast-central', 'Lanyon Place', 'northern-ireland', 54.5954, -5.9178, NULL, 'BELFAST - CENTRAL RAIL STATION'),
  ('nir-holywood', 'Holywood', 'northern-ireland', 54.6378, -5.8391, NULL, 'HOLLYWOOD RAIL HALT'),
  ('nir-bangor', 'Bangor', 'northern-ireland', 54.6600, -5.6697, NULL, 'BANGOR RAIL STATION'),
  ('nir-l-derry', 'Derry~Londonderry', 'northern-ireland', 54.9939, -7.3132, NULL, 'L''DERRY RAIL STATION')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name, network = EXCLUDED.network, live_code = EXCLUDED.live_code, raw_name = EXCLUDED.raw_name;

INSERT INTO island_of_ireland_lines (id, name, short_name, network, agency, color, text_color, stations)
VALUES
  ('DUB-BFT', 'Dublin - Belfast', NULL, 'republic-of-ireland', 'Iarnród Éireann / Irish Rail', '#00843D', '#FFFFFF',
   '["8220IR0007", "8300IR0074", "7020IR2162"]'),
  ('DUB-DRO/DUN', 'Dublin - Drogheda/Dundalk', NULL, 'republic-of-ireland', 'Iarnród Éireann / Irish Rail', NULL, NULL,
   '["8220IR0007", "8300IR0074"]'),
  ('nir-bangor-line', 'Bangor Line', NULL, 'northern-ireland', 'NI Railways', NULL, NULL,
   '["nir-belfast-central", "nir-holywood", "nir-bangor"]')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name, agency = EXCLUDED.agency, color = EXCLUDED.color, text_color = EXCLUDED.text_color,
  stations = EXCLUDED.stations;

INSERT INTO island_of_ireland_station_samples (station_id, network, polled_at, departures)
VALUES (
  'CNLLY',
  'republic-of-ireland',
  NOW(),
  '[{"train_code": "A101", "origin": "Dublin Connolly", "destination": "Belfast Grand Central",
     "scheduled_departure": "08:00", "expected_departure": "08:05", "late_minutes": 5,
     "status": "En Route", "due_in_minutes": 12, "train_date": "2026-09-17",
     "origin_time": "08:00", "destination_time": "10:10"},
    {"train_code": "D802", "origin": "Dublin Connolly", "destination": "Drogheda",
     "scheduled_departure": "08:10", "expected_departure": "08:10", "late_minutes": 0,
     "status": "No Information", "due_in_minutes": 22, "train_date": "2026-09-17",
     "origin_time": "08:10", "destination_time": "08:55"}]'
)
ON CONFLICT (station_id) DO UPDATE SET polled_at = EXCLUDED.polled_at, departures = EXCLUDED.departures;

-- The board history by train (the train pages,
-- docs/superpowers/specs/2026-11-05-irish-rail-train-tracking-design.md
-- §9): A101 is reporting, 5 min late, seen at Connolly, Drogheda and
-- Belfast (a live code the catalogue's Belfast Grand Central doesn't carry,
-- so that call is named from the live station list and not linked); D802
-- has no report yet. A train counts as "not seen recently" half an hour after
-- it was last seen, so these are last seen half a day ahead of the seeding: a
-- long run, or a second one on the same stack, still finds them reporting.
INSERT INTO island_of_ireland_live_stations (code, name, latitude, longitude, fetched_at)
VALUES
  ('CNLLY', 'Dublin Connolly', 53.3531, -6.2461, NOW()),
  ('DGHDA', 'Drogheda', 53.7123, -6.3355, NOW()),
  ('BFSTC', 'Belfast', 54.6123, -5.91744, NOW())
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, fetched_at = EXCLUDED.fetched_at;

INSERT INTO island_of_ireland_trains
  (network, train_code, train_date, origin, destination, origin_time, destination_time, status,
   late_minutes, last_location, first_seen_at, last_seen_at, changed_at)
VALUES
  ('republic-of-ireland', 'A101', '2026-09-17', 'Dublin Connolly', 'Belfast Grand Central', '08:00', '10:10',
   'En Route', 5, 'Departed Dublin Connolly', NOW() - INTERVAL '90 minutes', NOW() + INTERVAL '12 hours', NOW()),
  ('republic-of-ireland', 'D802', '2026-09-17', 'Dublin Connolly', 'Drogheda', '08:10', '08:55',
   'No Information', 0, NULL, NOW() - INTERVAL '60 minutes', NOW() + INTERVAL '12 hours', NOW())
ON CONFLICT (network, train_code, train_date) DO UPDATE SET
  status = EXCLUDED.status, late_minutes = EXCLUDED.late_minutes, last_location = EXCLUDED.last_location,
  last_seen_at = EXCLUDED.last_seen_at, changed_at = EXCLUDED.changed_at;

INSERT INTO island_of_ireland_train_calls
  (network, train_code, train_date, station_code, scheduled_arrival, scheduled_departure, expected_arrival,
   expected_departure, late_minutes, first_seen_at, changed_at)
VALUES
  ('republic-of-ireland', 'A101', '2026-09-17', 'CNLLY', NULL, '08:00', NULL, '08:05', 5, NOW(), NOW()),
  ('republic-of-ireland', 'A101', '2026-09-17', 'DGHDA', '08:30', '08:31', '08:35', '08:36', 5, NOW(), NOW()),
  ('republic-of-ireland', 'A101', '2026-09-17', 'BFSTC', '10:10', NULL, '10:15', NULL, 5, NOW(), NOW()),
  ('republic-of-ireland', 'D802', '2026-09-17', 'CNLLY', NULL, '08:10', NULL, '08:10', 0, NOW(), NOW())
ON CONFLICT (network, train_code, train_date, station_code) DO UPDATE SET changed_at = EXCLUDED.changed_at;

-- Tracking Iarnród Éireann trains (2b and 4 of the same design).
--
-- A102 runs on Dublin's date at the seeding and the day after, so
-- ireland.spec.ts can track it from its page whichever of the two is
-- Dublin's today when it runs (`POST /Journeys/irish-train` takes today or
-- yesterday only: a run that crosses Dublin's midnight after the seeding
-- tracks the second date); the spec stops tracking it again at the end.
INSERT INTO island_of_ireland_trains
  (network, train_code, train_date, origin, destination, origin_time, destination_time, status,
   late_minutes, last_location, first_seen_at, last_seen_at, changed_at)
SELECT 'republic-of-ireland', 'A102', pg_temp.e2e_dublin_today() + n, 'Dublin Connolly', 'Drogheda',
   '09:00', '09:45', 'En Route', 2, 'Departed Dublin Connolly', NOW() - INTERVAL '30 minutes', NOW() + INTERVAL '12 hours', NOW()
FROM generate_series(0, 1) AS d (n)
ON CONFLICT (network, train_code, train_date) DO UPDATE SET
  last_seen_at = EXCLUDED.last_seen_at, changed_at = EXCLUDED.changed_at;

INSERT INTO island_of_ireland_train_calls
  (network, train_code, train_date, station_code, scheduled_arrival, scheduled_departure, expected_arrival,
   expected_departure, late_minutes, first_seen_at, changed_at)
SELECT 'republic-of-ireland', 'A102', pg_temp.e2e_dublin_today() + d.n, c.station_code, c.arr, c.dep, c.exp_arr,
   c.exp_dep, 2, NOW(), NOW()
FROM generate_series(0, 1) AS d (n)
CROSS JOIN (VALUES
  ('CNLLY', NULL, '09:00', NULL, '09:02'),
  ('DGHDA', '09:45', NULL, '09:47', NULL)
) AS c (station_code, arr, dep, exp_arr, exp_dep)
ON CONFLICT (network, train_code, train_date, station_code) DO UPDATE SET changed_at = EXCLUDED.changed_at;

-- fixture-member tracks A101 (ie:A101, as the track route makes it: the
-- boards' end names, no CRS, a subscription bound at once and tracked
-- from Connolly, a one-leg journey with no codes) and shares the journey
-- and the train into fixture-group-1: the group page names it by its
-- boards and links it to its Irish page. Its state is the writer's, as
-- derived from A101's board history.
INSERT INTO trains (train_uid, service_date, origin_name, destination_name, scheduled_departure, created_at)
VALUES ('ie:A101', '2026-09-17', 'Dublin Connolly', 'Belfast Grand Central', '2026-09-17T07:00:00Z', NOW())
ON CONFLICT (train_uid, service_date) DO NOTHING;

INSERT INTO train_current_state (trains_id, status, last_reported_location, last_event_type, delay_minutes, event_time)
SELECT t.id, 'en_route', 'Dublin Connolly', 'DEPARTURE', 5, NOW()
FROM trains t
WHERE t.train_uid = 'ie:A101' AND t.service_date = '2026-09-17'
ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO NOTHING;

INSERT INTO train_subscriptions (user_id, service_date, resolution_status, tracked_at, trains_id, notifications_enabled, pin_origin_ref)
SELECT 'fixture-member', '2026-09-17', 'resolved', NOW(), t.id, TRUE, 'ie:CNLLY'
FROM trains t
WHERE t.train_uid = 'ie:A101' AND t.service_date = '2026-09-17'
  AND NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id AND ts.user_id = 'fixture-member');

INSERT INTO journeys (id, user_id, created_at, updated_at)
VALUES (900121, 'fixture-member', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, service_date, train_subscription_id, match_mode)
SELECT 900121, 1, '2026-09-17', ts.id, 'manual'
FROM train_subscriptions ts
JOIN trains t ON t.id = ts.trains_id
WHERE t.train_uid = 'ie:A101' AND t.service_date = '2026-09-17' AND ts.user_id = 'fixture-member'
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO group_journeys (group_id, journey_id, added_by, added_at)
VALUES ('fixture-group-1', 900121, 'fixture-member', NOW())
ON CONFLICT DO NOTHING;

INSERT INTO group_trains (group_id, train_subscription_id, added_by, added_at)
SELECT 'fixture-group-1', ts.id, 'fixture-member', NOW()
FROM train_subscriptions ts
JOIN trains t ON t.id = ts.trains_id
WHERE t.train_uid = 'ie:A101' AND t.service_date = '2026-09-17' AND ts.user_id = 'fixture-member'
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A regular journey and its return for fixture-owner (regular journeys
-- design §4.6): London Kings Cross to London Euston (the seed's two
-- named stations), leave after 09:00 on weekdays, back at 17:30, linked as a pair. The visual spec shoots the
-- Regular journeys list with it (its "Next:" date follows the server's
-- clock and is masked). Fixed ids, as the seed's journeys have.
-- A pair is one card, `[outbound, return]`, the outbound being the template
-- made first by `created_at` (frontend/lib/regularJourneys.ts,
-- regularJourneyCards); on a tie it is the one the api lists second, and the
-- api's order (last use, then created_at, no id tie-break) is the plan's to
-- pick. So each has its own created_at: the Kings Cross outbound at 08:00, the
-- Euston return a minute later, and the card reads Kings Cross first. Journey
-- 900203 below (of 900201, dated 08:00) is no newer than 08:00, so it doesn't
-- change either template's last use.
INSERT INTO journey_templates
  (id, user_id, custom_name, days_of_week, active, default_match_mode, origin_crs, destination_crs,
   target_kind, target_time, usual_itinerary, created_at, updated_at)
VALUES
  (900201, 'fixture-owner', NULL, 31, TRUE, 'manual', 'KGX', 'EUS', 'depart_after', '09:00',
   '{"legs": [{"kind": "train", "trainUid": "W90201", "originCrs": "KGX", "destinationCrs": "EUS", "departs": "09:00:00", "departsDayOffset": 0, "arrives": "11:00:00", "arrivesDayOffset": 0}]}',
   '2026-09-01T08:00:00Z', '2026-09-01T08:00:00Z'),
  (900202, 'fixture-owner', NULL, 31, TRUE, 'manual', 'EUS', 'KGX', 'depart_after', '17:30',
   '{"legs": [{"kind": "train", "trainUid": "W90202", "originCrs": "EUS", "destinationCrs": "KGX", "departs": "17:30:00", "departsDayOffset": 0, "arrives": "19:30:00", "arrivesDayOffset": 0}]}',
   '2026-09-01T08:01:00Z', '2026-09-01T08:01:00Z')
ON CONFLICT (id) DO NOTHING;

UPDATE journey_templates
SET paired_template_id = CASE id WHEN 900201 THEN 900202 ELSE 900201 END
WHERE id IN (900201, 900202);

INSERT INTO journey_template_legs (template_id, leg_order, origin_crs, destination_crs, depart_after, depart_before)
SELECT v.template_id, 1, v.origin_crs, v.destination_crs, v.depart_after::time, v.depart_before::time
FROM (VALUES (900201, 'KGX', 'EUS', '08:55', '09:05'), (900202, 'EUS', 'KGX', '17:25', '17:35'))
  AS v (template_id, origin_crs, destination_crs, depart_after, depart_before)
WHERE NOT EXISTS (SELECT 1 FROM journey_template_legs l WHERE l.template_id = v.template_id);

-- ---------------------------------------------------------------------
-- A journey of that regular journey (900201) in remind mode, with the
-- day's train the api's plan sweep suggested (regular journeys design
-- §6.6): the usual 09:00 and two other trains. On a far-off date, so it
-- has never started and the card stays; the sweep is off in e2e, so
-- nothing replans it. regular-journeys.spec.ts answers its "Track this
-- train" itself, so the visual spec always shoots it untouched.
INSERT INTO journeys
  (id, user_id, created_at, updated_at, source_template_id, regular_plan, regular_plan_status,
   regular_plan_marker, regular_planned_at)
VALUES
  (900203, 'fixture-owner', '2026-09-01T08:00:00Z', '2026-09-01T08:00:00Z', 900201,
   $plan${
     "reason": "usual",
     "choice": {"departure": "2099-03-02T09:00:00Z", "arrival": "2099-03-02T11:00:00Z", "changeCount": 0,
       "legs": [{"kind": "train", "trainUid": "W90201", "serviceDate": "2099-03-02",
         "originCrs": "KGX", "originName": "London Kings Cross", "destinationCrs": "EUS",
         "destinationName": "London Euston", "departure": "2099-03-02T09:00:00Z",
         "arrival": "2099-03-02T11:00:00Z", "operator": "GR", "operatorName": "LNER"}]},
     "alternatives": [
       {"departure": "2099-03-02T09:15:00Z", "arrival": "2099-03-02T11:10:00Z", "changeCount": 0,
         "legs": [{"kind": "train", "trainUid": "W90211", "serviceDate": "2099-03-02",
           "originCrs": "KGX", "originName": "London Kings Cross", "destinationCrs": "EUS",
           "destinationName": "London Euston", "departure": "2099-03-02T09:15:00Z",
           "arrival": "2099-03-02T11:10:00Z", "operator": "GR", "operatorName": "LNER"}]},
       {"departure": "2099-03-02T09:30:00Z", "arrival": "2099-03-02T11:40:00Z", "changeCount": 1,
         "legs": [{"kind": "train", "trainUid": "W90212", "serviceDate": "2099-03-02",
           "originCrs": "KGX", "originName": "London Kings Cross", "destinationCrs": "YRK",
           "destinationName": "York", "departure": "2099-03-02T09:30:00Z",
           "arrival": "2099-03-02T10:25:00Z", "operator": "GR", "operatorName": "LNER"},
          {"kind": "train", "trainUid": "W90213", "serviceDate": "2099-03-02",
           "originCrs": "YRK", "originName": "York", "destinationCrs": "EUS",
           "destinationName": "London Euston", "departure": "2099-03-02T10:35:00Z",
           "arrival": "2099-03-02T11:40:00Z", "operator": "GR", "operatorName": "LNER"}]}],
     "sweepLegIds": []
   }$plan$,
   'suggested', 'none', '2026-09-01T18:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs
  (journey_id, leg_order, origin_crs, destination_crs, service_date, match_mode, depart_after, depart_before,
   window_searched)
VALUES (900203, 1, 'KGX', 'EUS', '2099-03-02', 'unmatched', '08:55', '09:05', TRUE)
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- ---------------------------------------------------------------------
-- A two-revision journey for fixture-owner (reliability and Delay Repay
-- on journey legs, 2026-11-06; e2e/reliability.spec.ts): the booked
-- 08:00 W93001 London Kings Cross to London Euston on 16 Sep 2026 was
-- cancelled, and the railway's-fault replacement (revision 2, cause
-- `cancelled`) took the 08:30 W93002, which arrived 12 minutes late. The
-- leg's outcome is recorded (`journey_legs.final_*`), as the retention
-- pass records it, so it outlives the train's own data: "Your
-- reliability" counts one cancellation and one 12-minute delay, and the
-- journey's Delay Repay is 42 minutes against the booked 10:00 (LNER,
-- DR30, the 30-minute band). Fixed id; the leg is the only one.
-- ---------------------------------------------------------------------
INSERT INTO trains (train_uid, service_date, origin_crs, scheduled_departure, destination_crs, created_at)
VALUES ('W93002', '2026-09-16', 'KGX', '2026-09-16T07:30:00Z', 'EUS', NOW())
ON CONFLICT (train_uid, service_date) DO NOTHING;

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, destination_arrival, operator_atoc,
   public_departure, public_destination_arrival)
VALUES ('2026-09-16', 'EUS', '08:30', 'W93002', 'KGX', '10:30', 'GR', '08:30', '10:30')
ON CONFLICT DO NOTHING;

INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_scheduled_departure, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-owner', '2026-09-16', 'KGX', '2026-09-16T07:30:00Z', 'EUS', 'resolved', NOW(), t.id, TRUE
FROM trains t
WHERE t.train_uid = 'W93002' AND t.service_date = '2026-09-16'
  AND NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id AND ts.user_id = 'fixture-owner');

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES (900301, 'fixture-owner', 'Fixture replaced ride', '2026-09-15T08:00:00Z', '2026-09-16T07:10:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs
  (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode,
   final_arrival_delay_minutes, final_train_cancelled, final_recorded_at)
SELECT 900301, 1, 'KGX', 'EUS', '2026-09-16', ts.id, 'manual', 12, FALSE, '2026-09-16T12:00:00Z'
FROM train_subscriptions ts
JOIN trains t ON t.id = ts.trains_id
WHERE t.train_uid = 'W93002' AND t.service_date = '2026-09-16' AND ts.user_id = 'fixture-owner'
ON CONFLICT (journey_id, leg_order) DO NOTHING;

INSERT INTO journey_revisions (journey_id, revision_no, created_at, reason, cause, fault, actor, is_compensation_baseline)
VALUES
  (900301, 1, '2026-09-15T08:00:00Z', 'booked', NULL, NULL, 'owner', TRUE),
  (900301, 2, '2026-09-16T07:10:00Z', 'replace', 'cancelled', 'operator', 'owner', FALSE)
ON CONFLICT (journey_id, revision_no) DO NOTHING;

INSERT INTO journey_revision_legs
  (revision_id, position, source_leg_id, kind, train_uid, service_date, atoc_code, origin_crs, destination_crs,
   booked_departure, booked_arrival, fate)
SELECT r.id, 1, NULL, 'train', 'W93001', '2026-09-16', 'GR', 'KGX', 'EUS',
       '2026-09-16T07:00:00Z', '2026-09-16T09:00:00Z', 'cancelled'
FROM journey_revisions r
WHERE r.journey_id = 900301 AND r.revision_no = 1
ON CONFLICT (revision_id, position) DO NOTHING;

INSERT INTO journey_revision_legs
  (revision_id, position, source_leg_id, kind, train_uid, service_date, trains_id, atoc_code, origin_crs,
   destination_crs, booked_departure, booked_arrival, fate)
SELECT r.id, 1, l.id, 'train', 'W93002', '2026-09-16', ts.trains_id, 'GR', 'KGX', 'EUS',
       '2026-09-16T07:30:00Z', '2026-09-16T09:30:00Z', 'planned'
FROM journey_revisions r
JOIN journey_legs l ON l.journey_id = r.journey_id AND l.leg_order = 1
JOIN train_subscriptions ts ON ts.id = l.train_subscription_id
WHERE r.journey_id = 900301 AND r.revision_no = 2
ON CONFLICT (revision_id, position) DO NOTHING;

-- ---------------------------------------------------------------------
-- The missed-train flow and the group dialogs (DS-534;
-- e2e/journey-missed-train.spec.ts, e2e/group-dialogs.spec.ts and their
-- visual shots). Two users of their own, so no earlier page, list or
-- screenshot changes: `fixture-miss` owns the journeys and the two groups,
-- `fixture-friend` is the second member of one group. Their sessions store
-- the SHA-256 hex of the raw tokens 'fixture-miss-session-token-0123456789abcdef'
-- and 'fixture-friend-session-token-0123456789abcdef'.
--
-- Times are relative to NOW(), London's, because the miss window is judged
-- by the server's clock: open until 04:00 the morning after the leg's
-- service date.
--   journey 900401  "Fixture missed train": one leg ZXA to ZXB on E2EMS1,
--                   which left 20 minutes ago and arrived 5 minutes ago (a
--                   finished leg inside its window: "I missed this one", the
--                   soft confirm, then the other ways). E2EMS2 and E2EMS3
--                   leave ZXA three and four hours from now, the trains it
--                   can take.
--   journey 900402  the same leg two days ago: its window has closed.
-- The Fixture Solo group has its owner alone (leaving it is deleting it);
-- the Fixture Pair group has the owner and a second member.
-- Made-up codes (ZXA, ZXB) and TIPLOCs in `stanox_crs` and
-- `tiploc_locations` only. Inserted after every row whose id a spec reads.
-- ---------------------------------------------------------------------
INSERT INTO users (id, name, username, groups, created_at, last_login_at)
VALUES
  ('fixture-miss', 'Missy Fixture', 'missy-fixture', '{}', NOW(), NOW()),
  ('fixture-friend', 'Friend Fixture', 'friend-fixture', '{}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO sessions (id, user_id, refresh_token, created_at, expires_at)
VALUES
  (encode(sha256(convert_to('fixture-miss-session-token-0123456789abcdef', 'UTF8')), 'hex'), 'fixture-miss', NULL, NOW(), NOW() + INTERVAL '14 days'),
  (encode(sha256(convert_to('fixture-friend-session-token-0123456789abcdef', 'UTF8')), 'hex'), 'fixture-friend', NULL, NOW(), NOW() + INTERVAL '14 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EMS-ZXA', 'ZXA', 'E2EMSA', 'Fixture Hollow', 1),
  ('E2EMS-ZXB', 'ZXB', 'E2EMSB', 'Fixture Wharf', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO tiploc_locations (tiploc, location_type, name, display_name, source_sequence)
VALUES
  ('E2EMSA', 'station', 'Fixture Hollow', 'Fixture Hollow', 1),
  ('E2EMSB', 'station', 'Fixture Wharf', 'Fixture Wharf', 1)
ON CONFLICT DO NOTHING;

-- One ZXA to ZXB train leaving at `dep` and arriving at `arr`, run on service
-- date `sdate`: its timetable (a call after `sdate`'s midnight is day offset
-- 1, as a real overnight train's is), its `trains` row, and the TRUST reports
-- once `dep` / `arr` have passed. Returns the `trains.id`.
CREATE FUNCTION pg_temp.seed_miss_train(uid text, sdate date, dep timestamptz, arr timestamptz)
RETURNS bigint LANGUAGE plpgsql AS $fn$
DECLARE
  dep_offset integer := (dep AT TIME ZONE 'Europe/London')::date - sdate;
  arr_offset integer := (arr AT TIME ZONE 'Europe/London')::date - sdate;
  dep_time time := (dep AT TIME ZONE 'Europe/London')::time(0);
  arr_time time := (arr AT TIME ZONE 'Europe/London')::time(0);
  train bigint;
BEGIN
  INSERT INTO schedule_calling_points_full
    (service_date, uid, seq, tiploc, kind, booked_arrival, booked_departure,
     public_arrival, public_departure, day_offset, can_board, can_alight)
  VALUES
    (sdate, uid, 0, 'E2EMSA', 'origin', NULL, dep_time, NULL, dep_time, dep_offset, TRUE, TRUE),
    (sdate, uid, 1, 'E2EMSB', 'terminate', arr_time, NULL, arr_time, NULL, arr_offset, TRUE, TRUE)
  ON CONFLICT DO NOTHING;
  INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
  VALUES (sdate, uid, 'train', 'SW', 'P')
  ON CONFLICT DO NOTHING;
  INSERT INTO schedule_destination_departures
    (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
     day_offset, destination_arrival_day_offset, public_departure, destination_arrival,
     public_destination_arrival, operator_atoc)
  VALUES (sdate, 'ZXB', dep_time, uid, 'ZXA', 'ZXA', dep_offset, arr_offset, dep_time, arr_time, arr_time, 'SW')
  ON CONFLICT DO NOTHING;
  INSERT INTO trains (train_uid, service_date, origin_crs, scheduled_departure, destination_crs, calling_points,
                      train_id, resolved_at, created_at)
  VALUES (
    uid, sdate, 'ZXA', dep, 'ZXB',
    jsonb_build_array(
      jsonb_build_object('tiploc', 'E2EMSA', 'kind', 'Origin', 'bookedArrival', NULL, 'bookedDeparture', dep_time,
        'publicDeparture', dep_time, 'isHalfMinuteArrival', false, 'isHalfMinuteDeparture', false, 'dayOffset', dep_offset),
      jsonb_build_object('tiploc', 'E2EMSB', 'kind', 'Terminate', 'bookedArrival', arr_time, 'bookedDeparture', NULL,
        'publicArrival', arr_time, 'isHalfMinuteArrival', false, 'isHalfMinuteDeparture', false, 'dayOffset', arr_offset)),
    'TRUST-' || uid, pg_temp.e2e_now(), pg_temp.e2e_now())
  ON CONFLICT (train_uid, service_date) DO UPDATE SET resolved_at = EXCLUDED.resolved_at
  RETURNING id INTO train;
  IF dep <= pg_temp.e2e_now() THEN
    INSERT INTO train_movement_events (dedup_key, msg_type, event_type, loc_stanox, loc_crs, planned_timestamp,
                                       actual_timestamp, variation_status, raw_body, received_at, trains_id)
    VALUES ('FIXTURE-' || uid || '-DEP', '0003', 'DEPARTURE', 'E2EMS-ZXA', 'ZXA', dep, dep, 'ON TIME', '{}'::jsonb, pg_temp.e2e_now(), train)
    ON CONFLICT DO NOTHING;
  END IF;
  IF arr <= pg_temp.e2e_now() THEN
    INSERT INTO train_movement_events (dedup_key, msg_type, event_type, loc_stanox, loc_crs, planned_timestamp,
                                       actual_timestamp, variation_status, raw_body, received_at, trains_id)
    VALUES ('FIXTURE-' || uid || '-ARR', '0003', 'ARRIVAL', 'E2EMS-ZXB', 'ZXB', arr, arr, 'ON TIME', '{}'::jsonb, pg_temp.e2e_now(), train)
    ON CONFLICT DO NOTHING;
    INSERT INTO train_current_state (status, last_reported_location, last_event_type, delay_minutes, updated_at, trains_id, event_time)
    VALUES ('completed', 'ZXB', 'ARRIVAL', 0, pg_temp.e2e_now(), train, arr)
    ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO UPDATE SET
      status = EXCLUDED.status, last_reported_location = EXCLUDED.last_reported_location,
      last_event_type = EXCLUDED.last_event_type, updated_at = EXCLUDED.updated_at;
  END IF;
  RETURN train;
END
$fn$;

-- Each train runs on the service date of its own departure, as a real
-- timetable's does: E2EMS2 and E2EMS3 take the next date once they leave
-- after London midnight. The api searches a missed leg's own date, and the
-- next one from 20:00 (ds-api #111, `EVENING_ROLLOVER_MINUTE`) or once the
-- clock is past midnight. They leave three and four hours after the
-- seeding, so a train that falls on the next date means the seeding was at
-- 20:00 or later, when that date is searched.
SELECT pg_temp.seed_miss_train('E2EMS1', d, pg_temp.e2e_now() - INTERVAL '20 minutes', pg_temp.e2e_now() - INTERVAL '5 minutes')
FROM (SELECT ((pg_temp.e2e_now() - INTERVAL '20 minutes') AT TIME ZONE 'Europe/London')::date AS d) AS leg_date;
SELECT pg_temp.seed_miss_train('E2EMS2', d, pg_temp.e2e_now() + INTERVAL '3 hours', pg_temp.e2e_now() + INTERVAL '3 hours 15 minutes')
FROM (SELECT ((pg_temp.e2e_now() + INTERVAL '3 hours') AT TIME ZONE 'Europe/London')::date AS d) AS leg_date;
SELECT pg_temp.seed_miss_train('E2EMS3', d, pg_temp.e2e_now() + INTERVAL '4 hours', pg_temp.e2e_now() + INTERVAL '4 hours 15 minutes')
FROM (SELECT ((pg_temp.e2e_now() + INTERVAL '4 hours') AT TIME ZONE 'Europe/London')::date AS d) AS leg_date;
SELECT pg_temp.seed_miss_train('E2EMS0', d, pg_temp.e2e_now() - INTERVAL '2 days 20 minutes', pg_temp.e2e_now() - INTERVAL '2 days 5 minutes')
FROM (SELECT ((pg_temp.e2e_now() - INTERVAL '2 days 20 minutes') AT TIME ZONE 'Europe/London')::date AS d) AS leg_date;

-- Each leg's tracking, and the two journeys.
INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-miss', t.service_date, 'ZXA', 'ZXB', 'resolved', NOW(), t.id, FALSE
FROM trains t
WHERE t.train_uid IN ('E2EMS1', 'E2EMS0')
  AND NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id);

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES
  (900401, 'fixture-miss', 'Fixture missed train', NOW(), NOW()),
  (900402, 'fixture-miss', 'Fixture closed window', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT CASE t.train_uid WHEN 'E2EMS1' THEN 900401 ELSE 900402 END, 1, 'ZXA', 'ZXB', t.service_date, ts.id, 'manual'
FROM trains t
JOIN train_subscriptions ts ON ts.trains_id = t.id AND ts.user_id = 'fixture-miss'
WHERE t.train_uid IN ('E2EMS1', 'E2EMS0')
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- Groups: the owner alone, and the owner with a second member. The api lists a
-- user's groups by `created_at` alone (data/groups.rs), so they differ.
INSERT INTO groups (id, name, created_by, created_at)
VALUES
  ('fixture-solo-group', 'Fixture Solo', 'fixture-miss', pg_temp.e2e_now() - INTERVAL '2 minutes'),
  ('fixture-pair-group', 'Fixture Pair', 'fixture-miss', pg_temp.e2e_now() - INTERVAL '1 minute')
ON CONFLICT (id) DO NOTHING;

INSERT INTO group_members (group_id, user_id, role, joined_at)
VALUES
  ('fixture-solo-group', 'fixture-miss', 'owner', NOW()),
  ('fixture-pair-group', 'fixture-miss', 'owner', pg_temp.e2e_now() - INTERVAL '2 minutes'),
  ('fixture-pair-group', 'fixture-friend', 'member', pg_temp.e2e_now() - INTERVAL '1 minute')
ON CONFLICT (group_id, user_id) DO NOTHING;

-- A cancelled leg (DS-626, e2e/accessibility.spec.ts): journey 900403 of
-- fixture-miss, one ZXA to ZXB leg on E2EMC1 on 2099-03-03, a train the
-- railway cancelled before it left (TRUST 0002 at ZXA, code IB: "Points
-- failure (including no fault found)"), so the journey page shows the
-- leg's cancelled state and "Find another way". Fixed date, like the other
-- far-future fixtures; fixture-miss's other pages list journeys by id, none
-- by count.
SELECT pg_temp.seed_miss_train('E2EMC1', DATE '2099-03-03', TIMESTAMPTZ '2099-03-03T09:00:00Z', TIMESTAMPTZ '2099-03-03T09:15:00Z');

INSERT INTO train_current_state (status, last_reported_location, last_event_type, delay_minutes, updated_at, trains_id, event_time)
SELECT 'cancelled', 'ZXA', 'CANCELLATION', 0, NOW(), t.id, NOW()
FROM trains t
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
ON CONFLICT (trains_id) WHERE trains_id IS NOT NULL DO UPDATE SET
  status = EXCLUDED.status, last_event_type = EXCLUDED.last_event_type, updated_at = EXCLUDED.updated_at;

INSERT INTO train_reasons (trains_id, msg_type, reason_code, canx_type, loc_stanox, event_at)
SELECT t.id, '0002', 'IB', 'AT ORIGIN', 'E2EMS-ZXA', NOW()
FROM trains t
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
ON CONFLICT (trains_id, msg_type) DO NOTHING;

INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-miss', t.service_date, 'ZXA', 'ZXB', 'resolved', NOW(), t.id, FALSE
FROM trains t
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
  AND NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id);

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES (900403, 'fixture-miss', 'Fixture cancelled train', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT 900403, 1, 'ZXA', 'ZXB', t.service_date, ts.id, 'manual'
FROM trains t
JOIN train_subscriptions ts ON ts.trains_id = t.id AND ts.user_id = 'fixture-miss'
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- The same cancelled train on the Journeys page of a user of its own, so no
-- other page or list changes: `fixture-cancelled`, session token
-- 'fixture-cancelled-session-token-0123456789abcdef', journey 900601 (the
-- `journeys-cancelled` visual).
INSERT INTO users (id, name, username, groups, created_at, last_login_at)
VALUES ('fixture-cancelled', 'Cass Fixture', 'cass-fixture', '{}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO sessions (id, user_id, refresh_token, created_at, expires_at)
VALUES (encode(sha256(convert_to('fixture-cancelled-session-token-0123456789abcdef', 'UTF8')), 'hex'), 'fixture-cancelled', NULL, NOW(), NOW() + INTERVAL '14 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_destination_crs, resolution_status, tracked_at, trains_id, notifications_enabled)
SELECT 'fixture-cancelled', t.service_date, 'ZXA', 'ZXB', 'resolved', NOW(), t.id, FALSE
FROM trains t
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
  AND NOT EXISTS (SELECT 1 FROM train_subscriptions ts WHERE ts.trains_id = t.id AND ts.user_id = 'fixture-cancelled');

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES (900601, 'fixture-cancelled', 'Fixture trip to the seaside', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO journey_legs (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode)
SELECT 900601, 1, 'ZXA', 'ZXB', t.service_date, ts.id, 'manual'
FROM trains t
JOIN train_subscriptions ts ON ts.trains_id = t.id AND ts.user_id = 'fixture-cancelled'
WHERE t.train_uid = 'E2EMC1' AND t.service_date = '2099-03-03'
ON CONFLICT (journey_id, leg_order) DO NOTHING;

-- ---------------------------------------------------------------------
-- Pruned train legs (DS-648, DS-638; e2e/pruned-leg-states.spec.ts, its
-- axe sweeps and the `journey-pruned-*` visual shots). ds-workers prunes a
-- train's `trains` row about 30 days after its service date, which sets its
-- subscription's `trains_id` to NULL, while the journey is kept for 548
-- days. The api then serves the leg's own copy (`journey_legs.final_*`,
-- ds-api's data/leg_snapshot.rs) as `trainDetail: "snapshot"`, or
-- `"unavailable"` when it holds none. These legs are seeded as the
-- database holds them after the prune (no `trains` row), so the real api
-- produces the states. A user of its own (`fixture-pruned`, session token
-- 'fixture-pruned-session-token-0123456789abcdef'), so no earlier page,
-- list or screenshot changes. Made-up codes (ZVA, ZVM, ZVB) and TIPLOCs;
-- every leg ran on 2026-08-12, a fixed date long past the 30 days and
-- inside the 548.
--   journey 900501  "Fixture kept outcome": E2EPR1 ZVA to ZVB, a copy with
--                   its recorded outcome (arrived, 7 minutes late).
--   journey 900502  "Fixture kept timetable": E2EPR2, a copy with no
--                   outcome recorded: its timetable and "No live record".
--   journey 900503  "Fixture no record": no copy and no outcome:
--                   "unavailable", "No live record", and nothing waiting for
--                   a first movement report.
-- ---------------------------------------------------------------------
INSERT INTO users (id, name, username, groups, created_at, last_login_at)
VALUES ('fixture-pruned', 'Prunella Fixture', 'prunella-fixture', '{}', NOW(), NOW())
ON CONFLICT (id) DO NOTHING;

INSERT INTO sessions (id, user_id, refresh_token, created_at, expires_at)
VALUES (encode(sha256(convert_to('fixture-pruned-session-token-0123456789abcdef', 'UTF8')), 'hex'), 'fixture-pruned', NULL, NOW(), NOW() + INTERVAL '14 days')
ON CONFLICT (id) DO NOTHING;

INSERT INTO stanox_crs (stanox, crs, tiploc, station_name, source_sequence)
VALUES
  ('E2EPR-ZVA', 'ZVA', 'E2EPRA', 'Fixture Orchard', 1),
  ('E2EPR-ZVM', 'ZVM', 'E2EPRM', 'Fixture Millbank', 1),
  ('E2EPR-ZVB', 'ZVB', 'E2EPRB', 'Fixture Harbour', 1)
ON CONFLICT (stanox) DO NOTHING;

INSERT INTO tiploc_locations (tiploc, location_type, name, display_name, source_sequence)
VALUES
  ('E2EPRA', 'station', 'Fixture Orchard', 'Fixture Orchard', 1),
  ('E2EPRM', 'station', 'Fixture Millbank', 'Fixture Millbank', 1),
  ('E2EPRB', 'station', 'Fixture Harbour', 'Fixture Harbour', 1)
ON CONFLICT DO NOTHING;

INSERT INTO journeys (id, user_id, custom_name, created_at, updated_at)
VALUES
  (900501, 'fixture-pruned', 'Fixture kept outcome', '2026-08-10T08:00:00Z', '2026-08-10T08:00:00Z'),
  (900502, 'fixture-pruned', 'Fixture kept timetable', '2026-08-10T08:00:00Z', '2026-08-10T08:00:00Z'),
  (900503, 'fixture-pruned', 'Fixture no record', '2026-08-10T08:00:00Z', '2026-08-10T08:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- The copy the hourly sweep writes (version 1, `source: live`), with the
-- outcome merged in when the leg was over.
CREATE FUNCTION pg_temp.pruned_snapshot(uid text, with_outcome boolean) RETURNS jsonb LANGUAGE sql AS $fn$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'v', 1, 'source', 'live', 'capturedAt', '2026-08-12T07:30:00Z',
    'trainUid', uid, 'trainId', '1V' || right(uid, 2), 'serviceDate', '2026-08-12',
    'originCrs', 'ZVA', 'destinationCrs', 'ZVB', 'scheduledDeparture', '2026-08-12T08:00:00Z',
    'platform', '2', 'plannedPlatform', '2',
    'callingPoints', jsonb_build_array(
      jsonb_build_object('tiploc', 'E2EPRA', 'kind', 'Origin', 'bookedDeparture', '09:00:00',
        'publicDeparture', '09:00:00', 'workingDeparture', '09:00:00', 'dayOffset', 0),
      jsonb_build_object('tiploc', 'E2EPRM', 'kind', 'Intermediate', 'bookedArrival', '09:20:00',
        'bookedDeparture', '09:21:00', 'publicArrival', '09:20:00', 'publicDeparture', '09:21:00', 'dayOffset', 0),
      jsonb_build_object('tiploc', 'E2EPRB', 'kind', 'Terminate', 'bookedArrival', '09:40:00',
        'publicArrival', '09:40:00', 'dayOffset', 0)),
    'finalArrivalDelayMinutes', CASE WHEN with_outcome THEN 7 END,
    'trainCancelled', CASE WHEN with_outcome THEN FALSE END))
$fn$;

-- One leg whose train is gone: a resolved subscription with `trains_id`
-- NULL and the pin (09:00 London, 08:00Z), and `journey_legs.final_*` as the
-- sweep leaves them: a copy with the outcome (journey 900501), a copy alone
-- (900502, its snapshot written before the leg was over), or nothing (900503).
CREATE FUNCTION pg_temp.seed_pruned_leg(journey bigint, uid text, copy_kept boolean, outcome_kept boolean)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  sub bigint;
BEGIN
  INSERT INTO train_subscriptions (user_id, service_date, pin_origin_crs, pin_scheduled_departure, pin_destination_crs,
                                   resolution_status, tracked_at, trains_id, notifications_enabled)
  VALUES ('fixture-pruned', DATE '2026-08-12', 'ZVA', TIMESTAMPTZ '2026-08-12T08:00:00Z', 'ZVB',
          'resolved', TIMESTAMPTZ '2026-08-10T08:00:00Z', NULL, FALSE)
  RETURNING id INTO sub;
  INSERT INTO journey_legs
    (journey_id, leg_order, origin_crs, destination_crs, service_date, train_subscription_id, match_mode,
     final_arrival_delay_minutes, final_train_cancelled, final_recorded_at,
     final_train_uid, final_snapshot, final_snapshot_at)
  VALUES (journey, 1, 'ZVA', 'ZVB', DATE '2026-08-12', sub, 'manual',
          CASE WHEN outcome_kept THEN 7 END,
          CASE WHEN outcome_kept THEN FALSE END,
          CASE WHEN outcome_kept THEN TIMESTAMPTZ '2026-08-12T12:00:00Z' END,
          CASE WHEN copy_kept THEN uid END,
          CASE WHEN copy_kept THEN pg_temp.pruned_snapshot(uid, outcome_kept) END,
          CASE WHEN copy_kept THEN
            CASE WHEN outcome_kept THEN TIMESTAMPTZ '2026-08-12T12:30:00Z' ELSE TIMESTAMPTZ '2026-08-12T07:30:00Z' END
          END)
  ON CONFLICT (journey_id, leg_order) DO NOTHING;
END
$fn$;

SELECT pg_temp.seed_pruned_leg(900501, 'E2EPR1', TRUE, TRUE);
SELECT pg_temp.seed_pruned_leg(900502, 'E2EPR2', TRUE, FALSE);
SELECT pg_temp.seed_pruned_leg(900503, 'E2EPR3', FALSE, FALSE);

-- Opaque journey ids (DS-534): the api hands out journeys.public_id, which a
-- migration fills with random ids. The specs name seeded journeys by
-- testPublicId(id) (test/apiDefaults.ts: 'j_' and the id as 32 hex digits),
-- so give every journey seeded above that id.
UPDATE journeys SET public_id = 'j_' || lpad(to_hex(id), 32, '0');

-- Opaque leg, tracking and device ids (DS-534): a migration fills these with
-- random ids too. The specs name seeded legs, tracked trains and devices by
-- testLegId, testTrackingId and testDeviceId (test/apiDefaults.ts: the prefix
-- and the numeric id as 32 hex digits), so give every row seeded above that id.
UPDATE journey_legs SET public_id = 'l_' || lpad(to_hex(id), 32, '0');
UPDATE train_subscriptions SET public_id = 't_' || lpad(to_hex(id), 32, '0');
UPDATE push_subscriptions SET public_id = 'd_' || lpad(to_hex(id), 32, '0');

-- Opaque regular journey ids (DS-534 wave 2): a migration fills these with
-- random ids as well. The specs name the seeded regular journeys by
-- testTemplateId (test/apiDefaults.ts: 'r_' and the numeric id as 32
-- hex characters).
UPDATE journey_templates SET public_id = 'r_' || lpad(to_hex(id), 32, '0');

-- ---------------------------------------------------------------------
-- The station board (e2e/station-board.spec.ts, the `station-board` visual
-- baselines, the board routes in a11yRoutes.ts). The api's board
-- (STATION_BOARD_ENABLED=true in the e2e job) reads today's timetable, the
-- Darwin calls laid over it and the inbound workings, from 15 minutes back.
-- So the rows are relative to the seeding clock (pg_temp.e2e_now(), above),
-- starting an hour on and a few minutes apart: still ahead when a suite
-- finishes 40 minutes later, whatever the hour. Each runs on London's date of
-- the seeding, with a day offset once it passes that date's midnight, which
-- the board reads for today.
--
-- Boardfield (ZBD, TIPLOC E2EBRDA) is a made-up station with a `stations`
-- row for its name; its destinations and origins (ZBE, ZBF, ZBG) are made up
-- too, named in `stations` only. The operators are SW and SN, which other
-- fixtures already use: no `tocs` row, so the board names them by code.
--
-- Departures, in time order:
--   E2EBD01  confirmed platform 4, on time
--   E2EBD02  expected platform 5, 4 late
--   E2EBD03  likely platform 7 (the inbound working's), 12 late
--   E2EBD04  booked platform 2, 35 late
--   E2EBD05  cancelled with a reason
--   E2EBD06  Darwin hides its platform: likely 3B (the booked one), on time
--   E2EBD07  Darwin hides its platform, none booked: to be announced, booked
--   E2EBD08  no Darwin, no booked platform: no platform, booked
--   E2EBD09  expected platform 8, delayed by an unknown time
-- Arrivals, each a train that ends here (so none is also a departure):
--   E2EBA01 confirmed 3 and on time; E2EBA02 expected 2 and 6 late;
--   E2EBA03 cancelled; E2EBA04 booked 5 and 20 late; E2EBA05 no platform;
--   E2EBA06 likely 1 (booked); E2EBA07 to be announced and 31 late.
-- The hidden platform strings (9Z, 9Y) must never reach a page.
-- ---------------------------------------------------------------------
INSERT INTO stations (crs, name, latitude, longitude, station_operator, accessibility, fetched_at)
VALUES
  ('ZBD', 'Boardfield', NULL, NULL, NULL, '{"platformFacilities":{"numberOfPlatforms":4}}'::jsonb, NOW()),
  ('ZBE', 'Boardwick', NULL, NULL, NULL, '{}'::jsonb, NOW()),
  ('ZBF', 'Chart Harbour', NULL, NULL, NULL, '{}'::jsonb, NOW()),
  ('ZBG', 'Dunmere', NULL, NULL, NULL, '{}'::jsonb, NOW())
ON CONFLICT (crs) DO NOTHING;

INSERT INTO tiploc_crs (tiploc, crs, station_name, stanox, source_sequence)
VALUES ('E2EBRDA', 'ZBD', 'Boardfield', 'E2EBD-ZBD', 1)
ON CONFLICT (tiploc) DO NOTHING;

-- A local London time `mins` minutes after the board's first row (an hour
-- after the seeding), to the minute.
CREATE FUNCTION pg_temp.board_local(mins integer) RETURNS timestamp LANGUAGE sql STABLE AS $$
  SELECT date_trunc('minute', (pg_temp.e2e_now() + INTERVAL '60 minutes' + mins * INTERVAL '1 minute') AT TIME ZONE 'Europe/London')
$$;

CREATE FUNCTION pg_temp.board_sdate() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (pg_temp.e2e_now() AT TIME ZONE 'Europe/London')::date
$$;

-- One row per departure. `delay` is the minutes after the booked time of
-- Darwin's forecast (NULL: none); `hidden` flags the Darwin platform as
-- suppressed for the public; `inbound` is the platform the inbound working
-- arrived at.
CREATE TEMP TABLE e2e_board_dep AS
SELECT v.*, pg_temp.board_local(v.mins) AS local_ts,
       pg_temp.board_local(v.mins)::time(0) AS booked,
       pg_temp.board_local(v.mins)::date - pg_temp.board_sdate() AS day_offset
FROM (VALUES
  ('E2EBD01', 0,  'ZBE', 'SW', '1B01', '4',  TRUE,  '4',  TRUE,  FALSE, 0,    FALSE, FALSE, NULL, NULL),
  ('E2EBD02', 3,  'ZBF', 'SN', '1B02', '9',  TRUE,  '5',  FALSE, FALSE, 4,    FALSE, FALSE, NULL, NULL),
  ('E2EBD03', 6,  'ZBG', 'SW', '1B03', '9',  TRUE,  NULL, FALSE, FALSE, 12,   FALSE, FALSE, NULL, '7'),
  ('E2EBD04', 9,  'ZBE', 'SN', '1B04', '2',  TRUE,  NULL, FALSE, FALSE, 35,   FALSE, FALSE, NULL, NULL),
  ('E2EBD05', 12, 'ZBF', 'SW', '1B05', '9',  TRUE,  '6',  FALSE, FALSE, NULL, FALSE, TRUE,  'IB', NULL),
  ('E2EBD06', 15, 'ZBG', 'SN', '1B06', '3B', TRUE,  '9Z', FALSE, TRUE,  0,    FALSE, FALSE, NULL, NULL),
  ('E2EBD07', 18, 'ZBE', 'SW', '1B07', NULL, TRUE,  '9Y', FALSE, TRUE,  NULL, FALSE, FALSE, NULL, NULL),
  ('E2EBD08', 21, 'ZBF', 'SN', '1B08', NULL, FALSE, NULL, FALSE, FALSE, NULL, FALSE, FALSE, NULL, NULL),
  ('E2EBD09', 24, 'ZBG', 'SW', '1B09', '9',  TRUE,  '8',  FALSE, FALSE, NULL, TRUE,  FALSE, NULL, NULL)
) AS v (uid, mins, dest, op, hc, booked_platform, has_darwin, dar_platform, dar_conf, hidden, delay,
        dar_delayed, cancelled, reason, inbound);

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, operator_atoc, headcode)
SELECT pg_temp.board_sdate(), dest, booked, uid, 'ZBD', 'ZBD', day_offset, booked, op, hc
FROM e2e_board_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_departure, public_departure, day_offset, can_board, can_alight, platform)
SELECT pg_temp.board_sdate(), uid, 1, 'E2EBRDA', 'origin', booked, booked, day_offset, TRUE, FALSE, booked_platform
FROM e2e_board_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
SELECT pg_temp.board_sdate(), uid, 'train', op, 'P' FROM e2e_board_dep
ON CONFLICT DO NOTHING;

INSERT INTO darwin_services (rid, uid, ssd, cancel_reason, message_ts)
SELECT pg_temp.board_sdate()::text || '-' || uid, uid, pg_temp.board_sdate(), reason, NOW()
FROM e2e_board_dep WHERE has_darwin
ON CONFLICT DO NOTHING;

INSERT INTO darwin_calls
  (rid, tiploc, wtd, ssd, is_cancelled, platform, platform_confirmed, platform_suppressed,
   departure_et, departure_delayed)
SELECT pg_temp.board_sdate()::text || '-' || uid, 'E2EBRDA', to_char(local_ts, 'HH24:MI'), pg_temp.board_sdate(),
       cancelled, dar_platform, dar_conf, hidden,
       CASE WHEN delay IS NULL THEN NULL ELSE to_char(local_ts + delay * INTERVAL '1 minute', 'HH24:MI') END,
       dar_delayed
FROM e2e_board_dep WHERE has_darwin
ON CONFLICT DO NOTHING;

-- The inbound working of E2EBD03 and the platform it arrived at (the likely one).
INSERT INTO schedule_turnarounds
  (service_date, uid, prev_service_date, prev_uid, booked_turnaround_minutes, link, origin_tiploc, platform, departs_at)
SELECT pg_temp.board_sdate(), uid, pg_temp.board_sdate(), 'E2EBI' || right(uid, 2), 30, 'association', 'E2EBRDA', NULL,
       pg_temp.e2e_now() + INTERVAL '60 minutes' + mins * INTERVAL '1 minute'
FROM e2e_board_dep WHERE inbound IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO darwin_services (rid, uid, ssd, message_ts)
SELECT pg_temp.board_sdate()::text || '-E2EBI' || right(uid, 2), 'E2EBI' || right(uid, 2), pg_temp.board_sdate(), NOW()
FROM e2e_board_dep WHERE inbound IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO darwin_calls (rid, tiploc, wta, wtd, ssd, platform, platform_confirmed)
SELECT pg_temp.board_sdate()::text || '-E2EBI' || right(uid, 2), 'E2EBRDA', to_char(local_ts - INTERVAL '30 minutes', 'HH24:MI'), '',
       pg_temp.board_sdate(), inbound, TRUE
FROM e2e_board_dep WHERE inbound IS NOT NULL
ON CONFLICT DO NOTHING;

-- Arrivals: each ends at ZBD, and has a row at its own origin for the
-- timetable's terminus read.
CREATE TEMP TABLE e2e_board_arr AS
SELECT v.*, pg_temp.board_local(v.mins) AS local_ts,
       pg_temp.board_local(v.mins)::time(0) AS booked,
       pg_temp.board_local(v.mins)::date - pg_temp.board_sdate() AS day_offset,
       pg_temp.board_local(v.mins - 30)::time(0) AS left_at,
       pg_temp.board_local(v.mins - 30)::date - pg_temp.board_sdate() AS left_offset
FROM (VALUES
  ('E2EBA01', 2,  'ZBE', 'SW', '2B01', '9',  TRUE,  '3',  TRUE,  FALSE, 0,    FALSE, NULL),
  ('E2EBA02', 5,  'ZBF', 'SN', '2B02', '9',  TRUE,  '2',  FALSE, FALSE, 6,    FALSE, NULL),
  ('E2EBA03', 8,  'ZBE', 'SN', '2B03', '9',  TRUE,  NULL, FALSE, FALSE, NULL, FALSE, 'IB'),
  ('E2EBA04', 11, 'ZBG', 'SW', '2B04', '5',  TRUE,  NULL, FALSE, FALSE, 20,   FALSE, NULL),
  ('E2EBA05', 14, 'ZBF', 'SN', '2B05', NULL, FALSE, NULL, FALSE, FALSE, NULL, FALSE, NULL),
  ('E2EBA06', 17, 'ZBE', 'SW', '2B06', '1',  TRUE,  '9Z', FALSE, TRUE,  0,    FALSE, NULL),
  ('E2EBA07', 20, 'ZBG', 'SN', '2B07', NULL, TRUE,  '9Y', FALSE, TRUE,  31,   FALSE, NULL)
) AS v (uid, mins, origin, op, hc, booked_platform, has_darwin, dar_platform, dar_conf, hidden, delay,
        dar_delayed, reason);

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs, day_offset,
   public_departure, operator_atoc, headcode, destination_arrival, public_destination_arrival,
   destination_arrival_day_offset, can_alight)
SELECT pg_temp.board_sdate(), 'ZBD', left_at, uid, origin, origin, left_offset, left_at, op, hc,
       booked, booked, day_offset, TRUE
FROM e2e_board_arr
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_arrival, public_arrival, day_offset, can_board, can_alight, platform)
SELECT pg_temp.board_sdate(), uid, 1, 'E2EBRDA', 'terminate', booked, booked, day_offset, FALSE, TRUE, booked_platform
FROM e2e_board_arr
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
SELECT pg_temp.board_sdate(), uid, 'train', op, 'P' FROM e2e_board_arr
ON CONFLICT DO NOTHING;

INSERT INTO darwin_services (rid, uid, ssd, cancel_reason, message_ts)
SELECT pg_temp.board_sdate()::text || '-' || uid, uid, pg_temp.board_sdate(), reason, NOW()
FROM e2e_board_arr WHERE has_darwin
ON CONFLICT DO NOTHING;

INSERT INTO darwin_calls
  (rid, tiploc, wta, ssd, is_cancelled, platform, platform_confirmed, platform_suppressed,
   arrival_et, arrival_delayed)
SELECT pg_temp.board_sdate()::text || '-' || uid, 'E2EBRDA', to_char(local_ts, 'HH24:MI'), pg_temp.board_sdate(),
       reason IS NOT NULL, dar_platform, dar_conf, hidden,
       CASE WHEN delay IS NULL THEN NULL ELSE to_char(local_ts + delay * INTERVAL '1 minute', 'HH24:MI') END,
       dar_delayed
FROM e2e_board_arr WHERE has_darwin
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- Station board and search states with no seeded page of their own
-- (e2e/station-states.spec.ts, the `station-board-group`,
-- `station-board-member` and `station-field-modes` visual baselines, the
-- group and member routes in a11yRoutes.ts). All fixture stations are made
-- up and no earlier page lists them, so no earlier baseline changes.
--
-- Quayside Central (ZQP) is a platform group over two members, as St
-- Pancras (STP) is over SPL and SPX (`station_crs_groups`, which the api
-- reads at startup, so this runs before it starts):
--   ZQX  CORPUS name "QUAYSIDE CROSSRAIL": the api labels its rows
--        "Crossrail platforms" from the name
--   ZQY  CORPUS name "QUAYSIDE EAST": a name that says nothing to tell it
--        apart, so no label and the page says "Other platforms"
-- ZQP's own board has twelve booked rows (no Darwin data, so every one is
-- `booked`) and the page asks for ten, so `hasMore` is true:
--   E2EQD00  at ZQP, booked a minute before the seeding: no live word that
--            it left, so "No live information" in the visual baseline. The
--            api drops a booked row 15 minutes after its time, so no test
--            may need this one (Evermoor, below, always has such a row); the
--            other eleven keep `hasMore` true either way
--   E2EQD01  at ZQX ("Crossrail platforms")
--   E2EQD02  at ZQY ("Other platforms")
--   E2EQD03  at ZQP, no operator: "Unknown operator"
--   E2EQD04 to E2EQD11  at ZQP
-- ZQX's own board is E2EQD01 alone and carries `parentCrs` ZQP: "See all
-- trains at Quayside Central".
--
-- Three stops with no `stations` row (they are not National Rail stations),
-- each called at by a timetabled train of the operator the api reads the
-- mode from, so the station search finds them with a `mode`:
--   ZQM  Embermead, operator TW: metro
--   ZQU  Emberquay, operator LT: underground
--   ZQB  Emberburn, "(BUS)" in its CORPUS name: bus
-- Searching "ember" finds just these.
-- ---------------------------------------------------------------------
INSERT INTO stations (crs, name, latitude, longitude, station_operator, accessibility, fetched_at)
VALUES
  ('ZQP', 'Quayside Central', NULL, NULL, NULL, '{}'::jsonb, NOW()),
  ('ZQX', 'Quayside Crossrail', NULL, NULL, NULL, '{}'::jsonb, NOW()),
  ('ZQY', 'Quayside East', NULL, NULL, NULL, '{}'::jsonb, NOW())
ON CONFLICT (crs) DO NOTHING;

INSERT INTO tiploc_crs (tiploc, crs, station_name, stanox, source_sequence)
VALUES
  ('E2EQSP', 'ZQP', 'QUAYSIDE CENTRAL', 'E2EQS-ZQP', 1),
  ('E2EQSX', 'ZQX', 'QUAYSIDE CROSSRAIL', 'E2EQS-ZQX', 1),
  ('E2EQSY', 'ZQY', 'QUAYSIDE EAST', 'E2EQS-ZQY', 1),
  ('E2EEMM', 'ZQM', 'EMBERMEAD STN T&WM', 'E2EEM-ZQM', 1),
  ('E2EEMU', 'ZQU', 'EMBERQUAY L.T.', 'E2EEM-ZQU', 1),
  ('E2EEMB', 'ZQB', 'EMBERBURN (BUS)', 'E2EEM-ZQB', 1)
ON CONFLICT (tiploc) DO NOTHING;

INSERT INTO station_crs_groups (group_crs, member_crs, role)
VALUES
  ('ZQP', 'ZQP', 'public'),
  ('ZQP', 'ZQX', 'member'),
  ('ZQP', 'ZQY', 'member')
ON CONFLICT DO NOTHING;

-- `mins` is as for Boardfield's rows (from an hour after the seeding), so
-- -61 is a minute before it. `crs` and `tiploc` are the member the call is at.
CREATE TEMP TABLE e2e_quay_dep AS
SELECT v.*, pg_temp.board_local(v.mins)::time(0) AS booked,
       pg_temp.board_local(v.mins)::date - pg_temp.board_sdate() AS day_offset
FROM (
  VALUES
    ('E2EQD00', -61, 'ZQP', 'E2EQSP', 'SN', '4', 'ZBE'),
    ('E2EQD01', 0, 'ZQX', 'E2EQSX', 'SW', '1', 'ZBF'),
    ('E2EQD02', 1, 'ZQY', 'E2EQSY', 'SN', '5', 'ZBG'),
    ('E2EQD03', 2, 'ZQP', 'E2EQSP', NULL, NULL, 'ZBE')
  UNION ALL
  SELECT 'E2EQD' || lpad((3 + g)::text, 2, '0'), 2 + g, 'ZQP', 'E2EQSP', 'SW', '3',
         (ARRAY['ZBE', 'ZBF', 'ZBG'])[1 + g % 3]
  FROM generate_series(1, 8) AS g
) AS v (uid, mins, crs, tiploc, op, platform, dest);

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, operator_atoc, headcode)
SELECT pg_temp.board_sdate(), dest, booked, uid, crs, crs, day_offset, booked, op, '1Q' || right(uid, 2)
FROM e2e_quay_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_departure, public_departure, day_offset, can_board, can_alight, platform)
SELECT pg_temp.board_sdate(), uid, 1, tiploc, 'origin', booked, booked, day_offset, TRUE, FALSE, platform
FROM e2e_quay_dep
ON CONFLICT DO NOTHING;

-- Boardfield and Quayside on the next date's timetable, for a run that
-- crosses midnight (DS-1297): the api answers for a station's arrivals, and the
-- page has its "Trains from X today", only with a train on today's timetable.
-- Each is the midnight train and has already left, so no board shows it.
CREATE TEMP TABLE e2e_next_day_dep AS
SELECT v.*, pg_temp.board_sdate() + 1 AS service_date, TIME '00:00' AS booked
FROM (VALUES
  ('E2ENX01', 'ZBD', 'E2EBRDA'),
  ('E2ENX02', 'ZQP', 'E2EQSP'),
  ('E2ENX03', 'ZQX', 'E2EQSX'),
  ('E2ENX04', 'ZQY', 'E2EQSY')
) AS v (uid, crs, tiploc);

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs, public_departure, operator_atoc)
SELECT service_date, 'ZBE', booked, uid, crs, crs, booked, 'SW' FROM e2e_next_day_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_departure, public_departure, day_offset, can_board, can_alight)
SELECT service_date, uid, 1, tiploc, 'origin', booked, booked, 0, TRUE, FALSE FROM e2e_next_day_dep
ON CONFLICT DO NOTHING;

INSERT INTO darwin_services (rid, uid, ssd, message_ts)
SELECT service_date::text || '-' || uid, uid, service_date, NOW() FROM e2e_next_day_dep
ON CONFLICT DO NOTHING;

INSERT INTO darwin_calls (rid, tiploc, wtd, ssd, departure_at)
SELECT service_date::text || '-' || uid, tiploc, '00:00', service_date, '00:00' FROM e2e_next_day_dep
ON CONFLICT DO NOTHING;

-- Evermoor (ZQE, TIPLOC E2EEVER) has a booked train every five minutes, all
-- day and until 00:55 the next, on the seeding's London date and the one after,
-- with no Darwin data. So whenever a suite runs, however long after the seeding,
-- its board has a train whose time has just passed with no live word, and others
-- still to come.
INSERT INTO stations (crs, name, latitude, longitude, station_operator, accessibility, fetched_at)
VALUES ('ZQE', 'Evermoor', NULL, NULL, NULL, '{}'::jsonb, NOW())
ON CONFLICT (crs) DO NOTHING;

INSERT INTO tiploc_crs (tiploc, crs, station_name, stanox, source_sequence)
VALUES ('E2EEVER', 'ZQE', 'EVERMOOR', 'E2EEV-ZQE', 1)
ON CONFLICT (tiploc) DO NOTHING;

CREATE TEMP TABLE e2e_ever_dep AS
SELECT pg_temp.board_sdate() + n AS service_date, 'E2V' || lpad(mins::text, 4, '0') AS uid,
       TIME '00:00' + mins * INTERVAL '1 minute' AS booked, mins / 1440 AS day_offset
FROM generate_series(0, 1) AS n
CROSS JOIN generate_series(0, 1495, 5) AS mins;

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, operator_atoc)
SELECT service_date, 'ZBE', booked, uid, 'ZQE', 'ZQE', day_offset, booked, 'SW' FROM e2e_ever_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_departure, public_departure, day_offset, can_board, can_alight, platform)
SELECT service_date, uid, 1, 'E2EEVER', 'origin', booked, booked, day_offset, TRUE, FALSE, '1' FROM e2e_ever_dep
ON CONFLICT DO NOTHING;

-- The three non-rail stops' timetabled trains: all the search reads is that
-- a train of the operator leaves each of them in the next seven days. On two
-- dates, so a run that crosses midnight still finds them (DS-1297).
INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs, operator_atoc)
SELECT pg_temp.board_sdate() + n, 'ZBE', v.scheduled, v.uid, v.crs, v.crs, v.op
FROM (VALUES
  (TIME '08:00', 'E2EEM01', 'ZQM', 'TW'),
  (TIME '08:10', 'E2EEM02', 'ZQU', 'LT'),
  (TIME '08:20', 'E2EEM03', 'ZQB', 'GW')
) AS v (scheduled, uid, crs, op)
CROSS JOIN generate_series(0, 1) AS n
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- A board whose rows pass midnight at any hour (e2e/a11y-environments.spec.ts,
-- the "past midnight" reflow check). Boardfield's rows are timed from the
-- seeding, so only a stack seeded in the last hour or so before London's
-- midnight has rows with the "+1" a later date's time carries, which is wider
-- than the same time without it: a 320px page that fitted at noon scrolled
-- sideways at 23:50. These rows are fixed clock times, so the "+1" is there
-- whatever the hour.
--
-- Midnightfield (ZBM, TIPLOC E2EMIDA) has three departures, each on the
-- seeding's London date and on the next (the api reads today's, and a suite
-- can start before midnight and run past it), so one date is always the
-- board's "today". For the first 15 minutes after midnight the api also
-- serves the previous date's rows that are still in its window, ahead of the
-- new date's, so a board can have up to six rows: specs find a row by its
-- time, never by position or count:
--   E2EMD01  23:50, expected platform 4, 20 late: "Exp 00:10+1"
--   E2EMD02  00:10 the next day, expected platform 5, 35 late: "Exp 00:45+1" and "35 min late"
--   E2EMD03  00:25 the next day, confirmed platform 3, on time
-- The api's board has no horizon beyond the rows it serves, so they show at
-- noon as well as at 23:50.
-- ---------------------------------------------------------------------
INSERT INTO stations (crs, name, latitude, longitude, station_operator, accessibility, fetched_at)
VALUES ('ZBM', 'Midnightfield', NULL, NULL, NULL, '{}'::jsonb, NOW())
ON CONFLICT (crs) DO NOTHING;

INSERT INTO tiploc_crs (tiploc, crs, station_name, stanox, source_sequence)
VALUES ('E2EMIDA', 'ZBM', 'Midnightfield', 'E2EMD-ZBM', 1)
ON CONFLICT (tiploc) DO NOTHING;

CREATE TEMP TABLE e2e_midnight_dep AS
SELECT d AS service_date, v.*
FROM (VALUES
  ('E2EMD01', TIME '23:50', 0, 'ZBE', 'SW', '1M01', '4', '4', FALSE, 20),
  ('E2EMD02', TIME '00:10', 1, 'ZBF', 'SN', '1M02', '5', '5', FALSE, 35),
  ('E2EMD03', TIME '00:25', 1, 'ZBG', 'SW', '1M03', '3', '3', TRUE,  0)
) AS v (uid, local_at, day_offset, dest, op, hc, booked_platform, dar_platform, dar_conf, delay)
CROSS JOIN (SELECT pg_temp.board_sdate() AS d UNION ALL SELECT pg_temp.board_sdate() + 1) AS dates;

INSERT INTO schedule_destination_departures
  (service_date, destination_crs, scheduled, train_uid, origin_crs, true_origin_crs,
   day_offset, public_departure, operator_atoc, headcode)
SELECT service_date, dest, local_at, uid, 'ZBM', 'ZBM', day_offset, local_at, op, hc
FROM e2e_midnight_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_calling_points_full
  (service_date, uid, seq, tiploc, kind, booked_departure, public_departure, day_offset, can_board, can_alight, platform)
SELECT service_date, uid, 1, 'E2EMIDA', 'origin', local_at, local_at, day_offset, TRUE, FALSE, booked_platform
FROM e2e_midnight_dep
ON CONFLICT DO NOTHING;

INSERT INTO schedule_services (service_date, uid, mode, operator_atoc, stp)
SELECT service_date, uid, 'train', op, 'P' FROM e2e_midnight_dep
ON CONFLICT DO NOTHING;

INSERT INTO darwin_services (rid, uid, ssd, message_ts)
SELECT service_date::text || '-' || uid, uid, service_date, NOW() FROM e2e_midnight_dep
ON CONFLICT DO NOTHING;

INSERT INTO darwin_calls
  (rid, tiploc, wtd, ssd, is_cancelled, platform, platform_confirmed, platform_suppressed,
   departure_et, departure_delayed)
SELECT service_date::text || '-' || uid, 'E2EMIDA', to_char(local_at, 'HH24:MI'), service_date,
       FALSE, dar_platform, dar_conf, FALSE,
       to_char(local_at + delay * INTERVAL '1 minute', 'HH24:MI'), FALSE
FROM e2e_midnight_dep
ON CONFLICT DO NOTHING;
