# Distant Signal style guide

How the Distant Signal frontend looks, reads and behaves. This is the
versioned, plain-text copy of the illustrated guide published at
<https://claude.ai/code/artifact/5fa075dc-fa7e-43b9-a94b-2a43393ac77d>,
first derived from the code at `a04c9696` on 29 Sep 2026 and redrawn from
`main` at `80b1a8a8` on 8 Nov 2026. The illustrated guide has rendered
specimens of every component; this file has the rules. Where they
disagree, the code wins, then this file (see
[Changes since the illustrated guide](#changes-since-the-illustrated-guide)).

Every value here is the product's own: Mantine 9 with a grape primary, the
system font stack, and the WCAG AA overrides in `frontend/app/globals.css`.
Rules marked *(convention)* are patterns in the code, not decisions written
down anywhere else.

Why the rules are what they are, the tells to avoid and how to run a
design change are in [the frontend design guide](frontend-design-guide.md).

## Principles

- **Mantine first.** Everything is a Mantine 9 component styled through
  theme tokens. The brand is one decision, `primaryColor: 'grape'`; fonts,
  spacing and radius are Mantine defaults. (`lib/theme.ts`)
- **AA or it doesn't ship.** Contrast is measured, not eyeballed. Where a
  Mantine default falls under 4.5:1, `globals.css` swaps the shade and
  `globals.test.ts` asserts it.
- **Colour means status.** Grape is the brand and the only accent. Green,
  yellow, orange, red, blue, teal and gray carry meaning about trains and
  lines, never decoration.
- **Honest data.** Show when data was fetched, say where it came from
  beside the data itself, and omit a value rather than invent one. Every
  feed gets its licence-mandated credit ([Data credits](#data-credits)).

## Colour

The colour scheme follows the OS by default (`defaultColorScheme="auto"`);
the colour theme picker on `/account/preferences` (`ThemePreference`) offers
match device, light and dark. `primaryShade` stays at
Mantine's default (light 6, dark 8) because raising it would shift every
status badge too. Instead `globals.css` substitutes grape 7 for links and
filled grape in the light scheme only.

### Grape

| Shade | Hex | Use |
| --- | --- | --- |
| 4 | `#da77f2` | Dark scheme links (5.84:1 on `#242424`) |
| 6 | `#be4bdb` | Body wash at 6% only; never text (4.02:1 on white fails) |
| 7 | `#ae3ec9` | Light scheme links, filled buttons, focus ring, skip link (white 4.85:1) |
| 8 | `#9c36b5` | Light filled hover; dark filled (white 5.82:1) |
| 9 | `#862e9c` | Dark filled hover; light-variant text on grape 1 (5.59:1) |

### Surface and text tokens

| Role | Token | Light | Dark | Note |
| --- | --- | --- | --- | --- |
| Page background | `--mantine-color-body` | `#ffffff` | dark 7 `#242424` | Plus a grape 6 wash at 6% fading out by 70vh |
| Text | `--mantine-color-text` | `#000000` | dark 0 `#c9c9c9` | |
| Dimmed text | `--mantine-color-dimmed` | gray 7 `#495057` | dark 1 `#b8b8b8` | Overridden from gray 6 (3.32:1) and dark 2 (4.04:1) |
| Placeholder | `--mantine-color-placeholder` | gray 7 | dark 1 | Same override as dimmed |
| Card / surface | Card bg | `#ffffff` | dark 6 `#2e2e2e` | Border gray 3 `#dee2e6` / dark 4 `#424242` |
| Link | `--mantine-color-anchor` | grape 7 | grape 4 | Light overridden from grape 6 |
| Filled grape | `--mantine-color-grape-filled` | grape 7, hover 8 | grape 8, hover 9 | Text pinned white by `variantColorResolver` |
| Filled red (destructive confirm) | `--ds-filled-red-fill`, `-fill-hover`, `-text` | red 9 `#c92a2a`, hover `#ad2424`, white text | same | `variantColorResolver` sends filled red here: 5.46:1 (Lc -81), hover 6.87:1 (Lc -87). `--mantine-color-red-filled` is untouched |
| Destructive menu item | `--ds-menu-danger-text` (as `Menu.Item color=`) | `#ad2424` | red 3 | `color="red"` is red 6 in both schemes (3.28:1 on white); ≥5.6:1 on the hover tint too |
| Error text | `--ds-color-error-text` | red 9 | red 4 | App-owned token |
| Good / bad icon | `--ds-color-good-icon`, `--ds-color-bad-icon` | green 7 / red 7 | green 4 / red 4 | Non-text glyphs |
| Severity text | `--ds-severity-<group>-text` (`severityGroupTextColor`) | green `#226c30`, gray 7, blue 9, yellow `#964d00`, red 9 | shade 4 of each | Same hue as the group's `StatusBadge`; each ≥5.4:1 on a card |
| Dimmed text in a tooltip | `--ds-tooltip-dimmed-text` (as `--mantine-color-dimmed` inside `.mantine-Tooltip-tooltip`) | gray 4 on the gray 9 tooltip | gray 7 on the gray 2 tooltip | The page's dimmed shade was under 2:1 there (`DataFreshnessInfo`) |
| Severity pill | `--ds-status-badge-<group>-fill`, `-text` (`statusBadgeColors`) | green `#287f39`, gray 7, blue 9, red 9, each with white; yellow 5 with black | green `#287f39`, gray 8, blue 8, red 9 with white; yellow 5 with black | `StatusBadge` only; each ≥5:1 and APCA Lc 75 |
| Light-variant text | `--mantine-color-*-light-color` | yellow `#964d00`, orange `#a5370b`, green `#226c30`, teal `#076b4c`, blue `#165b9c`, red `#ad2424` | shade 0 | Off-palette hexes (shade 9 scaled toward black), each ≥5.6:1 on its shade-1 background; gray and grape keep shade 9 |

App-owned tokens are prefixed `--ds-`. The overrides use
`html:root[data-mantine-color-scheme=…]` so they beat MantineProvider's
later-injected `:root` block on specificity.

### Semantic roles

| Colour | Means | Used for |
| --- | --- | --- |
| green | Good service, on time, arrived, **success** | Severity `good`; "On time"; "Arrived"; every success Alert ("Saved.", "Added to …") |
| gray | Informational, neutral, unknown | Severity `informational`; unchanged platform; "Awaiting first report"; provenance badges; "Affected line"/"Affected station" tags; the trip planner's "N changes"; a paused regular journey's "Paused" |
| blue | **A planned or changed arrangement, not a fault** | Severity `planned` (Planned Closure, Part Closure); incident "Planned work"; a changed platform |
| yellow | Minor disruption, caution, partial data | Severity `mild`; journey leg "Delayed"; "Some of this range isn't available" |
| orange | Running late, skipped stop, draft | "12 min late"; "Not stopping at your station"; draft legal page |
| teal | Early, or a live board source | "3 min early"; ETA "Live departure board" |
| red | Severe, cancelled, errors, destructive actions | Severity `severe`; cancelled trains and platforms; every error Alert; delete buttons |
| grape | Brand, primary action, links, product notices, **"you need to act"** | Buttons, links, focus; informational Alerts (Delay Repay estimate, API-key note, "Creating a line needs an account"); "Needs a train picked" and the open-leg card |

Blue used to carry five meanings; see the decision recorded in
`docs/superpowers/specs/2026-08-18-grape-theme-design.md` ("Open
question", 2026-09-29). Chart series colours (`TrendsCharts`) are data
encodings, not status, and are outside this table.

## Typography

One family: the Mantine system stack, for body and headings. No web fonts
are loaded anywhere, including the standalone pages. Monospace uses
Mantine's `ui-monospace` stack. Headings are weight 700; card titles 600,
list-row titles 500.

| Size | px / line-height | Example |
| --- | --- | --- |
| h1 | 34 / 1.3 | Account & data |
| h2 | 26 / 1.35 | Page not found |
| h3 | 22 / 1.4 | Download my data |
| h4 | 18 / 1.45 | a subsection |
| md | 16 / 1.55 | Body copy |
| sm | 14 / 1.45 | Supporting copy inside cards |
| xs | 12 / 1.4 | Timestamps, credits, freshness rows (dimmed) |
| badge | 11 / 700 (`StatusBadge` 12 / 700) | Platform 4 |

- Heading level and visual size are set separately. Pick the level for the
  outline; the size follows from it (see [Heading rules](#heading-rules)).
- Every badge is sentence case with `tt="none"`, the severity
  `StatusBadge` included ("Minor delays", via `severityBadgeLabel`):
  "12 min late", "Not stopping at your station", "Planned work", "AI
  summary". There is deliberately no
  theme-level Badge default (`lib/theme.ts` explains why).
- At most three badges in a row, in the order severity (`StatusBadge`),
  state (`StateBadge`), then "AI summary" (`AiGeneratedBadge`). `BadgeRow`
  takes one badge per slot, so a fourth or a different order can't be
  written. Lines, operators and stations an item affects are dimmed text,
  operators by name, not pills; so are provenance (data quality, a
  ticket's source) and group roles. Don't badge what the severity already
  says (no "Real-time" badge).

## Spacing, radius and elevation

- Spacing scale: xs 10 · sm 12 · md 16 · lg 20 · xl 32 px. Pages pad with
  `p="lg"`. Stacks use `gap="md"` between page blocks, `gap="lg"` between
  section cards, `gap="xs"` or `"sm"` inside a card.
- Radius: xs 2 · sm 4 · md 8 (default) · lg 16 · xl 32 px. Cards, buttons,
  inputs and alerts are 8px; badges are pills. Nothing overrides radius.
- Elevation: borders do the work. `shadow="sm"` only on a clickable card
  (`ClickableCard`: journey and train rows, `LineStatusCard`, the linked
  /status tiles); a card that only holds content or its own controls
  (`OperatorStatusCard`, a regular journey and its return) is flat. No
  coloured left-border accents (the open-leg card's is its one,
  deliberate, non-colour-only exception; see Accessibility). Mantine drops
  shadows in dark mode.

### Design tokens

`tokens` in `frontend/lib/theme.ts` names the app's own values on top of
Mantine's theme. Spread them; don't repeat the numbers.

| Token | Value | Use |
| --- | --- | --- |
| `tokens.card.static` | `withBorder` | A card that only holds content or its own controls |
| `tokens.card.link` | `withBorder`, `shadow="sm"` | A clickable card (`ClickableCard`) |
| `tokens.statusTile` | value xl/700 (spacing and label in `.statusTile`) | `StatusTile`, a count and its label (`/status` top strip) |
| `tokens.statusCard` | padding lg, title clamp 2, reason clamp 3 | `StatusCard` (lines, operators, the /status mode cards) |
| `tokens.iconButton.clear` | 24px | The clear button inside a field; the theme gives it to every `clearable` one |
| `tokens.iconButton.field` | 36px | An `ActionIcon` beside a 36px input (`CopyableLink`) |
| `tokens.iconButton.pageAction` | 44px | Page-level pin and share (`PinToggle`, `ShareButton`, review §2.10) |

A new shared value goes here first, with a comment saying where it is
used, rather than as a literal in a component.

## Layout and page templates

- App shell: skip link → `nav aria-label="Main"` → `<main id="main-content">`
  → footer. Sticky footer via `body { display:flex; min-height:100vh }` and
  `main { flex: 1 }`.
- Nav, main and footer share `Container size="lg" px={0}` (1140px max) and
  20px of side padding (`lg`), so their content edges line up. The bar is 60px minimum, `px="lg" py="md"`,
  with a bottom border (`--ds-chrome-border`: gray 6 in light, dark 2 in
  dark, 3:1 or better against the page, since the bar's fill is the page
  colour and this rule is what marks it as a region; the footer's top rule
  uses the same token) and a dashed "sleeper" rule (20px dash, 16px gap,
  text colour at 20%).
- The bar starts with the wordmark (`Wordmark`: the favicon's signal arm on
  its grape tile, 24px, then "Distant Signal" in 16px bold). Its links are
  Journeys, Trains, Status, Lines, Operators, Stations and Incidents
  (`lib/navLinks.ts`). Journeys is the one tracking entry: it opens the
  Journeys page (`/journeys`; `/track/mine` redirects there) and stays
  marked current on `/plan`, `/track`, a tracked train's page
  (`/train/by-id/...`) and every `/journeys` page. Trains is the
  timetable (`/trains`): a station's departures and arrivals, the trains
  between two stations, or a train by headcode or UID, with no tracking or
  journey steps in the way. It stays marked current on the train pages
  its results open (`/train/[uid]/[date]`), where tracking is a light,
  secondary button. Journeys links to it ("Find a train") where someone
  needs to pick a train, rather than embedding a search of its own.
  Starting a journey is not a nav entry: "Plan a journey" (`/plan`;
  `/journeys/new` redirects there) is a button on the Journeys page and at
  the top of the home page's "Upcoming journeys", and a link on station
  and stop pages. It plans a route, or starts from a train you know or a
  Tube, bus or walk leg (a segmented control: "Plan a route for me", "I
  know my route", "Tube, bus or walk"), and under it "Other ways to
  start:" links "Find a train" (`/trains`) and "Regular journeys"
  (`/journeys/regular`). Logged out,
  "Upcoming journeys" is a teaser in the same
  frame: one flat card saying what tracking a journey gives you, a "Log
  in or sign up" `LoginControl` button and a "Plan a journey" link
  (`UpcomingJourneysTeaser`). From `sm` up the card is one row: the text
  (at a readable measure) on the left, the button on the right, vertically
  centred; on a phone they stack, start-aligned. No settings live in the bar: the theme and pride flag are
  on `/account/preferences`, reached from the account menu, the drawer and
  the footer.
- One exception: a logged-out visitor at `md` and up gets a gear
  (`PreferencesNavIcon`, labelled and tooltipped "Preferences") beside
  "Log in". It is a link to the settings page, not a control, and they
  have no account menu or drawer to reach it otherwise. Logged in, the
  account menu does that job, so the gear is left out.
- Primary links show at `md` (62em) and up; below that they move into the
  burger `Drawer` (`AppNavDrawer.tsx`). Both render one list,
  `primaryNavDestinations` in `lib/navLinks.ts` ("Trams and metros" joins it
  after "Lines" while a transit network is served), and a unit test holds
  everything the drawer offers equal to what the wide layout reaches (bar,
  account menu or gear), so no page is drawer-only.

### Page widths

| Width | Use |
| --- | --- |
| 1140px | Dashboards and lists (status, lines, trains, stations) |
| 640px | `form`: forms, settings and short lists (`/account`, `/groups`, `/lines/new`, `/track`) |
| 600px | `reading`: pages of prose, about 70 characters a line (`LegalPage`, `/attribution`, `/connect-claude`) |
| 760px | `reference`: prose with tables or code (`/developers`); its text keeps the `reading` width |
| 280px | Tooltip max width (`DataFreshnessInfo`) |

- A narrow page is a `PageColumn` (`components/PageColumn.tsx`) with one of
  the three named widths, which include its 20px side padding. Don't write a
  `maw` on a page, and don't add a width.
- Every narrow page sits against the left edge of the page container, so its
  heading is level with every other page's. Never centred.
- A form on a full-width page (Plan a journey) is capped with
  `maw={FORM_CONTENT_WIDTH}` (600px: 640px less the padding), so its fields
  are as wide as those on a `form` page; its results use the full width.
- Prose on a full-width page (an incident's description) gets
  `className="ds-measure"`, the same line length.

### Heading rules

- Exactly one h1 per page, `<Title order={1}>` at full h1 size (34px;
  `PageHeader` draws it at h2 size, 26px, on a phone).
  One exception: the logged-in home page is a dashboard of equal
  sections led by whichever journey sections apply, so no section can be
  its title. Its h1, "Home", is visually hidden, and every section on it
  ("Current journey", "Upcoming journeys", "Your lines", ...) is an h2.
- Everything below the h1 uses **`SectionTitle`** (`components/SectionTitle.tsx`),
  which derives the size from the level so the two can't drift:

  | Level | Tag | Drawn at |
  | --- | --- | --- |
  | Section (`order` 2, default) | h2 | h3 size, 22px |
  | Subsection (`order={3}`) | h3 | h4 size, 18px |
  | Sub-subsection (`order={4}`) | h4 | h5 size, 16px |

  This applies on every page, dense detail pages included. Never leave an
  `order={2}` unsized: at 26px it reads as a second page title on mobile.
- Section cards are `<Card withBorder component="section" aria-labelledby=…>`
  with a `SectionTitle` carrying the matching `id`.
- An h1 never widens the page: a word longer than the line breaks (a
  global `h1` rule in `globals.css`), so a typed or feed name needs nothing
  of its own, in a wrapping row or a `nowrap` one.
- Error and not-found pages use `<Title order={1} size="h2">`, dimmed
  explanation, then a way out (`NotFoundPage` has three). The standalone
  offline page matches.
- Never skip heading levels. A small bold label naming a group is still a
  real heading, `<Title order={3} size="sm">`, not bold `Text`.
- Chart titles inside `TrendsCharts` are sized `h6` by that component and
  are not section headings.

### Breakpoints

| Token | Width | What changes |
| --- | --- | --- |
| xs | 36em · 576px | Group header actions and member rows stack; standalone-page buttons go full width |
| sm | 48em · 768px | Issue rows stack and clamp to 2 lines; the /lines filters open as a bottom sheet instead of a popover and its table cells drop to 6px side padding; journey-progress slots shrink 56→44px |
| md | 62em · 992px | Nav links move from the bar into the drawer |
| lg / xl | 75em / 88em | No custom behaviour |

## Components

- **TextLink** (`components/TextLink.tsx`): every text link. `underline="hover"`
  (default) for positional links; `underline="always"` plus `inline` for a
  link in running text. Hrefs with a URL scheme (`https:`, `mailto:`)
  render a plain `<a>` instead of `next/link`. `tone="inherit"` is only for
  credit and licence links inside dimmed or statement text (`DataCredits`,
  `NationalRailCredit`, `/attribution`) and a link in a coloured alert, where
  the anchor grape has too little contrast: the link keeps the surrounding
  colour and is marked by its underline alone. Don't hand-roll
  `<a style={{ color: 'inherit' }}>`. `external` opens a new tab and marks
  it with the `ExternalLinkIcon` SVG plus visually hidden "(opens in a new
  tab)"; never write "↗" into link text. No text arrows on links: a back
  link says "Back to groups", a forward link says what it opens ("Next
  trains", "Full day's timetable").
- **ConfirmActionButton** (`components/ConfirmActionButton.tsx`): every
  "are you sure?" action (delete, remove, leave, stop tracking, promote,
  demote). One trigger style: `size="xs"`, red outline for `tone="danger"`
  (the default), default variant for a reversible `tone="neutral"` change.
  The modal's confirm button is named "Confirm <actionName>" ("Confirm
  delete journey"), so it never shares a name with the trigger and still
  contains its visible text. A 401 shows `loginPrompt` ("Log in to delete
  this journey") as a `LoginControl` link; any other failure reads through
  `failureFromResponse`/`describeFailure`. The `Delete*Button`/`Remove*Button`
  components are thin wrappers that pass the request, copy and
  `onSuccess`. Never hand-roll a confirm `Modal`.
- **LoginControl** (`components/LoginControl.tsx`): the one login link,
  carrying `return_to` and `prefetch={false}`. It opens `/account`, which
  logged out is "Log in or sign up" (`LogInPrompt`): the accounts that work,
  a button for each on to the login service, then what an account gives you
  and what works without one. Only those buttons link to `/api/auth/login`
  (and "Confirm it's you" before an account is deleted, which doesn't know
  which one to name). "Continue with Discord", "Continue with Google" and
  "Continue with Microsoft" share one look, `--ds-provider-button-*`, that
  Google's rules fix, and carry the company's mark as it publishes it
  (`ProviderMarks`): don't recolour or resize one, or make one button stand
  out. "Staff sign-in" is a quieter button below them. The reminder of the
  last button pressed appears once scripts run, in room kept for it, so that
  no button moves (`classes.advice`). A failed
  or cancelled login comes back there and says so (`LoginFailedNotice`).
  `LoginPromptModal`'s `loses` says what will have to be entered again.
  `variant="link"` (default) for "Log in to …" under a failed action or in
  the nav, where `/account` marks it as the current page;
  `variant="button"` for a page whose one anonymous action is logging in
  (`/groups/join`, `/groups`), followed by the LEG-1 consent
  note. The button keeps its natural width in any parent (its wrapper is
  `align="flex-start"`), never a full-column bar.
- **ClickableCard**: every box the whole of which is clickable. See
  [Clickable cards](#clickable-cards).
- **ButtonLink** (`components/ButtonLink.tsx`): an in-app link drawn as a
  button ("Create a group", "Edit line", "Back to chat"). One `<a>`, never
  a `<button>` inside a `<Link>`; usable from Server Components.
- **CopyableLink** (`components/CopyableLink.tsx`) and **useShareOrCopy**:
  every copy-to-clipboard value (invite and share links, the MCP server
  URL and install commands, the connector URL). A read-only field, a 36px
  outline `ActionIcon` ("Copy MCP server URL", or "Share invite link" with
  `share`, which tries the Web Share API first), and a polite live region
  reading "Copied." or "Couldn't copy. Select the text and copy it
  yourself." `ShareButton` uses the same hook at the 44px page-action size.
  Every public canonical page (station, line, stop, incident, train) has one
  in its header, right of the title and after the pin where there is one. On
  station, line, stop and journey pages that header is `PageHeader`. A
  page whose URL can carry view state (`?date=`, `?cursor=`) passes `path`, its
  clean path, so the shared link has none of it.
- **ShareJourneyControl** (`components/ShareJourneyControl.tsx`): the
  journey page's owner-only share control, in the same pattern, placed in the
  page header, right of the title (a page-level control like `ShareButton`
  on other pages), before the actions menu: one 44px
  outline gray share icon ("Share this journey") that opens a popup of the
  same title. The popup holds the link section (`JourneyLinkSection`: "Anyone
  with the link can view this journey." and "Create link", or the
  `CopyableLink` with Extend 30 days, Regenerate and Revoke) and, only for a
  viewer in at least one group, the group section (`JourneyGroupSection`).
  Creating a link is always an explicit step, never done by opening the popup.
- **DelayBadge** (`components/DelayBadge.tsx`): the one delay badge, worded
  by `lib/serviceStatus.ts` ("12 min late" orange, "3 min early" teal, "On
  time" green). `DELAY_TONE_COLOR` is the one delay-to-colour table;
  `JourneyProgress`'s stop markers read it too.
  In a narrow table column (`compact`) it reads "+12 min" or "−3 min"
  below `sm`, with the full words kept for screen readers (`PhoneLabel`).
- **Nearby stations** (`app/stations/NearbyStationList.tsx`): the "Use
  my location" results under a "Nearest stations" label, in
  `ServiceRowList`'s bordered, divided list. Each row is one link to the
  station page, at least 44px tall, with hover, active and an inset focus
  ring: "Woking (WOK)" on the left at 500, the distance in its own
  right-hand column, sm, dimmed, tabular figures, always "0.4 km" (km to
  one decimal place). The link is named "Woking (WOK), 0.4 km away".
- **Route text**: a route reads "KGX to YRK" on screen and to a screen
  reader alike. `lib/stationLabel.ts` (`routeLabel`) joins the ends with
  "to", so its strings go straight into JSX, titles, `aria-label`s and `Select` options. Never "→" in copy.
- **Journey names**: one rule, `lib/journeyName.ts`, wherever a journey
  is listed, headed or previewed (the Journeys list, the journey page, group
  rows, regular journeys, share-link previews, Connected apps). The name
  is the owner's custom name, verbatim. Without one it is the whole route and the
  first day: the FIRST leg's origin to the LAST leg's destination,
  "London Kings Cross (KGX) to Edinburgh (EDB), 17 Sep 2026", through
  `routeLabel`, so both ends fall back to codes together ("KGX to EDB").
  Never the current leg's or the first leg's destination. A secondary
  line, `journeyPreviewLine`, brings back the route and date a custom name
  hides and adds "3 legs" for a multi-leg journey, joined by " · ". The
  journey page shows the route and date under a custom name; its per-leg
  summary already counts the legs. Only a date, no time: until a leg has
  a train its time is a window, and a name must not change shape when a
  leg resolves. Unresolved, untracked and cancelled legs name the journey
  like any other (a leg end with a name but no code shows its name); the
  status badge says what is wrong. Never "Unknown station": with no
  origin to name, the first leg's train stands in ("Train W12345, 17 Sep
  2026", "Train W12345 to York (YRK), 17 Sep 2026"), else "Journey on 17
  Sep 2026"; a train leg's card is titled by its train, or "Train leg"
  before it has one. No legs: "Journey with no legs yet". A regular
  journey has no single day, so it has no date: its custom name, else its
  route and target ("Woking to London Waterloo, leave after 07:45"), else
  its legs' route. A share-link preview leaves the
  custom name out (it is the owner's private label) and uses the default
  name. Push notifications name a journey "'Custom
  name'" or "your journey to Edinburgh" and a leg by its position and
  route, "Leg 2 of your journey to Edinburgh is delayed", stations by name
  ("York to Newcastle"), or codes on both ends when either name is
  unknown.
- **Buttons**: Mantine Button sm, 36px, 14px/600, radius 8. Filled grape
  for the primary action, light for secondary, default for neutral, red
  filled for destructive (white on red 9, `--ds-filled-red-*`). A
  destructive `Menu.Item` takes `color="var(--ds-menu-danger-text)"`,
  never `color="red"`. Icon buttons are
  `ActionIcon` subtle or outline with 16px SVGs.
  A page's one anonymous action, `LoginControl`'s button variant, is 44px
  (`tokens.button.touch`), the same touch target as the page-action icon
  buttons.
  Give a taller button `mih`, never `h`: in large text a label wraps, and the
  button has to grow with it. A short button beside flexible content (a select
  or a long name, in a row that doesn't wrap) needs `flex="none"`, or the
  content squeezes it and its label breaks inside a word.
- **StatusBadge**: filled, sentence case ("Part suspended"), 12px/700, in its
  severity group's hue. Fill and label come from `--ds-status-badge-<group>-*`
  (`statusBadgeColors`), not `autoContrast`: black text on a red, blue, gray
  or green fill passes WCAG 2's ratio but is hard to read at badge size, so
  every fill takes white except yellow, which takes black.
- **PlatformBadge**: the one badge for every National Rail platform,
  sentence case. The variant says how sure it is, the colour whether it
  changed, a strike-through what no longer applies; the spoken words say
  all of it (`lib/platformLabel.ts`). A null platform renders nothing.

  | State | Look | On screen (`compact`) | Spoken |
  | --- | --- | --- | --- |
  | Booked (timetable only) | gray outline, number underlined in dots | Platform 4 (booked) ("4") | Platform 4 (booked, not confirmed) |
  | Live (on a board, unchanged) | gray light | Platform 4 ("4") | Platform 4 |
  | Confirmed | filled gray (`StatusBadge`'s informational fill and label tokens) | Platform 4 ("4") | Platform 4 (confirmed) |
  | Changed | blue light, filled once confirmed (`StatusBadge`'s planned tokens); new number first, then "was" and the old number in lighter type, struck through | Platform 9 was ~~6~~ ("9 was ~~6~~") | Platform 9 (changed from 6) |
  | Cancelled | red light, struck through | ~~Platform 4~~ ("~~4~~") | Platform 4 (cancelled) |

  Every state but a plain live one has a `title` tooltip, which only
  repeats what is shown or spoken. A changed platform is blue, never
  orange or yellow: those mean late and disrupted, and a delay badge sits
  beside it. `compact` (under a Platform column header) is the short form
  below `sm`, the column header "Plat".
- **Boards never cut a destination.** A service row (`ServiceRow` and the
  Irish, tram and TfL boards in its frame) wraps the destination and the
  details line, and a long status wraps before the destination has less
  than 7rem. The station board's destination column keeps a minimum
  width, so "From" doesn't squeeze "Boardwick" onto two lines, and on a
  board up to 20rem wide the platform moves under the destination.
- **Rows keep their status with large text.** Where the text is too big for
  the width, a row's status goes under the destination and is never pushed
  off the row. Use a container query: it measures the row's own list, and
  its rem follows a font size set on `<html>` as well as the browser's
  default one, which is all a media query's em follows.
- **Badges are never cut short.** Mantine's Badge ellipsis is off for
  `StatusBadge`, `DelayBadge` and `PlatformBadge` (`globals.css`): a
  badge is as wide as its words, and a layout too narrow for them shortens
  the words (`compact`) or moves the badge, never trims it.
- **Segmented controls are never cut short either.** Mantine keeps each
  label to one line with an ellipsis, so three or more options that don't
  fit a phone stack: `orientation="vertical"` in a dialog
  (`AddJourneyLegButton`), or below `xs` only with `.ds-entry-mode-control`
  (Plan a journey), whose labels also wrap rather than clip. Two options
  that fit most phones take `data-options="2"` too (Track a train), which
  stacks them only below 24em.
- **Rows wrap before they cut.** A title with badges beside it is a
  `StatusRow`: it keeps at least 12rem for the title, and when the row has
  no room for both, the badges go under it. The title is never clamped, as
  its end is often the date. `wrap={false}` is only for an
  icon button. Don't put user or feed text in a `Group wrap="nowrap"`
  beside something that can't shrink.
- **Paired fields** (From and To, earliest and latest) are a `FieldPair`:
  side by side from `xs`, stacked below it, so a phone shows the whole
  value.
- **Journey progress on a leg** (`JourneyProgress` with `legRange`): the
  line runs from the boarding stop to the alighting stop. Where the train
  also calls before boarding or after getting off, a 32px dashed stub
  fades out past that end circle, with an xs dimmed "+3 stops" under the
  end's label; the group's accessible description says it in words ("The
  train starts at X, 3 stops before you board"). Nothing is drawn on a
  side where the leg starts at the origin or ends at the terminus.
- **Calling-point table** (`JourneyTimeline`): below `sm` the delay sits
  under the Actual time instead of in its own column, cells have 6px side
  padding, and the table only scrolls sideways (inside its own box) when a
  station name leaves no other way.
- **StatusCard** (`components/StatusCard.tsx`): the one status card. A
  name (600, clamped to 2 lines) with its `StatusBadge` on a row that never
  wraps, the reason (sm dimmed, clamped to 3), detail lines, then a footer
  pinned to the bottom edge. With `href` it is a `ClickableCard` whose
  name is the link; without, it is flat because it holds its own
  controls. `LineStatusCard`, `OperatorStatusCard` and the /status mode
  cards are built on it. A mode card's badge is the worst severity in the
  slice, and the count is a sentence ("2 of 120 lines affected.").
- **StatusTile** (`components/StatusTile.tsx`): a count over its label,
  the /status strip. Below `sm` the five sit two over three (the two
  disruption counts on top), small enough that the lines to watch start in
  the first phone screen, and a linked tile's label is in the link colour;
  from `sm` up, five across with a "View lines" cue. With larger text the
  strip's container query puts fewer on a row, never a cut label. Labels
  are sentence case (`severityGroupLabel`). `severity` colours a linked
  tile's count in its group's hue (`--ds-severity-<group>-text`), so the
  strip reads red to green like the badges; the label still names the
  group, and a zero tile stays dimmed. Colour goes on the count, never a
  left-border accent. From `sm` up, count and label sit at the top of every
  tile, so they line up across the row whether or not a tile has the
  "View lines" cue, which drops to the bottom edge.
- **StateBadge** and **BadgeRow** (`components/StateBadge.tsx`): every
  badge that states a thing's state, light variant, sentence case, coloured
  by a semantic `tone` (neutral gray, good green, caution yellow, late
  orange, early teal, planned blue, critical red, action grape), never by a
  colour picked at the call site. `href` makes it an in-page anchor. It
  takes no ref, so a `Tooltip` wraps it in a `<span>`.
- **LazyTooltip** (`components/LazyTooltip.tsx`): a tooltip repeated down
  a long list, such as each /lines row's pin star and "No data" badge. It
  renders only its trigger until the first hover or keyboard focus, then
  mounts the theme's `Tooltip` and behaves the same, so a page of rows
  doesn't set up hundreds of closed tooltips while it hydrates. A one-off
  tooltip stays a plain `Tooltip`.
- **PageHeader** (`components/PageHeader.tsx`): the top of a station, line,
  stop or journey page. The h1 takes the room the pin and share buttons leave and
  wraps beside them, never in the middle of a word: when its longest word
  doesn't fit, the buttons go under it together. `ShareButton` goes inside
  `PinToggle`, and a journey's share icon inside `JourneyActionsMenu`, which
  keeps the two on one row. Status, then links, go under
  the title. Don't write a `Group`
  of a title and its buttons on a page: it wraps the buttons onto a row of
  their own.
- **JourneyActionsMenu** (`components/JourneyActionsMenu.tsx`): everything a
  journey's owner can do to it, in one "More actions for this journey" menu
  after the share icon, so the status is the first thing under the name. A
  new journey action is an item there, not a button. Deleting is last, under
  a divider. While an item is still working after the menu closes, the
  menu's button shows a spinner and stays enabled, as it has the focus.
- **InlineList** (`components/InlineList.tsx`): short items in a row with a
  dot between them ("On this page"). The dots are CSS, so none starts or
  ends a line. Don't put a "·" element between wrapping items.
- **A tracked train's buttons** (`TrackedTrainOwnerControls`, the
  notification switch) go in `TrainJourneyPanel`'s `ownerControls`,
  under the train's status, last report and delay, and above its stops.
- **Wordmark** (`components/Wordmark.tsx`) and `lib/brand.ts`: the signal
  arm (one geometry, checked against `app/icon.svg`) beside the name.
  `data-site-title` (the pride hook) stays on the name only.
- **Link previews** (`lib/previewImage.tsx`): a route's `opengraph-image.tsx`
  renders its own title on the brand template (the bare arm and the name,
  the title below, on a grape 7 to 9 gradient). Static pages pass their
  `metadata`, so the two can't disagree. Titles never come from the
  request. Every other
  route falls back to `public/opengraph-image.png`, the template's no-title
  form. A route with its own image passes `OWN_PREVIEW_IMAGE` to
  `pageMetadata`: an explicit card image would otherwise win over it.
  The bare arm is cropped to `signalMarkBounds` (the shape's own extent,
  raised fishtail tip included), never a hand-picked box. Re-save
  `public/opengraph-image.png` whenever the template or the mark changes.
- **Live link previews** (`lib/livePreview.ts`): an incident, a line, a
  station and a train (`/train/{uid}/{date}`) have a card drawn from live
  data (`renderStatusPreviewImage`, mapped by `lib/incidentPreview.ts`,
  `lib/linePreview.ts`, `lib/stationPreview.ts` and `lib/trainPreview.ts`,
  served from `{page}/card.png`). A band in the
  severity pill's colours names the state in words ("Minor delays",
  "Disruption in progress", "Cleared") with its time ("As of ...",
  "Updated ..."); below it the wordmark, the title clamped to three lines,
  what is wrong, line chips and one-line facts. A line or station card
  ends "A snapshot in UK time: open the page for live status". The page
  lists the card itself with `?v=`, a digest of the state it shows (never
  a timestamp), so a new state is a new URL in chat apps that cache
  images; it is not an `opengraph-image.tsx`, whose URL can't carry that.
  `og:description` stays evergreen; the live part is in the image only.
  The routes read through the "Reads for link-preview images" in
  `lib/api.ts` (anonymous, no client IP, shared for a minute) and draw
  the PNG per request, which the CDN caches. No departures on a station
  card: they go stale in minutes and a chat app shows the card for hours.
  A train card's band is its state ("On time", "12 min late" in the late
  badge's orange, "Cancelled", "Terminates at X" in red, "Planned"); the
  lead says where it last called, or why it was cancelled, or its
  timetable end to end; then the next stop or the origin's platform, and
  the operator and headcode. Live only on its day: a future train, or one
  whose day is over, gets a static card under its date. No progress
  strip. A tracked train's `/train/by-id/...` page needs its owner's
  session, so it has no card and keeps the site-wide image.
  Sample cards: `frontend/test/fixtures/preview-cards/`.
  Every card route follows one convention, so a new one is a copy of
  `app/stations/[crs]/card.png/route.tsx`: `dynamic = 'force-dynamic'`,
  never ISR (`revalidate` or `generateStaticParams`: ISR serves a stale
  card once after a change, would store a 503 over a good card and writes
  a file per id tried; `lib/livePreview.ts`, "Caching"); reads only through the
  `getPreview*` functions in `lib/api.ts` (no session cookie, no client IP,
  so Next's data cache is shared); the id checked against the page's own
  pattern before any request; `LIVE_PREVIEW_CACHE_CONTROL` on the PNG and on
  a 404 (never `notFound()`, never a thrown 404); the data's credit as
  `plainCredits` text, drawn on the card. Every string drawn is cut to the
  characters the bundled Geist has (`lib/previewGlyphs.ts`: an emoji or an
  unsupported script is left out), since next/og would otherwise fetch a
  font or emoji from a third party mid-render. The route's `GET` is wrapped in
  `guardPreview` (`lib/previewRoute.ts`), which limits each client's
  renders (`lib/previewRateLimit.ts`, a 429) and makes an api outage a
  noindexed 503 cached
  for ten seconds (`PREVIEW_ERROR_CACHE_CONTROL`), never an uncached 500 and
  never a failure cached as long as a card; a missing name or operator list
  degrades the card (the bare code, no operators row), not the response.
  Ids are checked against the page's own pattern before any read
  (`INCIDENT_ID`, `isCalendarDate` for a service date).
  The card's vertical budget is worked out before drawing
  (`lib/previewLayout.ts`), not left to `overflow: hidden`: a title wraps to
  two lines when there are three or more facts; when it is still too tall the
  last facts go first, then the chips, then the snapshot note moves into the
  credit block, which is never clipped, so the note can never be lost; the
  lead and the credit always stay. A long unbroken word in a title wraps
  (`word-break: break-word`) and facts end in an ellipsis. The sample cards
  include the worst cases (`regression-*`); add one when a card gains a row.
  A live incident's band time is the card's own ("As of 14:00"), with the last
  change as a fact, so a cached card does not read as live. The page lists the image with
  `livePreviewImage` and a `?v=` digest of the card, and its
  `generateMetadata` calls `notFound()` for a missing public resource, as
  the page does. `proxy.ts` skips `card.png` and `opengraph-image` routes
  (an image has no scripts for a nonce to guard), and `next.config.mjs` locks
  `card.png` down with `default-src 'none'`.
  Cards added with that convention: a transit line and stop, a TfL stop,
  an Irish line, station and train (`lib/transitPreview.ts`,
  `lib/irelandPreview.ts`); a line's history and timetable reuse the line's
  own card (`lib/lineCardImage.ts`) and an operator's history has a neutral
  card (`lib/operatorPreview.ts`; none is listed for an operator the api does
  not know). `/transit` and `/island-of-ireland` have static title cards (an
  `opengraph-image.tsx` and `OWN_PREVIEW_IMAGE`).
- **Capability-token link previews** (a shared journey,
  `/journeys/shared/{token}`, and a group invite, `/groups/join/{token}`;
  `lib/sharedJourneyPreview.ts`, `lib/groupInvitePreview.ts`): the page
  and its `{token}/card.png` show only what the page shows anyone holding
  the link, and only the timetable side of it: a shared journey's route,
  day, departure time, legs and changes and operators, never a live status,
  an owner-chosen name or an id; an invite's group name and member count. The
  band is neutral. The page is `noindex, nofollow` (`NOINDEX_NOFOLLOW`), the
  image sends `X-Robots-Tag: noindex`, and neither is in the sitemap
  (`isExcludedPath`). An invalid, expired or revoked token keeps the
  site-wide card and a friendly page, never `notFound()`. robots.txt
  disallows both paths for `*` and allows them only to the link-preview
  fetchers (`LINK_PREVIEW_FETCHERS` in `lib/robots.ts`), since Slack and X
  obey it and would not unfurl them otherwise; those fetchers are also
  allowed every `*/card.png` and `*/opengraph-image` URL, which `/*?` would
  otherwise block for its query string. The token appears in the
  image's URL and nowhere else in the metadata. The card, its 404 and its
  errors are `TOKEN_PREVIEW_CACHE_CONTROL` (`private, no-store`) and its
  read is uncached, so a revoked link's card goes with the next fetch.
- **Preferences** (`app/account/preferences/page.tsx`): open to everyone,
  never a redirect. Each section is a `PreferencesSection` card.
  - Device-local, no account needed: Appearance (colour theme, pride
    flag), saved in this browser and applied before the first paint
    (Mantine's `ColorSchemeScript`, `PRIDE_MODE_SCRIPT`).
  - Account-backed: notifications, and the Claude API key for accounts
    that can use "Ask about trains". Logged out, these give way to one
    "Account settings" card with a log in link back to the page, never a
    permission prompt that then fails.
  - Logging in or out leaves the device-local settings as they are. The
    account keeps no copy, so there is nothing to merge or overwrite.
  - Linked from the drawer (everyone), the account menu (logged in), the
    bar's gear (logged out, `md` and up) and the footer (everyone).
    `/chat` links here instead of holding the key itself.
- **Page skeletons** (`components/PageSkeleton.tsx`): a route whose server
  fetch holds up the first paint gets a `loading.tsx` built from
  `PageSkeleton` pieces (`SkeletonPageHeader`, `SkeletonText`,
  `SkeletonCardGrid`, `SkeletonRows`, `SkeletonStops`, `SkeletonSection`),
  drawn in the page's real padding, gap, width and card shapes so nothing
  jumps when the data lands. One `role="status"` `aria-busy` region per
  page, named by a visually hidden plain-word label ("Loading line"), with
  everything drawn `aria-hidden`; headings are bars, never real h1s.
  In-page Suspense fallbacks keep using `LoadingPlaceholder`. Today: both
  train routes (`TrainPageSkeleton`) and `/journeys`. Never add
  `app/loading.tsx`.
- **Indexable pages put their h1 in the first flush** (DS-170): a route
  boundary (`loading.tsx`) flushes its skeleton first and streams the whole
  page after it, so a crawler's first HTML is "Loading ..." and the h1
  arrives in a hidden chunk. An indexable page (home, `/lines/[id]`,
  `/tfl/stops/[id]`) therefore has no `loading.tsx`: it reads only what it
  needs for its h1 and key facts before returning (the same read
  `generateMetadata` makes), and keeps slow live data in its own
  `<Suspense>` with a `LoadingPlaceholder` fallback. The home page has no
  session to ask a crawler about: no session cookie means anonymous, so its
  static h1 and summary render at once, and only a visitor with a cookie
  gets `HomeSkeleton` while their session and data load.
- **Home journeys** (`app/(home)/HomeJourneys.tsx`, `lib/homeJourneys.ts`):
  logged in, the home page leads with "Current journey" (a journey whose
  first departure has passed and whose last leg hasn't ended) and then "Upcoming journeys" (first departure
  still to come, soonest first, five then "View all"). "Current journey"
  renders only when there is one; "Upcoming journeys" always does, with a
  light "Plan a journey" button in its header, and says "No upcoming
  journeys." when it is empty. The current journey is one `ClickableCard` with a 2px
  grape border (`.currentJourneyCard`), the only such card on the page:
  its name, its worst status (`JourneyStatusGroupBadge`), the leg under
  way ("Now, leg 1 of 2") with its delay, and the next change or the
  destination with the arrival ("York (YRK), arrive est. 12:12"). With
  two under way at once, the soonest arriving is current and the rest are
  rows under "Also in progress". Upcoming rows are the Journeys page's row
  shape: name, preview line, "Departs 18:00" when known, status badge.
  Journeys other members shared into the caller's groups that they don't
  follow are someone else's travel: never the current journey, and listed
  after the caller's own under an h3 "Shared with you" (under way, then
  soonest first, three then "N more shared journeys are on the Journeys
  page."), each row's dimmed line saying "Shared by Olive in Family". One
  the caller follows sits among their own, as "Shared by Olive". With
  shared ones but none of their own, the empty line reads "No upcoming
  journeys of your own."
  A train leg ends at its actual arrival at the traveller's stop (or
  `completed`), else its live estimate (timetable plus the current
  delay), else the timetable plus `TRAVEL_ARRIVAL_GRACE_MINUTES` (30) when
  there is no live data; never at the timetable alone while a late train
  runs. A cancelled last train ends the journey once it was due to leave;
  an untracked leg ends at its planned arrival (`legEndMs`).
  There is no "Tracked trains" list: a train tracked on its own (no
  journey) is a one-leg journey, current while under way and upcoming
  while still to come, ordered in with the journeys by departure. One
  dated today or yesterday is read in full (`GET /Train/{id}`, under the
  journeys' read cap) and timed exactly as a journey's train leg: under
  way from its live or actual departure, over by `legEndMs`. Otherwise
  (another day, a failed read) its list row decides: over by the api's
  `travelled` (the same arrival rule), or once `completed`, or cancelled
  and due to have left. Its card and row carry its name (route, date and
  time by default), the Track list's badge (`TrackedRowStatusBadge`) and
  link to its train page; the card's facts are "Now" (route and
  departure) and "Destination" with the arrival when read in full ("York
  (YRK), arrive est. 12:07"). A journey's trains
  are shown through the journey. Trains shared into a group are left to
  the Journeys page and the group's page: they are not the caller's own
  travel.
- **Outside link** (under `TrainJourneyPanel`): one quiet link (`size="sm"`,
  underlined, `external`) to the same train on another site, on both train
  pages under the working timetable, never beside the page's own actions.
  A second opinion when our data looks wrong, and what a train did when
  claiming for a delay. It carries only the train's UID and service date.
  There is none for a train with no UID, an Irish train, a Tube or tram trip,
  a pruned train, or a night train whose service date we can't be sure of.
  The owner chose it, so don't remove it in a tidy-up.
- **Station accessibility** (`StationAccessibilitySection`): the section
  opens with its key facts as a definition list (`<dl class="keyFacts">`,
  term above value on a phone and beside it from `xs` up): step-free access
  ("Category A: step-free access to all platforms"), staff assistance, the
  assistance phone, ramps, wheelchairs, toilets, lifts and Blue Badge bays,
  with Yes or No for booleans. Assistance meeting points are numbered from
  1 and named by location ("Meeting point 1: Customer Information Point"),
  never the feed's zero-based name. A note over 280 characters starts
  collapsed behind a "Notes" disclosure whose accessible name includes its
  field. Shorter notes stay inline.
- **Station prose** (`StationAbout`, `StationTimetableSection`,
  `lib/stationSummary.ts`): the station page says what its data says, in
  sentences, server-rendered so it is in the HTML a search engine reads.
  "About X" (platforms, step-free category, facilities the feed says are
  there) and "Trains from X today" (today's timetable from the train
  search, one hour-cached read: the train companies, where trains go with
  links to those stations, the first and last train; a day of 12 trains or
  fewer is listed whole). Each sentence is built from a fact and skipped
  without it, so a station with no data has no section and no empty
  heading. A read that stopped short of the day's end says "more than" and
  "include", never a count or a last train it does not know. The page
  `description` is one sentence of the same facts ("Abbey Wood (ABW):
  served by Southeastern and Thameslink; trains to London Cannon Street"),
  no counts or times (they change by the day), within the 20-word limit,
  and falls back to the generic line.
- **Charts** (`lib/chartTheme.ts`): every chart takes its series colours
  from `CHART_COLORS`, the `--ds-chart-*` variables in `globals.css`. Late
  is orange, cancelled red, skipped stops yellow and a plain count grape;
  each clears 3:1 in both themes. Lines are straight (`CHART_CURVE`), never
  smoothed. Numbers use en-GB separators and the site's units ("80,000",
  "12.5%", "2.5 min"). Ticks read "15 Sep" or "14:30", tooltip headings
  "15 Sep 2026" or "15 Sep, 14:30". Series sharing an axis also differ by
  dash pattern. Sparse buckets are a gray band, never a fake point.
- **Section card**: see [Heading rules](#heading-rules); `Stack gap="xs"` or
  `"sm"` with `align="flex-start"` so buttons don't stretch.
- **Alerts** (light variant): red for errors (title "Couldn't …" or "…
  failed", `role="alert"`), yellow for partial data, green for success,
  grape for product notices and information. No blue alerts.
- **The most urgent notice comes first.** On a train or journey page a
  cancellation or a broken journey sits above every lesser note ("Timetable
  may change", suggestions being off). A wholly cancelled train never reads
  "On time", but keeps a delay it had before it was cancelled.
- **LastUpdated / DataFreshnessInfo**: relative time re-rendered every 30s,
  exact London time in a tooltip; SSR shows the absolute time until mounted.
  A row past its expected age (`DataFreshnessInfo`'s `GROUPS`) ends ", late"
  in words and takes the tooltip's full-contrast text, decided only after
  mount; live train data and station boards are exempt for an age under 90
  minutes across the 02:00 to 03:00 UTC lull. When the freshness fetch fails
  the panel is one line, "Couldn't load data freshness. Try again."
- **Open option lists, menus and calendars** follow `lib/listTheme.ts`, set once for
  each place, so a field passes no `withinPortal` or `hideDetached`. On a page
  the list stays open and scrolls with its field; in a dialog or drawer it
  hides once its field is out of sight, or it would hang outside; in the
  filters panel it opens inside the panel. The one exception is the stop
  finder, whose list passes `withinPortal={false}` to stay inside its search
  landmark. The first Escape closes only the open list or calendar, never
  the dialog around it.
- **List search and filters** (`components/ListFilterBar.tsx`): one
  row, search on the left and a default-variant "Filters" button on the
  right with a count badge of active filters. Search is never hidden
  behind the button. The filters open in a `Popover` from `sm` up and a
  bottom `Drawer` below it or in a window under 480px tall, both a dialog
  named "Filters" ending in "Clear filters" and "Show *n* lines" (or "Show
  lines" while the count is not known). That last row stays in view while
  the fields scroll. A panel that can outgrow a laptop window passes
  `scrollablePanel`. Option lists and calendars open inside the panel and
  stay open when their field scrolls away. The bar sees to that, so a field
  passes no `withinPortal` or `hideDetached`. Escape closes an open option
  list or calendar first, then the panel, and focus returns to the field, then
  the button. Variants:
  - *Sticky* (the default), for a page's main list: /lines, /incidents,
    /trains (after the first search), /operators, a transit network's A to Z
    of stops (`/transit/[network]/stops`).
    Transparent until it sticks, then the body colour and a bottom rule.
    It bleeds over the page's `lg` side padding, so its container must
    have that padding. A table's headers stick under it (`stickyHeader`,
    offset by `--list-filter-bar-height`), so such a table sits in no
    scroll container and has to fit a phone on its own.
  - *Search only* (no panel): /operators' "Find an operator" and "Find a
    stop", through `SearchableList`, which filters server-rendered items
    in place.
  - *Filters only, not sticky*, inside a section: the line and station
    issue lists, with the All/Active/Upcoming tabs inline as `trailing`.
    No button when there is nothing to narrow.
  - *Another main control*: /trains puts Station (between two stations,
    From and To) in the search slot. It shows the full form until the
    first search, with the operator and times inside "Advanced options" so
    that a phone shows the Search button, then the bar. On a phone the
    page's introduction is hidden once there are results
    (`data-trains-live`). Above it, two segmented controls pick the
    view (Station, Between stations, Headcode or UID; stacked below `xs`
    by `.ds-entry-mode-control`) and, on a station, Departures or
    Arrivals.

  Filter state lives in the URL through `useUrlFilterSync`
  (`history.replaceState`, debounced), never `router.replace`, which
  re-runs the page's server render. A custom line is never written there by
  its ID, which has its name in it, nor named in the tab title: /incidents
  writes `savedLineKey` (`lib/savedLines.ts`), lists such lines in groups of
  their own ("Your custom lines", "Custom lines shared with you") and says
  under the bar which one the results are for. A list of them that fails to
  load isn't an empty one: the page keeps the last, or says it couldn't load
  them. Keys inside a section are prefixed
  (`issueTab`, `tflIssueSeverity`) so they can't clash with the page's
  own. A server-built link or GET form back to the same page carries them
  through `KeepIssueFilters.tsx`, which reads the live URL (the line page's
  train links and station picker). A server-backed list (/incidents, /trains) applies changes live
  through `useLiveSearch`: one request once typing settles, the previous
  one aborted, a spinner in place of the search glyph and the rows dimmed,
  never blanked. The tab title names what is filtered
  (`useFilteredDocumentTitle`: `Lines: Great Western Railway, "west"`). A
  filtered list says how many rows are left with a way back
  (`ListResultSummary`: "3 lines match. Show all lines"), announced from a
  hidden `role="status"`. Not hide-on-scroll.
- **An incident's cause** (`lib/incidentCause.ts`): plain dimmed text beside
  the badges in the archive ("Cause: Signal or communications fault"), a line
  of its own on the incident's page. Software reads it from National Rail's
  messages, and the page and the filter both say so. A label is true of
  everything stored under its cause, so some name two things ("Track fault or
  inspection", "Staff shortage or illness"). An incident where a person was
  hit by a train is "Emergency services incident": the message itself says
  what happened, and a label or a list of such incidents would add only
  distress. The api folds the two together, so neither the page nor the
  filter can name it apart. Where the cause isn't known,
  nothing is shown, never "Unknown". The archive's Cause filter says how many
  incidents it leaves out for having none ("12 others have no known cause.")
  and offers "No known cause" to see them.
- **The Lines list's order** (`AllLinesTable`): "Lines to watch" first,
  worst first by `severityRank`, then "All other lines" A to Z. A line to
  watch is any whose status isn't good, as on the Status page; "No data" is
  not a problem. Each group is a `<tbody>` headed by a
  `<th scope="rowgroup">`, and with only one group there are no headings.
  "Sort A to Z" gives the plain order and keeps it in the URL
  (`?sort=name`). A live refresh changes what the rows say and leaves them
  in place; only a status filter still adds and removes rows as lines start
  or stop matching it. Once the order is out of date, "Some lines have
  changed. Update the order" shows beside "Sort A to Z" (its room is always
  kept; on a phone it is the gap above the table), a hidden
  `role="status"` says so, and the headings read "Lines to watch at the
  last sort", with no counts, so none claims something false. The list is
  put in order again on that button, on a change of order, filter or
  search, and with the first statuses fetched after coming back to a tab
  hidden for at least a minute.
- **Form fields**: Mantine `TextInput`/`Autocomplete`: label 14/500,
  description xs dimmed, error in `--mantine-color-error`.
- **Code lookup fields** (`StationField`, `OperatorField`, both
  `CodeLookupField`): pick or type a station, stop or operator and the
  field reads "London Euston (EUS)" ("Old Street (Tube)" for a stop) while
  the form holds the code. The dropdown rows stay code first ("EUS · London
  Euston"). A clear button names the field ("Clear From"), and a polite
  live region says what was picked.
- **Fields filled in before the page is live** (`KeepEarlyInput`, round every
  page's content): what someone types or ticks on a slow phone is handed to
  React as if just typed, so a form needs nothing of its own for it. Keep
  fields rendered by the server and enabled, and put what they do in
  `onChange` and `onBlur`.
- **Stop finder** (`TransitStopFinder`): a transit network page's "Find a
  stop" is a type-ahead, never the full list of stops (TfL has 356). The
  page renders no stops; the list loads on first focus or keystroke. Up to
  8 rows, each the stop's name with its lines dimmed under it, best match
  first; past that the last row is "See all *n* matches". Arrows move
  through the rows (`aria-activedescendant`), Enter opens the highlighted
  stop, or with none highlighted the only match or an exact name, and
  otherwise submits the field's GET form to the A to Z filtered (which is
  also how it works without JavaScript). A hidden polite status says how
  many match. A line's page lists its stops in order; "All stops, A to Z"
  links the full list.
- **Line status rows** (`LineStatusRow`, `LineStatusRowList`): the compact
  line-status card for a list of lines to scan: a transit network's lines
  (`TransitLineList`, the page's main element) and a station's lines. One
  card per line: the colour swatch (when the line has one), the name (the
  card's link, clamped to two lines) and the status badge on one row, then a
  line or two of dimmed detail (why it isn't running well, the slot the
  per-line disruption summary fills; a station's sample summary). A 1/2/3
  column grid (phone, `sm`, `lg`; `columns={2}` stops at two). A status
  dashboard (/status, the home page's "Your lines", a TfL stop's lines)
  keeps the fuller `LineStatusCard`; a pinned tram line there is a
  `StatusCard` too (`PinnedTramLineCard`), so the grid reads as one.
- **Link sentences** (`LinkSentence`): links that lead off the page's
  subject (the TfL lines run on National Rail, a station's tram stops, a
  stop's National Rail stations, a TfL stop's other lines) are one dimmed
  sentence under the main content, never cards: a lead, the links joined
  with commas and "and", notes in brackets, a full stop ("Change for trams
  at Piccadilly (Manchester Metrolink).").
- **Line route strip** (`TransitLineDiagram`, `lib/transitLineDiagram.ts`):
  a transit line's stops drawn once, never once per direction or branch.
  The busiest branch is the main run, top to bottom, in the line's colour,
  a ring at each stop and a filled dot at each end (end names bold). Every
  other run of stations hangs off the stop where it splits or joins, as an
  indented strip under an italic label: "Branch to Mill Hill East",
  "Branch from Battersea Power Station, joining at Kennington", "Via
  Waterloo, rejoining at Euston". A loop passes a stop twice. Markup is an
  ordered list of stop links, each branch a `group` named by its label
  holding its own list; the strip is CSS decoration. Direction is a choice
  of timetable ("Timetable: towards Upminster"), and each branch's
  timetable sits in a closed "Timetables by branch" panel. Stations too few
  trips call at to be a branch are named in a sentence after the strip.
- **Data credits** (`DataCredits`, `OpenDataAttribution`): each provider
  is credited beside its data, never in the footer. See
  [Data credits](#data-credits).
- **Pride mode** (`PrideMode.tsx`): decorative, off by default. Each
  flag's stripes are one `--ds-pride-<flag>` variable in `globals.css`,
  read by the page bar, nav bar, the line under the site name and the
  picker's swatch. Never paint text with a flag: pale stripes lose letters. The nav
  mounts `PrideModeApplier`, which applies the saved mode with no control,
  and `PrideSparkles`, the flag's three-emoji sparkle scatter around the
  wordmark (`aria-hidden`, floating, static under reduced motion).
  `PrideModeSelect` on `/account/preferences` picks the flag, with a live
  preview beside it: the swatch in a round badge with the flag's spinning
  ring and sparkles, the old nav toggle's look. All of it follows
  `body[data-pride]`, so it shows logged in or out.

## Clickable cards

A box that does one thing when you click it (a journey, train or line
row, a status card or tile, a group, a planner route, an alternative to
take, a departure to pick) is a **`ClickableCard`**
(`components/ClickableCard.tsx`, rules in `globals.css` under
`[data-clickable-card]`). One pattern, so every clickable box looks and
behaves the same and none is a `div` with an `onClick`.

- **A real target.** The card holds exactly one primary target: a
  `CardTitleLink` (Next `Link`, an `<a>`) to go somewhere, or a
  `CardTitleButton` (`<button type="button">`) to act in place. It wraps
  the card's **title**, so the target is named by the title alone ("Woking
  to York, 17 Sep 2026"), not every word in the box. `ariaLabel` only
  where the title doesn't say where it goes (a /status tile, "3 lines with
  minor delays, view in Lines"). A visible button that acts for the whole
  card takes `CARD_PRIMARY` (the alternatives sheet's "Take this one",
  named with the option's summary); a selectable card's `Radio` takes
  `selectableCardRadioProps` and the card `selected`.
- **Stretched, not nested.** The target's `::after` covers the card, so a
  click anywhere on it follows the target. Every other control inside
  (Follow, the row menu, Remove, a regular journey's "Skip next" and
  "Pause", a text link, a badge that explains itself) is lifted above that
  area by the stylesheet, so it works on its own, never triggers the card
  and never sits inside the link. A tooltip on something that isn't focusable takes
  `data-card-raise` to stay hoverable. Nothing between the card and its
  target may be positioned (the card is the containing block).
- **Looks clickable at rest**: `tokens.card.link` (border plus the `sm`
  shadow) and `cursor: pointer` on the whole box. Mantine draws no shadow
  in dark, so there the border is one shade lighter than a static card's
  (dark 3 rather than dark 4: 2.5:1 on the card against 1.4:1), and a
  clickable card still differs from a flat one at rest in both themes.
- **Hover**: the link-colour border, `--ds-card-hover-bg` (gray 0; in
  dark, halfway between dark 6 and dark 5) and, in light, the `md`
  shadow; a link card's title is underlined. The background is as far as
  link-colour text inside the card stays AA (4.60:1 light, 4.68:1 dark).
- **Pressed** (the target, not an inner control): the border doubled in
  the link colour and the shadow gone, plus a 1px press.
- **Focus**: Tab lands on the target; `:focus-visible` draws the focus
  ring (2px link colour, 2px offset) round the whole card, not the title.
  Enter follows a link; Enter or Space presses a button.
- **Motion** only under `prefers-reduced-motion: no-preference` (the
  120ms transitions and the press).
- A card of the same list that can't be clicked (a shared train with no
  train ID, a cancelled departure, a route that can't be saved, an option while
  another is being taken) is a `StaticCard`: the same box, flat.
- Not clickable cards: a card whose controls do separate things with no
  one destination (a regular journey and its return, an operator card,
  an earlier plan) stays flat, and so do section cards. Rows in a bordered
  list (`ServiceRowList`: service rows, nearby stations) are whole-row
  links with their own hover and inset focus ring, not cards.

Do: `<ClickableCard><Text fw={500}><CardTitleLink href=…>{name}</CardTitleLink></Text>…</ClickableCard>`.
Don't: a `<Link>` around a whole `Card` (one long link name, and any
control inside is nested in it), `onClick` or `role="button"` on a `Card`,
`Box` or `Group`, or a heading link alone in an otherwise dead card.

## Planner results

**A route from the planner is always drawn with `DepartureOption`**, with its legs
in `RouteLegs`: with "Fastest", "Compare options" and stops to call at, and for a
regular journey's usual train. What differs is a prop, never a second card, and
`plannerRouteCards.test.tsx` fails when a view shows less than the others. The one
exception, until the api sends it the planner's own legs, is the "Other ways" sheet
after a missed or cancelled train (`AlternativesSheet`).

`/plan` with "Fastest", from one place to another, lists the next three
departures (`lib/planSearch.ts` asks for them) in departure order, a slower
direct train among them even when a faster one overtakes it. It asks for the
api's `results=departures`, and for the older three-departure search instead
when that is busy, switched off or refused, and always with a cap on changes or
"Prefer these" operators: a route over the cap is shown and says so, where the
departures search would leave it out. The person isn't told: both say
where the next page starts and mean the same by it, so one list can hold pages
of both (`lib/tripPlanPaging.ts`). The card is a selectable `ClickableCard`:

- **Closed, it compares.** "09:17 to 10:59" (600), "1 h 42 min", then badges:
  "Direct" (green) or "1 change" (gray), the worst thing live data says
  ("Cancelled", "May no longer work", "Delayed", "12 min late", "On time";
  nothing when nothing is known), and a tram or Tube line's `StatusBadge`.
  A bus, ferry, tram or Tube ride has its `ServiceModeBadge` here too, so a
  rail replacement bus never passes for a train.
  Under them, dimmed, in the order they happen: "Change at Crewe, 8 min ·
  Avanti West Coast". Every walk, Tube ride or other transfer between two places is named
  there, by its mode and place: "Walk to London Kings Cross · Board at 08:14"
  at the start (the time on the card is then when to set off), "Change at London
  Euston (Tube to London Kings Cross), 43 min" between trains, "Tube from London
  Marylebone" at the end. Between a station and a tram stop of the same name it
  is "(walk)" alone. The line and minutes are in the legs. The badge
  counts every change from one vehicle to another, a Tube or DLR ride's
  included, but no walk (`changesBadge`). It is
  green only for a trip on one vehicle, says "Direct" when that is the only
  leg, and its tooltip lists the vehicles when they
  aren't all trains ("1 train, 1 Tube train"). Regular journeys, the other ways
  after a missed train and shared journey previews count the same way
  (`lib/changeCount.ts`). The cap in Advanced options leaves out Tube and DLR
  links, so it and its messages say "train changes". The times are
  the timetable's and the badge says the delay, as on a leg. From `sm` up
  the times, durations and badges are columns, so they line up down the list.
- **Warnings are on the closed card**: "More train changes than usually
  recommended", and why a route can't be chosen. So is where it stopped for a
  group to call at, "Stops at London Kings Cross (one of the London Terminals)",
  as that can decide between two routes.
- **One train from end to end has no "Details"**: its card says it all. Its
  platform (`LegPlatform`, a `PlatformBadge`) follows its operator, and under
  that, dimmed, are "Expected departure 07:31, 2 min late" and "Expected arrival
  08:38, 9 min late", the reason and any "Pass through" station. The badge has
  only the worst delay, so when the train leaves is always said beside it, on time
  too. Above them, in red, is "Live data says this route may no longer work" when
  it says so, which other routes have at the top of their "Details". Those describe the radio (`aria-describedby`) and
  stay out of its name. A lone Tube, tram or walk keeps its "Details".
- **"Details" opens the legs** (`RouteLegs`, an ordered list). Each ride has its two ends with their platforms, and
  between them its length and operator ("42 min, Northern"), or a tram's line
  and where it goes. Between rides is how long there is to change. A time after
  midnight has the board's "+1". A card starts open when it is the only one, and
  opens when chosen. Nothing closes by itself. The button's hidden words name
  the card ("of the 09:17 to 10:59, Change at Crewe, 8 min, Avanti West Coast"),
  as two can share their times.
- **The time to change** is on the closed card too: "Change at Crewe, 8 min,
  then Stafford, 12 min". It never promises more than live data allows
  (`changeTime`, `lib/departureSummary.ts`). A late arrival takes its minutes
  off, "7 min to change (was 13 min)"; an early arrival or a late next train adds
  none, since either can go away. A change that works only because the next train
  is late is "4 min to change if the next train stays late". Where the api says
  it no longer works, a train is cancelled or a delay has no length ("Delayed",
  whatever was last reported), the closed card gives no time and the open one says
  why. Changes after a broken one or a cancelled train have no time either. The
  api judges no change onto a train it has no live data for, or a tram, so any
  change found broken gives the card its "May no longer work" (`mayNotWork`). When
  the api says only that the route is off, a change that a late train cut is taken as
  the reason, unless a cancelled train or another change explains it or more time is
  left than any station asks for. A walk or Tube ride within it is
  named: "43 min to change, Tube about 17 min".
- **A cancelled train has no platform**, booked or live. The api says "cancelled"
  of a train that still calls here but not at the traveller's stop too, so its
  platform can't be struck through as one that nothing calls at.
- **Station names come with the plan** (`stationNames`; `lib/planStationNames.ts`),
  so no code shows first. Only an answer without them is followed by a search
  for each code. A station with no name says so and keeps its code: "Change at
  an unnamed station (SPL)" in a sentence, "SPL · Unnamed station" in a leg or
  heading. With no code either it is "Unnamed station", and a bus stop is
  "Unnamed stop", without its code. The other end keeps its name. Only the
  api's answer can say a station has no name: a code the search didn't find
  stays a code.
- **Two codes can be one station**: St Pancras is STP, its Thameslink platforms
  SPL. It is one place to change at, "Change at London St Pancras International,
  31 min", and the walk is "Change platforms at London St Pancras International"
  (`isPlatformChange`), never from a name to itself. Before the first train it
  is "Walk to the platforms at" the station, and after the last "Walk from".
  A walk the website saves has a code after each name, which is how the
  journey page knows to say the same (`platformChangeStation`).
- **A page can have fewer than three**, as it covers four hours. The line above
  the button then says how far it got, "Showing trains that leave up to 13:00."
  or, arriving by, "Showing trains that arrive from 14:12.", with the day when
  it isn't the one searched. Say so only where it holds for every train: not
  before noon arriving by, as the day before's sleepers are still coming in, and
  not once a page in that direction listed a single best route. There, and for a
  search that stopped early, it is "There may be more trains."; never say it ran
  out of time. A full page says nothing, nor does a page from the older search.
- **Nothing else is listed.** Other ways to go are Compare options' job, so
  the search always sends `alternatives=false`.
- The end is "No later journeys in the timetable for 24 Oct 2026.": the
  timetable, since the next day's first trains can leave the same night. A list
  that can have missed one, with a page from the older search or going back from
  a time to leave at, says "Found no later journeys." instead.
- "Earlier routes" and "Later routes" each add up to three more, above and
  below; earlier ones bring the slower direct trains among them too. A click
  that finds none says how far it looked ("Looked on to 14:35 and found no
  later routes. Try again to keep looking."), so the next is seen to go on
  from there. They are `GatedButton`s, so they keep focus while the page loads,
  and the line that says there are no more takes it from them.

A route can be chosen when it has a train, Tube, DLR or tram ride
(`saveRefusal`, `lib/tripPlanSave.ts`, the api's own rule). Any other is a
`StaticCard` that says why: "This route has no train, Tube, DLR or tram, so
it can't be saved from a plan. Add it under "Tube, bus or walk" instead." With
stops to call at, the parts are judged together, as they are saved. With a train chosen the button is "Track this journey" and
the notice after it "Journey tracked"; without one nothing is followed live, so
they are "Save this journey" and "Journey saved", and "Make this a regular
journey", which needs a train, isn't offered. A ride saved without its
timetable is named in the notice by its line and where it starts, since the
journey page folds walks away and leaves them out of its leg numbers: "We
couldn't find your Victoria line ride from King's Cross St. Pancras in the
timetable, so we can only show the times you planned for it."

A save that fails after another route is chosen, or another search run, says
which route it was: "Couldn't track the route you chose before, the 10:15 from
London Euston, arriving 12:05", by its first ride with a time. If it may have
been saved (a lost answer, a 408, a 409 or a 5xx) it points to the person's
journeys first, in a new tab, so that the results stay.
It is an alert above the button and takes no focus. It goes with a new search
or the next save; with that route chosen again it is the ordinary error. A
route keeps its `Idempotency-Key` until its save succeeds or is refused, so a
retry doesn't make a second journey while the planner stays open, for the 24
hours the api remembers the key (`lib/saveAttempt.ts`). The options for how to
start a journey are disabled during a save, as switching would lose it, and say
so to screen readers.

Every form that saves a journey, a leg or a regular journey, moves a journey or
takes another train sends a key too (`postSave`), as do "Undo" on that change and
"Go back to this plan". The same press again after a
lost answer or a 503 keeps it, so nothing is saved twice; once there is an
answer, or anything in the form or the journey it saves is changed, the next
save has a new one.

With no time there is one route, as there is before 03:00 from the older search.
A trip with stops to call at lists the cards of each part under its own heading.
Choosing one part chooses its whole trip, but opens only the card pressed.

**Compare options** lists up to five (`count=5`). The ways that differ come
first, in the api's order, each with what it is as a badge above its times
(`optionLabelText`):
what it is best at is `action` ("Fastest", "Fewest train changes"), how it
differs is `neutral` ("Via Crewe", "With London Northwestern Railway", "More
time to change"). A train company is named, never its code, and is "Another
train company" when its name isn't known.

An option can have several badges, the fastest needn't be first, and there can be
fewer than five.

Departures that only leave later fill the list. They are no other way to go, so
they go last, under a "Later departures" heading (`h3` under the route's `h2`; an
`h2` with stops to call at, as each part has its own), each with a "Later
departure" badge: a departure, as it can be a tram. For a time to arrive by they
are "Earlier departures", with "Earlier routes" under them, and "Later routes" is
above the heading. In the first answer the heading and the badges come from the
api's labels: never work them out from the times.

"Later routes" adds to the "Later departures" and keeps all of them in order, the
nearest first. Each has the "Later departure" badge, beside how it differs ("Via
Crewe"). A walk or Tube ride that can start at any time isn't one: it goes with
the routes above. What a route is best at ("Fastest", "Leaves latest", "Fewest
train changes") is only of its own page, so nothing added by "Earlier routes" or
"Later routes" has it. The badges describe the radio button (`aria-describedby`),
and stay out of its name.

An api that
refuses `count`, or is too busy for it, is asked again without it and has one
list, as before.

An answer to Compare options has a `count` and no `resumeFrom`, but is no list of
departures that has ended: read `departuresAsked` (`lib/tripPlanPaging.ts`),
not `count`.

## Regular journeys

Journey templates are **regular journeys**, at `/journeys/regular`
(`/journeys/templates` and `/journeys/templates/[id]` redirect there
permanently). The api and some component names still say "template"
(`/JourneyTemplates`, `SaveAsTemplateButton`); the copy never does: "Make
this a regular journey", "New regular journey", "Save regular journey",
"Delete regular journey". The list is one `ClickableCard` per regular
journey, and a journey with its return is one flat `StaticCard` with a
linked row each (two targets, not one). Its empty state is "No regular
journeys yet. Make one here, or plan a route and choose "Make this a
regular journey"."

- **Usual train picker** (`RegularJourneyForm`, `lib/regularJourneys.ts`).
  "Find trains" (filled; "Find other trains", default, once one is
  picked; "Finding trains" while it searches) asks `/Trips/plan` for
  `TRAIN_CHOICES_COUNT` (5) trains with `direct=all`, so a stopping train
  that a faster one overtakes is offered too. The trains are
  `DepartureOption`s, as on Plan a journey, in departure order under
  "Trains on 21 Dec 2026. Pick the one you usually take." An xs default
  "Earlier trains" button sits above them and "Later trains" below: they
  search again arriving a minute before the first train shown, or leaving
  a minute after the last, and say "No earlier trains that day." when
  there are none. The usual train is matched by its trains and times
  (`isUsualOption`), so it stays selected after paging. The outbound and
  the return each have a picker. A route with stops to call at can't be
  searched this way and says so ("Pick its usual train from Plan a journey
  instead."). "Each day" is a radio group: "Remind me to pick my train"
  (the default) or "Pick my usual train for me", described "We'll pick
  the train closest to your usual one each day."
- **Next dates** (`UpcomingDatesStrip`, `lib/upcomingDates.ts`): on the
  list card and the regular journey's page, the next dates the api sends
  (8 today) as xs Mantine `Chip`s in a group labelled "Next dates". A chip
  is on when a journey is made for that date ("Mon 21 Dec"). Turning one
  off skips it, the return too on a pair; turning a skipped one back on
  undoes the skip. A date skipped for any other reason shows it in xs
  dimmed text beside the chip and can't be switched there: "Bank
  holiday", "Away", "Paused", or plain "Skipped" for a reason the page
  doesn't know. Every chip is one width (`min-width: 7.25rem` in
  `UpcomingDatesStrip.module.css`), wider than "Wed 30 Sep" with its
  check, so the strip wraps the same whatever dates it shows. A 401 shows
  "Log in to change these dates". Beside it, "Skip next" opens a dialog
  ("Skip 10 Nov 2026?", or a choice of how many of the next dates, "Skip 3
  dates?"), then says "Skipped 10 Nov 2026." with "Undo". The new regular
  journey form previews the next 4 dates in one sentence.
- **Leave-by countdown** (`LeaveByCountdown`, `lib/leaveBy.ts`): a client
  island on the home page's current journey and upcoming rows and on the
  journey page. "Leave by 08:20" (sm, 600) then "in 12 min" (dimmed; "in 1
  h 5 min" from an hour away), then "Leave now" (700), and nothing once
  the train has left. It ticks every 30s and is not a live region: only
  the change to "Leave now" is announced, once, and not when the page
  opens already due. A late first train adds its lateness to the line
  ("Leave by 08:20 · train expected 6 min late"; the leave-by time stays
  put), and a suggestion names its train ("Leave by 08:35 for the 08:57").
  On the journey page the owner, on the day, gets "Change"
  (`JourneyLeaveBy`), which edits the minutes to get to the station for
  that journey only.
- **Suggestion card** (`RegularPlanCard`, `lib/regularPlan.ts`): on the
  journey page of a regular journey in "Remind me" mode, the train picked
  for the day, as a flat section card whose `SectionTitle` reads "Your
  usual train: 08:12 Woking to London Waterloo", with one filled "Track
  this train". When the usual train doesn't run, the heading starts
  "Closest train:" and the card says "Your usual train doesn't run today.
  This is the closest." ("tomorrow", or "on 9 Nov 2026"). The other trains
  follow under an h3 "Other trains" (`<Title order={3} size="sm">`), each a
  `PlanOptionRow` with its own "Track this train".
- **Track again and Move this journey** (`RepeatJourneyDialog`): each way
  there is a `PlanOptionRow`. One that leaves on another day than the one
  planned says which: "Leaves Thu 31 Dec, arrives 06:25", and its button's
  name ends "on Thu 31 Dec". One with no train says "It has no train, so we
  can't track it live." and its button is "Save this journey", or "Move to
  this route"; the h3 is then "Routes", not "Trains". When nothing leaves
  soon enough, the later ways are offered under "Leaving later" ("Nothing
  suitable leaves soon enough after 23:30. These leave later."). "There's no
  way to make this journey that day" is only for an empty list. A move replaces
  every leg, so when the journey is changed elsewhere with the dialog open, a
  yellow alert takes the trains' place: "This journey has changed since we
  found these trains. Find trains again before you move it."
  A journey of only Tube, DLR or tram rides has both too, and is said to have
  routes, not trains ("Find routes", "since we found these routes"), and to be
  saved: "Save this journey again", not "Track". None of its
  ways says that it has no train, unless one beside it does have one.
  A day with no timetable says which is missing and whether another date may do
  (`pendingText`). It says what we have, not what is published: "We don't have
  the Metrolink timetable for that day yet. Try an earlier date.", "Our TfL
  timetable has ended, and we don't have the next one yet. Another date won't
  help.", or "We don't have all of that day's timetable. Try
  another date." when the api can't tell.
  A polite status line says each answer once: that text, or "3 trains found."
  A journey's Tube, DLR and tram rides are planned with its trains. When one is
  saved without its timetable, a green notice in the dialog, "Journey tracked",
  "Journey saved" or "Journey moved", names the ride as the plan page does,
  over "View journey" or "Done". It takes focus, so it isn't an alert, and it
  opens again if the dialog was closed during the save. So does the dialog
  itself, with focus on the failure, when that save fails.
- **Earlier plans** (`EarlierPlans`): "Go back to this plan" is on each plan
  that still works, but not on one the journey has now. Once it's done, a green
  "Your earlier plan is back." is first in the list, and takes focus.
- **Ticket details on a leg** (`LegTicketDetails`, `lib/legTicket.ts`): a
  ticket is no longer a thing of its own but a few optional details on
  each of the owner's train legs, beside its Delay Repay estimate
  (`LegDelayRepay`, which needs no ticket; an Irish train has neither).
  "Add ticket details" or "Edit ticket details" opens a section named
  "Ticket details": "Ticket type" (Single, Return, Advance, Off-Peak,
  Season, Not sure), "Only valid on LNER trains" (or "on this train
  company") and an optional "Name", then "Save", "Cancel" and "Remove
  ticket details". Saved, it reads as one line: "Ticket: Advance, LNER
  trains only (Work)", ending ", from your Wallet pass" when it came from
  one. "Fill in from an Apple Wallet pass" only fills in the fields (the
  pass isn't kept, and the owner still saves): "Filled in from your pass.
  Check the details, then save." A failed read says what to do instead
  ("That isn't an Apple Wallet pass. Fill in the details yourself."). The
  standalone ticket flow is gone: `/track/mine/add-ticket` redirects to
  `/journeys`.
- **Time away** (`TimeAwaySection` on `/account/preferences`, logged in):
  dates none of the traveller's regular journeys runs on. Each period is
  a row, "Holiday: 10 Nov 2026 to 14 Nov 2026" (`timeAwayLabel`), with a
  subtle "Delete" named "Delete time away, ..." for that row. Below,
  "First day away" and "Last day away" (`DateInput`s with
  `PICKER_DATE_FORMAT`), "Name (optional)", and "Add time away". Empty, it
  says "No time away." Adding one says "Added." and how many journeys
  already added for those dates went ("Removed 2 journeys already added
  for those dates."); deleting one says "Deleted. Journeys for those dates
  are added again as usual." Those dates show "Away" on the chips.
- **Pause until** (`PauseUntilButton`): beside "Skip next", an xs default
  "Pause until" opens "Pause until a date?" with a "Starts again on" date
  field, the consequence in one line ("No journeys are added before then.
  Journeys already added that you haven't changed are removed.", plus
  "Pauses the return journey too." on a pair), and "Cancel" and "Pause".
  While paused it reads "Paused until 20 Nov 2026." (`role="status"`)
  with a subtle "Start again now", and the paused dates show "Paused".
  "Pause" and "Resume" (`PauseRegularJourneyButton`) stop and restart it
  with no end date; pausing asks first, through `ConfirmActionButton`.

## Data credits

Credit wording is licence text: copy it exactly, including "NationalRail"
as one word, and never paraphrase a statement. No data provider's logo
anywhere; the site calls itself "an independent, unofficial service".

- **Beside the data, not in the footer.** A page that shows a provider's
  data renders `<DataCredits credits={[...]} />`
  (`components/DataCredits.tsx`) directly under that data. `lineCredits`,
  `journeyCredits` and `TRAIN_CREDITS` pick the ids; the Irish and tram
  pages' notes (`IrelandAttributionNote`, `TransitAttributionNote`) are
  built on it.
- **Its look.** Each credit is its own xs dimmed line, then a "Data
  credits" link to `/attribution`. Links inside use `TextLink
  tone="inherit"` (the `ExternalLink` helper for an outside source), so
  they keep the statement's colour and are marked by their underline.
- **One source of wording.** The statements are the same entries
  `/attribution` renders (`DATA_SOURCES` in `OpenDataAttribution.tsx`, the
  strings in `lib/creditText.ts`), so the two can't drift.
- **Checked.** `app/dataCredits.test.ts` fails for a page that renders no
  credit note and isn't listed, with a reason, as showing no third-party
  data.
- **The footer** (`OpenDataAttribution`) keeps only "Independent and
  unofficial." and its `nav aria-label="Site information"`: "Data sources
  and licences", "Source code", "Developers" and "Preferences", plus "Send feedback"
  and the legal pages' links once those are switched on. "Send feedback"
  opens the Contact page, whose first section gives the address; the phone
  menu and the account menu end with it too (`FEEDBACK_DESTINATION`).
- A live link preview draws its credit as plain text (`lib/creditText.ts`).

## Island of Ireland pages

`/island-of-ireland` covers Iarnród Éireann and NI Railways
(`lib/ireland.ts`; design in
`docs/superpowers/specs/2026-11-04-island-of-ireland-pages-design.md`).

- **Pages.** The overview, h1 "Ireland and Northern Ireland"
  (`IRELAND_LABEL`; "Ireland" alone would read as the Republic only), is
  one `ClickableCard` per network with its counts in a dimmed line. Then a
  page per network, line and station, and an Iarnród Éireann train page
  opened from its live boards.
- **Names.** A network is named by its operator, "Iarnród Éireann" or "NI
  Railways", and its URL slug follows (`iarnrod-eireann`, `ni-railways`).
  "Irish Rail" appears only in source names: the credits and the nav
  freshness panel's rows.
- **No line status, said once and plainly.** No status badge, no "Good
  service", no status colour anywhere in the section. The overview says
  "We don't show line status for Irish trains."; a network page's notice
  says what we have ("Lines and stations. We don't have live NI Railways
  times or line status."); a line page says "We don't have line status
  for this line." where the badge would be.
- **The transit pages' parts.** Lines are `LineStatusRow`s without a badge,
  a line's stops are a `TransitLineDiagram`, a station's lines are a
  `LinkSentence`, and the live board (`IrelandDepartureBoard`) is a
  `ServiceRowList` with "Updated 4 min ago" (`LastUpdated`) above it. A
  board row's delay is the delay badge's words and tone ("5 min late"),
  only when the feed vouches for it, else "No report yet"; its details line
  is "Timetabled 22:39 · From Athlone · Train code A810". The feed's own
  status words ("En Route", "No Information") are never shown. The train
  page uses `DelayBadge`.
- **Reached from** an "Ireland and Northern Ireland" link on `/lines` and
  from `/stations` search; it is not a primary nav entry. While neither
  network has any stations the section is not found and the link is left
  out. The nav's data freshness panel has an "Ireland" group.
- **Credits:** every page ends with `IrelandAttributionNote`, the
  `/attribution` wording for its data.

## States

| State | Pattern | Example copy |
| --- | --- | --- |
| Loading | A page whose fetch holds up the first paint: a `loading.tsx` skeleton of its real layout (`PageSkeleton`). Inside a page: `Skeleton` inside Suspense (`LoadingPlaceholder`); inline, `LoadingText` (a plain word beside an `aria-hidden` `Loader`) in `role="status" aria-busy` where it is the region's content. A busy button keeps a word label ("Saving") with `leftSection={<ButtonSpinner />}`. No "…". The nav's fallback is the full logged-out bar. | "Loading trends", "Searching" |
| Empty | Dimmed text saying what would appear, with a route out. No illustrations. | "Nothing is affecting this line right now." |
| Error (page) | `app/error.tsx`: h1 at h2 size, dimmed cause, "Try again", home link, xs "Reference:" digest | "Couldn't load this page" |
| Error (inline) | Red Alert, title names the failed action | "Couldn't save your ticket details" |
| Error (field) | The field's own `error`, in words that say what to do. A refused submit shows every one at once and moves focus to the first (`useFocusFirstInvalid`); none is repeated at the foot of the form. Under the input, or above it (`inputWrapperOrder`) where a button shares the row, so the two stay level. | "Enter a name." |
| Not found | `NotFoundPage`, dead share and invite links included: h1 at h2 size, cause, three always-underlined way-out links, the closest to what was asked for first | "There's no page at this address." |
| Stale / offline | Bottom-centre `Notification loading`, `role="status" aria-live="polite"`. The offline page (`public/offline.html`) shows the last successful load as "Last connected 4 min ago." | "Reconnecting" |
| Cancelled | Red badge "Cancelled", red Alert on the train page, struck-through platform | "Cancelled: the train no longer calls at this platform" |
| Unknown | Omit the element or say so plainly; never fabricate | "No status yet" · "(no arrival report received)" |

### Standalone pages

`public/offline.html` has no React runtime and no network, so it inlines
Mantine `DEFAULT_THEME` values plus the `globals.css` overrides as `--ds-*`
tokens, with a comment naming each source. `public/offline.test.ts` checks
every token against `DEFAULT_THEME`, forbids other colour literals and
network resources, and checks the relative-time wording. It has the brand
bar (a `header`, not a `nav`), the 8px Button-sm metrics and the grape wash.

## Data display

- Railway times render in Europe/London via `lib/dateFormat.ts`: `08:42`,
  `29 Sep 2026`, `29 Sep 2026, 08:42`, short date `29 Sep`. 24-hour clock.
  Say "Times in UK local time" where it matters.
- Only instants personal to the viewer (`LocalDateTime`) use the browser
  zone, after mount.
- Relative time: "just now", "4 min ago", "3 hr ago", "2 days ago"
  (`lib/relativeTime.ts`), with the exact time in a tooltip. A page with
  many cards states "Updated" once, not per card.
- Delays: light badges, sentence case, "*n* min late" / "*n* min early" /
  "On time". A line that runs no trains says "No trains running", not
  zero figures. A line with none in today's published timetable (the api's
  `noTrains`; `lib/noTrains.ts`, `LineBadge`) says "No trains today" on a
  gray badge in place of "Good service", with the next day that has some
  beside it ("The next trains are on Sat 9 Jan."), not the badge's words
  again. It counts as informational, not as good. A disruption keeps its own
  badge, reason and place in every list, with the whole sentence beside it:
  "No trains today. The next trains are on Sat 9 Jan." Several lines (a
  mode's) get the gray badge only when none of them has trains and nothing is
  reported on them. A station or an operator never gets it, as there may be
  trains on lines we don't list: its card says "No issues reported", and "The
  lines we track here have no trains today. Other trains may still call." or
  "The lines we track for this operator have no trains today. Its other
  trains may still run." Without `noTrains` never say that there are no
  trains: we may just not have the timetable. Journey rollups rank untracked
  legs (done, planned, in progress) < good < planned < awaiting < delayed <
  not in the timetable < unmatched < skipped < cancelled.
- A tracked train is "Planned" (gray) until Network Rail's first report is
  due, and "Not in the timetable" (grape: check the UID or date) when it has
  no timetable and no report. An untracked leg (Tube, bus, walk) says
  "Planned", "In progress (not live tracked)" or "Done", and that we have
  no live data for it.
- A journey's status is the whole journey's (`summariseJourney` in
  `lib/journeyStatus.ts`), on the Journeys list, the journey page header and
  the home page alike. On time or late is the final arrival: the last
  train leg's delay at its destination. An earlier leg's delay shows only
  on that leg (and in the per-leg line), or as "Tight connection" (yellow, thin
  margin), "Short change time" (yellow, under the usual change time but
  the next train hasn't left, so never worded as missed) or "Connection
  missed" (orange, the next train has gone) when it threatens the change.
  A state the app doesn't know reads as "Tight connection". Any
  cancelled train leg flags the journey: "Cancelled" when all are, "Part
  cancelled" (red) otherwise, beside the final delay badge, so a journey
  that lost a train but arrived on time reads "Part cancelled" "On time".
- `TrackedRowStatusBadge` (`lib/trackedRowStatus.ts`) is that status as a
  badge, for a journey and a lone tracked train (read as a one-leg
  journey) alike: the rollup's words and colours, with the delay badge
  ("12 min late") in place of "On time"/"Delayed" once the delay is known.
  The Journeys page lists rows in two sections, "Upcoming" (still to
  come or under way) then "Past" (travelled), with "Your reliability"
  between them. The cut-off is the api's travel order read by
  `lib/upcomingPast.ts`, the same "is it over" rule as the home page;
  lone and shared trains go in the same two lists. Past rows say
  "Completed" (gray, with its final delay), "No report received", "No
  train picked". Cancelled and part cancelled stay red there.
- "Needs a train picked" (grape) asks only someone who can pick one: the
  owner or a follower. On a journey shared with the viewer that they don't
  follow, the same state is "No train picked yet" (gray). A shared row
  always shows the owner's train when one is picked.
- Severity labels are TfL's own Title Case names; unknown codes read
  "Unknown" in gray (`lib/severity.ts`).

## Accessibility

- 4.5:1 for all text, including badge labels and placeholders. Filled
  surfaces pick text via `autoContrast` at `luminanceThreshold: 0.179`,
  except the severity pill, whose pairs also clear APCA Lc 75
  (`app/globals.test.ts`, "status pill contrast", checks every pill in both
  schemes).
- Focus: Mantine's 2px outline in filled primary, 2px offset.
- Not colour alone: every status badge has a text label; cancelled
  platforms are struck through and say "(cancelled)"; changed platforms
  name the old number after the new one ("was ~~6~~") and say "changed
  from" it; booked ones say "(booked)"; the open-leg card has a border, tint, bold
  title and glyph.
- Landmarks: `main`, `nav aria-label="Main"`, footer
  `nav aria-label="Site information"`; sections use `aria-labelledby`.
  Every landmark's name is unique on its page (axe's `landmark-unique`).
  Preferences has one "Connected apps" region, its card, so the
  `ConnectedApps` inside it takes `landmark={false}`; `/account/connected-apps`
  keeps the component's own region.
- New-tab links (`TextLink external`, and every link in sanitized feed
  HTML) say "(opens in a new tab)" in their accessible name.
- `VisuallyHidden` repeats tooltip-only information. Icon buttons always
  have `aria-label`; decorative SVGs are `aria-hidden`.
- Modals and drawers get `aria-label="Close"` from the theme; passing
  `closeButtonProps` replaces it, so repeat the label.
- Motion only under `prefers-reduced-motion: no-preference`.
- Small icons get a 24px hit area (`.iconHitArea24`). A field's clear
  button is 24px: the theme sizes `clearable` fields', and a hand-placed
  `CloseButton` in a field takes `tokens.iconButton.clear`. Tooltips open on
  hover and keyboard focus (the theme's `Tooltip` default), and the open
  tooltip is the trigger's `aria-describedby`. One whose text is the only
  place a fact lives also turns on touch. A tooltip only reaches keyboard
  and screen-reader users if its trigger is focusable. One repeated down a
  long list is a `LazyTooltip` (see [Components](#components)), which
  behaves the same once first hovered or focused.
- A toggle has a fixed accessible name and states its value separately.
  A choice of several is a labelled radio group (the colour theme: a
  `SegmentedControl` named "Colour theme").
- Sort indicators are SVG chevrons, `aria-hidden`, with `aria-sort` on
  the header; no ▲▼↕ glyphs.
- Email addresses render through `EmailLink`, which server-renders no
  address so Cloudflare's Email Obfuscation leaves it alone.
- A control repeated down a list names what it acts on ("Pin Victoria
  line, currently not pinned", not "Pin"): a screen reader's list of
  buttons is otherwise identical entries. Tables and radio groups have an
  accessible name (`aria-label`), and hand-built `th` cells say
  `scope="col"` or `scope="row"`.
- Abbreviations a screen reader would spell or mangle ("est.", "h",
  "min") keep the short form for the eye (`aria-hidden`) and add the full
  words in `VisuallyHidden`.
- A page's `<title>` names what its h1 does; where the h1 is the viewer's
  own data (a journey, a group) the title comes from `generateMetadata`
  with the viewer's session, and anything the viewer may not see keeps the
  generic title.
- A control repeated down a page (a leg's "Remove leg", "Edit search" and
  "Change train", a journey row's "Follow this journey") carries its leg or
  journey in its accessible name: `aria-label` "Remove leg 2: London Kings
  Cross to Edinburgh", starting with the visible words (WCAG 2.5.3). The leg
  number is the one "Leg N of M" shows (`lib/legActionLabel.ts`, from
  `shownLegs`, so folded walks are not counted). A list of rows is a real
  `ul` with `className="ds-plain-list"` and an `aria-label`, one `li` per row.
- A primary action that waits for input is a `GatedButton`
  (`components/GatedButton.tsx`), not a bare `disabled` button: it keeps its
  place in the Tab order with `aria-disabled`, looks disabled, ignores the
  press, and its `aria-describedby` sentence says what is missing ("Fill in
  From and To.", `lib/missingFields.ts`). Its `busy` prop does the same
  while its own request runs, so focus is not dropped to the page. When a
  search or save finishes and the button is gone or the results replace the
  form, focus moves to the result (the plan's summary line or failure
  notice, the "Journey tracked" notice) unless the person has already
  moved on, and a polite live region says what happened.
- The 30-second auto-refresh is silent by design: it updates text in place,
  keeps focus and scroll, and mutates no live region. Announce a change only
  from a deliberate live region, not from the refresh.
- Checked by `e2e/accessibility.spec.ts` (axe), `e2e/screen-reader-tree.spec.ts`
  (accessibility-tree snapshots: names, roles and lists of the train timeline,
  journey legs, the Journeys list, "Change train" and the plan form),
  `e2e/unique-names.spec.ts` (no two controls in `main` share a name; add a
  page to its `SURFACES`), `e2e/screen-reader-dynamic.spec.ts` (the
  silent refresh) and `e2e/keyboard-journey.spec.ts` (focus at each step of a
  keyboard-only journey). None of these is a screen reader:
  `manual-test-script.md` in `docs/` is the script for a person with
  NVDA, VoiceOver or TalkBack, to run for a UI change when practical.

## Writing

Two checks run in CI: ESLint's `no-restricted-syntax` copy rules
(`COPY_RULES` in `frontend/eslint.config.mjs`) and `scripts/check-copy.py`
(banned characters and phrases, Title Case h1s and h2s, meta descriptions
over 160 characters, pages without metadata). [Banned
phrases](#banned-phrases) lists exactly what they reject. The rest of this
section is guidance: hold copy to it in review, but nothing fails a build
over it.

### Who we write for

Commuters first, with the detail on hand. Plain language everywhere.
Enthusiast detail (headcode, UID, sample counts, data sources) stays
available but labelled and secondary: small dimmed text, a tooltip or a
"How this is calculated" disclosure, never the headline.

- A train is named by its departure time from its origin and its route:
  "08:42 Woking to London Waterloo" (`lib/trainName.ts`). The headcode and
  UID go underneath in small text, labelled: "Headcode 1S00 · UID W12345".
  A train search row shows the headcode the same way on its details line
  ("From Reading · Headcode 1S00").
- Never lead with an internal identifier ("Train W12345", "Tracking Train
  42").

### Tone

Terse and factual, like a departure board. Say what is true and what to
do next. No chatter, no apologies, no exclamation marks, no marketing
words, no em dashes: write two sentences, or use a comma, a colon or
parentheses.
Second person ("your trains"), and "we" or "Distant Signal" for the site,
never "this app".

- Sentence case for every heading, nav label, button, badge and page
  title. The only Title Case is an official status name named in running
  text: "Every line is running a Good Service" (`severityLabel` in
  `lib/severity.ts`). On a badge the same status
  is sentence case ("Good service", `severityBadgeLabel`).
- A page's h1 is its nav label: Journeys, Plan a journey, Trains, Status,
  Lines, Operators, Stations, Incidents, Ask about trains, Preferences. A
  page linked from a hub takes the link's words ("Regular journeys").
- Helper text is one line. If the detail matters, put it behind a "How
  this is calculated" disclosure.
- Meta descriptions: one plain sentence, 20 words or fewer, at most 160
  characters (`lib/pageMetadata.ts`).

### Failures

Every failure reads "Couldn't <verb> <noun>." plus what to do next, built
by `describeFailure(verb, noun, status)` in `lib/failure.ts`:

| Case | Copy |
| --- | --- |
| Default, 5xx, network | "Couldn't load this train. Try again." |
| 401 | "Couldn't save your ticket details. Log in and try again." |
| 403 | "Couldn't delete this group. You don't have access." |
| 404 | "Couldn't load this journey. It may have been removed." |
| 409 | "Couldn't rename this train. It changed in the meantime. Reload and try again." |

Never show a raw response body, a status code, `error.message`,
"Something went wrong", "Request failed" or "Please try again". The one
exception: a 400/403/409/422 whose body is one of the API's own sentences
(`failureFromResponse`), shown as a sentence.

### Terminology

| Say | Meaning | Don't say |
| --- | --- | --- |
| train | What a commuter catches; named by time and route | service (in headings), Train {UID} |
| regular journey | A journey made again on chosen days | template, journey template |
| service | A timetabled run, in explanations only ("a timetabled service") | schedule, CIF row |
| headcode | The 4-character signalling ID ("1S00"), secondary text only | identity, train ID |
| UID | The timetable's 6-character ID ("W12345"), secondary text only | id, uid |
| operator | A train company, by name ("South Western Railway"). Its two-letter code may follow ("LNER (GR)"); our own codes (`ds:DLR`) are never shown | TOC, operator code alone |
| track | Follow a train or journey live | pin a train |
| pin | Keep a line, station or operator on your home page | track a line |
| log in / log out | Account access | sign in, sign-in |
| Delay Repay | The compensation scheme, two words, capitalised | Delay-Repay, delay repay |
| platform | Where the train calls | track, stand |
| calling point | A station a train stops at | stop (in tables), TIPLOC |
| station code | The 3-letter code ("WOK") | CRS, CRS code |
| ID | An identifier, capitalised | id, Id |
| AI summary | The one label on AI-shaped content | AI, AI-generated |
| saved in this browser | Local storage | localStorage |
| National Rail live board / Network Rail train reports | Data sources | Darwin, LDBWS, TRUST, Knowledgebase |

### Units and dates

| Thing | Format | Example |
| --- | --- | --- |
| Minutes | number, space, "min" | "4 min late", "Avg delay 2.5 min" |
| Relative time | `lib/relativeTime.ts` | "just now", "4 min ago", "3 hr ago", "2 days ago" |
| Clock time | 24-hour, UK time | "08:42" |
| Date | `lib/dateFormat.ts`, D MMM YYYY; three-letter months ("Sep", never en-GB Intl's "Sept") | "9 Oct 2026", "17 Sep 2026" |
| Date fields | `valueFormat={PICKER_DATE_FORMAT}` (`lib/dateFormat.ts`, D MMM YYYY) on every `DateInput` and `DatePickerInput`; `PICKER_DATE_TIME_FORMAT` on a `DateTimePicker`. Never a free-text "YYYY-MM-DD" field | "9 Oct 2026", "9 Oct 2026, 08:42" |
| 24-hour hint | Once per form, on its first time field (`clockHint`) | "24-hour clock, e.g. 19:00." |

### Banned phrases

These are the checks' lists, word for word. Change a list and this section
together.

**Characters, in every string the app holds** (`BANNED_CHARACTERS`, the
same list in `scripts/check-copy.py` and `frontend/eslint.config.mjs`):
the em dash "—", the ellipsis "…" and the arrows "→", "←" and "↗". Not
only copy: ESLint checks every JSX text, string literal and template
string outside tests and the service worker, and the script every string
the extractor finds outside its `SKIP_FILES` (the chat model's prompt,
`lib/logger.ts` and the MCP OAuth plumbing).

**Phrases in user-facing strings** (`BANNED` in `scripts/check-copy.py`;
user-facing is defined in its docstring: JSX text, read-aloud attributes
such as `label` and `aria-label`, and copy-named props and constants).
Case-insensitive unless marked:

- a free-standing "--" (not part of a word or a flag such as `--update`);
- "this app";
- "ingest", "ingested", "ingestion", "ingests";
- "aggregator";
- "full coverage", "full-coverage";
- "TOC", "TOCs" (case-sensitive);
- "deployment";
- "allowlist", "allow-list";
- "localStorage" (case-sensitive);
- "CRS" (case-sensitive), which covers "CRS code";
- "sign in" in any form: "sign in", "sign-in", "signin", "signed in",
  "signing in", "signs in"; except the exact "Staff sign-in", the login
  service's own name for a button, where copy quotes it;
- "--:--";
- marketing words (`MARKETING`): "seamless", "seamlessly", "effortless",
  "effortlessly", "powerful", "revolutionary", "supercharge",
  "game-changer", "game changer", "cutting-edge", "best-in-class",
  "world-class", "delightful", "magical", "blazing".

**ESLint copy rules** (`COPY_RULES`), on JSX text and on string literals
given as JSX attributes, outside tests:

- "--" anywhere in JSX text;
- failure copy (`FAILURE_COPY`): "Something went wrong", "Please try
  again", "Could not " and "Request failed". Use `describeFailure`;
- terminology (`TERMINOLOGY_COPY`, case-sensitive): "sign in" in the
  forms above, starting "s" or "S", and "CRS";
- JSX text that ends in "!";
- a `DatePickerInput` without `valueFormat`.

The same `no-restricted-syntax` list also rejects `toLocaleString`,
`toLocaleDateString` and `toLocaleTimeString` outside `lib/dateFormat.ts`
(`DATE_FORMAT_RULE`; see [Do and don't](#do-and-dont)).

*Guidance, not checked:* "tracking pin", "propagated", "extraction",
"unlock" and "magic" read as engineering or marketing; avoid them too. The
Terminology table's "Don't say" column is guidance as well, apart from the
words listed above.

### Other rules

Guidance, except where marked *(checked)*.

- Use rail terms people know ("platform", "calling point", "Delay
  Repay"). UK spelling.
- Be honest about uncertainty: "(no arrival report received)", "Estimate
  (Network Rail)".
- Credits use each licence's exact wording; the site calls itself "an
  independent, unofficial service" and uses no data provider's
  logo.
- No em dash "—" anywhere in UI copy, and never "--" *(checked)*.
  Rewrite the sentence: "Log in (needs a Distant Signal account)",
  "Cancelled. Last confirmed at Woking.", "Country: showing all".
- An en dash "–" only for ranges: "08:00–09:00", "15–29 minute delays".
- A code with its name is "Name (CODE)" ("Woking (WOK)", `stationLabel`),
  or code first with a middle dot where the picker shows codes first
  ("WOK · Woking", `codeStationLabel`, operator pickers). A label and its
  value take a colon ("Lifts: Available").
- An empty table cell: words where there is room ("No data", "None"). In
  a narrow numeric column an en dash "–" keeps the column scannable; mark
  it `aria-hidden` with a visually hidden "No data" beside it
  (`NO_VALUE` in `app/lines/AllLinesTable.tsx`). A missing time on a
  service row is the same en dash with a visually hidden "No time"
  (`NO_TIME` in `lib/dateFormat.ts`), never "--:--".
- No ellipsis "…" in copy *(checked)*. In-progress text is a plain word
  and a spinner ("Saving", "Loading trains"); a menu item that opens a dialog is just
  its action ("Delete line"); a select option is a noun ("Custom dates").
  Text cut short by CSS (`text-overflow: ellipsis`) is fine: that is
  layout, not copy.
- No engineering vocabulary on screen: no raw enum values, field names,
  bare codes, ISO dates or `error.message`. Map through
  `lib/displayLabels.ts` and `lib/stationLabel.ts`.
- Show the working: "2 of 10 sampled services delayed" beats "Some delays".

## Do and don't

- **Do** `describeFailure()` for every failure. **Don't** show a response
  body, a status code or `error.message`.
- **Do** `pageMetadata(title, description)` for a page's metadata.
  **Don't** append " · Distant Signal" by hand; the root template does
  (`fullTitle()` where a title must carry it).
- **Do** `<Text c="dimmed" size="xs">` for secondary text. **Don't**
  `c="gray.6"` or a hex grey: gray 6 is 3.32:1 on white.
- **Do** use `TextLink` for every text link. **Don't** hand-roll anchors.
- **Do** pair every coloured badge with words that carry the meaning.
  **Don't** use red for anything that isn't cancelled, severe, an error or
  destructive. **Don't** use blue for anything that isn't planned or
  changed.
- **Do** format times with `lib/dateFormat.ts`. **Don't** call
  `toLocaleTimeString()` in rendered components (server UTC vs browser).
- **Don't** put grape 6 text on white, or white-less text on filled grape.
- **Do** render `DataCredits` under each provider's data, with the licence
  wording unchanged. **Don't** add credit lines to the footer or reword a
  statement.
- **Do** use `LazyTooltip` for a tooltip repeated down a long list.
  **Don't** mount hundreds of closed tooltips while a table hydrates.
- **Do** give every landmark a unique name. **Don't** nest a component's
  own region inside a card that is already that region (`landmark={false}`
  on `ConnectedApps` in Preferences).

## Code conventions

- Style with Mantine props and CSS variables (`var(--mantine-color-*)`,
  `var(--mantine-spacing-*)`); app CSS tokens are `--ds-*`, app JS tokens
  are `tokens` in `lib/theme.ts`.
- **No inline `style` props.** ESLint's `react/forbid-dom-props` and
  `react/forbid-component-props` reject `style` in `app/`, `components/`
  and `lib/` (tests are exempt). In order of preference use: a shared
  component; a Mantine style prop (`miw={0}`, `flex={1}`, `mt="auto"`,
  `maw="70ch"`, `fz`, `lh`, `c`, `display`); a token; one of the small
  helpers in `globals.css` (`.ds-nowrap`, `.ds-pre-wrap`,
  `.ds-break-anywhere`, `.ds-plain-list`, `.ds-self-start`,
  `.ds-pass-through`, `.ds-column`); or a named class
  there. The allowlist is per line, an
  `// eslint-disable-next-line react/forbid-component-props -- <why>` for a
  value only known at render time that CSS can't express. Today there are
  four: three in `JourneyProgress` (the stop counts as CSS variables, the
  node-slot CSS variable, and each node circle's state-dependent size and
  colours) and `LegStopsDisclosure`'s chevron, which turns with the open
  state. One file is exempt as a whole, in `eslint.config.mjs`:
  `lib/previewImage.tsx`, whose JSX next/og renders to a PNG and which can
  only be styled with style objects.
- Global CSS in `app/globals.css`, as BEM-ish classes or `data-*` hooks
  (`[data-text-link]`, `[data-clickable-card]`, `[data-status-badge]`).
  A component's own one-off rules may sit in a CSS module beside it
  (`UpcomingDatesStrip.module.css`, `ServiceRow.module.css`)
  *(convention)*.
- Theme config is one object in `lib/theme.ts`, shared by the app and tests.
- Icons are hand-inlined 16px Feather-style SVGs (`stroke-width 2`,
  `currentColor`, `aria-hidden`); no icon library *(convention)*. The marks
  on the log-in buttons (`ProviderMarks`) keep their own colours and size. No
  Unicode glyphs as functional icons.
- Prettier 3: `printWidth: 120`, `singleQuote: true`.

## Visual regression

`frontend/e2e/visual.spec.ts` screenshots the main pages and states at
390 and 1366px, light and dark: home (logged out and in), Status, Lines
(with the filter bar stuck and open), a line, Stations (and its nearby
list), a station, Trains (empty, searched, arrivals, headcode), a train
and a part-cancelled one, tracked trains (planned, and not in the
timetable), Incidents (and its
filters open), Plan a journey's modes and results, Account (and logged out, Log in or
sign up), Preferences
(logged out, logged in and with a pride flag), notifications, a journey,
the Journeys page, Regular journeys (the list, the new regular journey
form and a regular journey's day), a group (and the owner's leave and
delete dialogs), a group invite, New custom line, Data sources, Developers,
the missed-train sheet's states, the TfL and tram pages and an Iarnród Éireann train. Every one of these is four images in
`frontend/e2e/visual-baselines/`, named `<shot>-<scheme>-<width>.png`, so
that directory is the list: `ls frontend/e2e/visual-baselines | wc -l`
counts them (rather than a number here, which goes stale with every new
shot). Status, a station board, a journey, the Journeys page, a group and
Track a train are also shot, in light only, at 320x568 and 844x390 (a small
phone and a phone on its side), named `<shot>-light-<width>x<height>.png`.
It runs against the seeded e2e
stack (`frontend/e2e/fixtures/seed.sql`), in its own Playwright project
(`visual`), which the ordinary e2e run skips.

- **Deterministic.** The browser clock is fixed (2026-09-17T11:00Z, the
  seed's day), reduced motion is on and animations, transitions and the
  caret are off, and each shot waits for the network to go quiet and fonts
  to load. Text tied to the server's own clock (freshness lines, "4 min
  ago", date-and-time stamps, date and time inputs, the trains date hint)
  is masked.
- **Seeding at another hour.** The seed's board rows are timed from the
  seeding, so some failures only show when the stack was seeded at a certain
  hour (a row past London's midnight carries "+1", wider than the same time
  without it). To reproduce one, seed the migrated database as if at that
  moment: `PGOPTIONS='-c e2e.now=2026-12-17T22:50:00Z' psql -v ON_ERROR_STOP=1
  "$DATABASE_URL" -f frontend/e2e/fixtures/seed.sql` (an ISO instant; unset,
  it is the database's `NOW()`), then start the api and run the specs. Only
  the seed's clock moves: the api and the browser still use the real one, so
  a row timed before the real time (the api keeps one for 15 minutes) is
  gone, which is also why `scripts/check-e2e-seed-clock.py` checks the
  fixtures that must hold at any hour.
  Limits: `e2e.now` moves only the seed, so a real run is meaningful only when
  it is within about a day before the real time (a seed dated in July, run in
  December, fails twelve tests: the api and browser use the real clock). Summer
  time and clock changes are proved only by `check-e2e-seed-clock.py`'s data
  check. The seed is meant for a fresh database; seeding a kept one again
  refreshes the tram disruption's window but leaves other dated rows as they
  were.
- **Dates in the seed and the specs.** A fixture the specs ask for by day is
  dated on London's date (Dublin's for the Irish trains) at the seeding, never
  on the database's `CURRENT_DATE` (UTC, a day behind London from 23:00 to
  midnight UTC in summer), and a spec works out its date with `londonDate(n)`
  or `dublinDate(n)` from `e2e/dates.ts` (calendar days in that zone, not
  `Date.now() + n * 24h`, not `toISOString().slice(0, 10)`). A run can cross a
  midnight after the seeding, so the seed covers the day before and after what
  a spec asks for (E2EMJ and E2ERP three days, A102 two, the tram service days
  yesterday to tomorrow, and the board stations a train on tomorrow's timetable
  too, which the api and the station page both need); Metrolink has no service three days on because
  `journey-timetabled-leg.spec.ts` expects that. `scripts/check-e2e-seed-clock.py`
  enforces it: a static lint (CI's `e2e-seed-clock` job, or `--lint-only`
  without a database) that rejects, in `seed.sql`, `CURRENT_DATE`,
  `CURRENT_TIMESTAMP`, `clock_timestamp()` and the like, and `NOW()` cast to a
  date, put `AT TIME ZONE` any zone or given to `date()`, `to_char()`,
  `date_trunc()` and `EXTRACT` (across lines too; use `pg_temp.e2e_now()`;
  plain instants such as `NOW() + INTERVAL '14 days'` are fine), and in the
  specs the hand-rolled date forms (`toISOString().slice(0, 10)`,
  `Date.now() + n * 24h` or a day constant, `setDate`, `toLocaleDateString`,
  `en-CA` formatters), unless a real comment on the line says
  `-- clock-ok: <reason>` (`// clock-ok:` in a spec; a string does not count
  and the reason must be a few words); and a data-level check
  that seeds at each clock (including 23:59:52Z and BST's 23:00 hour) and
  looks for every dated fixture at London's date a minute, forty minutes and
  three hours on. The e2e Playwright projects run in `Europe/London`; the
  visual project does not, so its baselines stay valid.
- **Ordered lists need distinct keys (DS-991).** Where the api sorts a list by
  a key with no unique last column, rows seeded with the same value come back
  in whatever order the plan gives, and a page's order (and its screenshot)
  flips without a code change. So the seed gives such rows distinct instants
  (`pg_temp.e2e_now() - INTERVAL '2 minutes'`, `'1 minute'`, in the order the
  page should read), and `scripts/check-e2e-seed-clock.py` checks it twice: a
  text lint of one INSERT's rows for a repeated `group_members.joined_at` or
  `journey_templates.created_at` (an early warning that reads text, so it can
  miss a tie written two ways or across statements), and, after each seeding,
  `TIES_SQL`, which queries the seeded database for rows sharing a key and
  fails with the tie named. It covers `group_members` on (group, `joined_at`)
  (ds-api `data/groups.rs:511`), `journey_templates` on (user, last use,
  `created_at`) (`data/journey_templates.rs:713`; last use is `GREATEST(created_at,
  the newest journey made from it)`, and a pair card reads `created_at` too) and
  `groups` on `created_at` per member (`data/groups.rs:163`). To add a table,
  read the api's `ORDER BY`; if its last key is not unique, add a SELECT to
  `TIES_SQL` on everything it sorts by, scoped as the list is, and a case in
  `scripts/tests/test_check_e2e_seed_clock.py`. An `ORDER BY ..., id` list needs
  nothing: the tie is settled by insert order.
- **Threshold.** A shot fails when more than 1% of its pixels differ by more
  than Playwright's 0.2 colour tolerance. Font anti-aliasing between runs
  moves a few dozen pixels at most.
- **Always in the pinned container.** `scripts/visual-tests.py` runs the
  spec inside the Playwright image matching the locked `@playwright/test`
  (`mcr.microsoft.com/playwright:v<version>-noble`), locally and in CI, so
  fonts and rendering match. Outside it every image differs.
- **CI.** The `e2e-visual` job (the `Visual regression` check, from
  `.github/workflows/e2e.yml`) runs it on every PR and push that touches
  `frontend/` (Distant-Signal/ci's `paths-changed` action decides, and says
  "changed" when it can't tell), beside the sharded e2e jobs. A failed run
  uploads the expected, actual and diff images in its own
  `playwright-report-visual` artifact.

To run it locally, start the api and `npm run build && npm run start` the
frontend with the `frontend-e2e` job's environment, then
`uv run scripts/visual-tests.py` (set `E2E_BASE_URL` and the job's other
`E2E_*` variables). Diffs land in `frontend/test-results/`.

To update the baselines after an intended visual change, run
`uv run scripts/visual-tests.py --update -- --update-snapshots=all`, look at
every changed image in `frontend/e2e/visual-baselines/`, and commit them
with the change. A plain `--update` rewrites only the images over the
threshold. Bumping `@playwright/test` changes the image, so regenerate them
all then.

## Changes since the illustrated guide

Resolved on the style-guide consistency branch (29 Sep 2026):

- Section headings: `SectionTitle` sets one size per level app-wide
  (previously unsized 26px, h3, h4 and h5 for the same h2).
- Badges: `JourneyTimeline`, `TrackedTrainStatusBadge`, `EtaBadge` and
  `ItineraryOption` badges are sentence case.
- Blue narrowed to planned/changed arrangements (see Semantic roles).
- Success is always green ("Ticket saved" was blue).
- `offline.html` uses the real tokens, brand bar, 8px radius and "4m ago".
- Credit and contact links go through `TextLink`.
- 760px was `READING_PAGE_WIDTH`, defined once; now `PAGE_WIDTHS` in
  `components/PageColumn.tsx`.
- Pride flag gradients are defined once in `globals.css`.

Wave 1 site polish (9 Oct 2026): sentence case and h1s matching nav
labels; a title template and short meta descriptions; `describeFailure`;
the plain-language terminology above; trains named by time and route;
minimal badges; "4 min ago"; the CI copy guardrails.

Handled on other branches at the same time: `ScheduleRow` delay format and
contrast, unlabelled loading skeletons, cookies/privacy heading levels, and
Unicode glyph icons in `ShareJourneyLinkButton`, `GroupInviteLinkCard` and
`JourneyProgress`.

Round 2, phase 1 (12 Oct 2026): `ConfirmActionButton` replaces 15
hand-copied confirm modals (promoting a member now confirms, like
demoting); `LoginControl` merges `LoginLink` and `LoginButton`;
`CardLink`, `ButtonLink` and `CopyableLink`/`useShareOrCopy` replace the
copied link-card style, `<Link><Button>` nesting and five copy
implementations; `DELAY_TONE_COLOR` is the one delay colour table; design
tokens in `lib/theme.ts`; the inline `style` ban (99 to 3); visual
regression screenshots in CI; "station code" and "log in" everywhere,
including API error text; no "--:--".

Round 2, phases 2 and 3 (14 Oct 2026): `/account/preferences` holds the
colour theme (out of the nav), the pride flag picker, notifications (off
the home page) and the Claude API key (out of `/chat`); one Track entry in
the nav replaces "Track a journey", "Trains" and "My trains & tickets",
with Plan a journey in the bar from `md` up and `/trains` titled "Find a
train"; the signal-arm wordmark and per-page link previews; `StatusCard`,
`StatusTile`, `StateBadge` and `BadgeRow`; sentence-case severity group
and impact labels; station accessibility key facts; themed charts; page
skeletons; and the largest forms split into smaller modules.

Journeys (DS-115, 21 Oct 2026): the Track entry and page became Journeys
(`/journeys`, with `/track/mine` and `/track/tickets` redirecting there);
"New journey" left the nav for a button on the Journeys page and on the
home page's "Upcoming journeys", and `/journeys/new` took its words as
its h1; the Journeys list splits into Upcoming and Past, with "Your
reliability" between them.

Plan a journey (DS-194, 30 Oct 2026): "New journey" (`/journeys/new`)
merged into "Plan a journey" (`/plan`), which now offers every way to
start a journey; `/journeys/new` redirects there permanently with its
query. "Plan a journey" left the nav: the Journeys page and the home
page's "Upcoming journeys" lead with it as a button, and Journeys stays
marked current on `/plan`.

Trains (DS-192, 30 Oct 2026): "Find a train" left Journeys to become the
Trains section of the nav (`/trains`, h1 "Trains"), schedule-first: a
station's departures and arrivals, the trains between two stations, a
train by headcode or UID. Its rows are plain links to the train's page;
tracking is a light button there (or, in the ticket flow, on each row).
The URL describes the timetable (`station`, `board`, `from`/`to`,
`headcode`, `date`, `time`/`until`), and old links redirect.

Clickable cards (23 Oct 2026): `ClickableCard` replaces `CardLink` (a
link around the whole card) and the title-only `<Link data-card-link>`
rows. Every clickable box is now a stretched title link or button with
the same rest, hover, pressed and focus states; the `/journeys`, group,
template, planner, alternatives and departure-picker cards became
clickable as a whole, and the picker's `role="button"` rows became
buttons.

Status pill contrast (24 Oct 2026): the severity `StatusBadge` paints its
own `--ds-status-badge-*` fill and label tokens instead of Mantine's
filled shade with `autoContrast`, which had put black text on red, blue,
gray and green. Those passed WCAG 2's ratio, so axe never flagged them,
but read poorly at badge size; every pair now also clears APCA Lc 75, and
the label is 12px. Dimmed text inside a tooltip (the nav's data freshness
panel) gets its own shade, `--ds-tooltip-dimmed-text`: the page's was
under 2:1 on the tooltip's inverted surface.

Contrast follow-ups (24 Oct 2026): tooltips open on keyboard focus
app-wide, so they are announced. The destructive confirm button is white
on red 9 in both schemes (was black on red 6 / red 8, Lc 45 / 34), and the
"Stop tracking" menu item moved off red 6 (3.28:1). The light-variant
pills (`StateBadge`, `DelayBadge`) clear 5.5:1 rather than 4.5:1: six
status hues take a darker hex, red and blue included.

Ireland and data credits (4 to 5 Nov 2026): the island of Ireland pages
and the nav freshness panel's "Ireland" group; each provider's credit
moved beside its data (`DataCredits`), and the footer kept only its links
and the non-affiliation note.

Regular journeys (6 to 7 Nov 2026): journey templates became regular
journeys (`/journeys/regular`), with the next dates chips, "Skip next",
the leave-by countdown, the suggestion card, the usual train picker's 5
trains with Earlier and Later, time away and "Pause until". Tickets became
a few details on a leg, with the Wallet fill-in, and the standalone ticket
flow went. `LazyTooltip` keeps /lines' row tooltips from mounting until
used, and Preferences has one Connected apps landmark.

Style guide refresh (8 Nov 2026): this file caught up with the above, and
[Banned phrases](#banned-phrases) now matches `scripts/check-copy.py` and
the ESLint rules exactly.
