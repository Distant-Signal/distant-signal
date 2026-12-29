import { Box, Container, Group, List, ListItem, Stack, Text } from '@mantine/core';
import { SectionTitle } from './SectionTitle';
import type { ReactNode } from 'react';
import { TextLink } from './TextLink';
import { FEEDBACK_DESTINATION, PREFERENCES_DESTINATION } from '@/lib/navLinks';
import { LEGAL_LINKS, legalPagesVisible } from '@/lib/legal';
import { SOURCE_CODE_URL } from '@/lib/sourceCode';
import { DEVELOPERS_PATH } from '@/lib/developerDocs';
import { CREDITS, ExternalLink, OGL_V3_URL, CC_BY_4_URL, NRIL_LICENCE_URL, NRIL_STATEMENT } from './DataCredits';

// Re-exported so existing imports keep working: they live in
// `DataCredits.tsx`, which client components render too.
export { OGL_V3_URL, CC_BY_4_URL, NRIL_LICENCE_URL, NRIL_STATEMENT };
// Re-exported so existing imports keep working; it lives in its own module
// because client components render it too.
export { NationalRailCredit } from './NationalRailCredit';

/** Attribution for the third-party open data this app republishes. Each
 * provider's credit sits beside its data, in the wording its licence
 * requires (`DataCredits`, `NationalRailCredit`, `IrelandAttributionNote`,
 * `TransitAttributionNote`, and the stop statements under the untracked-leg
 * form), and the full record is the `/attribution` page
 * (`OpenDataAttributionDetails`), linked from every credit and from the
 * site footer (`OpenDataAttribution`, on every page).
 *
 * The footer used to carry short credit lines too (UK legal audit
 * 2026-09-27, LEG-19: a single attribution page is allowed where there are
 * several providers, so the footer kept the short lines and linked to it).
 * Since 2026-11-05 (DS-367) it carries only its links: "Data sources and
 * licences", "Source code" (AGPL-3.0 §13) and "Developers", with the
 * one-line non-affiliation note. That still meets every licence below,
 * because no licence's requirement rested on the footer alone:
 *   - TfL and Darwin/Knowledgebase Stations want their wording wherever, or
 *     alongside where, their data is shown, which the in-place credits now
 *     give on every page that shows it;
 *   - NRIL's statement and "Source: RSP" have no placement rule in this
 *     app's record, and sit beside TRUST and timetable data anyway;
 *   - OGL v3.0 (OpenDataNI, the delay attribution glossary, CORPUS, BODS,
 *     NaPTAN, the Traveline National Dataset, GOV.UK's bank holidays) and
 *     CC BY 4.0 (the NTA) both
 *     accept a link to a page carrying the statements, which `/attribution`
 *     is, and the Irish and tram pages carry theirs in place as well;
 *   - Knowledgebase incidents and TOC data need credit by name "in any
 *     reasonable manner", which `/attribution` gives (and the incident
 *     pages repeat).
 * `app/dataCredits.test.ts` fails for a page that shows no credit and isn't
 * listed as showing no third-party data.
 *
 * Decisions of 2026-11-05 (the operator, on DS-367): NRIL's statement and
 * "Source: RSP" stay beside the data; OGL v3.0 and CC BY 4.0 are met by the
 * in-place notes plus `/attribution`; the two NationalRail strings stay on
 * one joined line; the footer keeps "Independent and unofficial."; the
 * live link previews of a train, a National Rail line or a station, whose
 * data is TRUST-derived, write NRIL's statement with the licence's address
 * spelled out (`lib/creditText.ts`), since an image can't link it; and a
 * page showing a TfL-picked place carries TfL's stop statements (journey
 * templates can't hold one: they keep train legs between CRS stations).
 *
 * TfL publishes its Unified API data under a modified Open Government
 * Licence v2.0 whose attribution clause is a condition of use, not a
 * courtesy: "Powered by TfL Open Data" has to appear wherever the data is
 * presented. The wording is fixed — do not paraphrase it.
 *
 * The licence also asks for Ordnance Survey and Geomni attributions where
 * the data used is derived from theirs. That applies to TfL's *geographic*
 * data — StopPoint coordinates, maps, route geometry. Since the TfL stop
 * lookup (docs/superpowers/specs/2026-10-20-tfl-stop-lookup-design.md) this
 * app ingests StopPoint names and coordinates, so both statements
 * (`lib/tflAttribution.ts`) sit with the TfL credit on `/attribution`,
 * under the untracked-leg form's stop fields (`UntrackedLegFields`) and on
 * a TfL stop's page, where the stop data is shown. Line status and arrivals
 * get the short credit (`CREDITS.tfl`). No TfL roundel,
 * logo or brand styling is used, as TfL's terms require.
 *
 * The four RDM feeds this app consumes are NOT one shared licence family --
 * a Data Sharing Agreement audit (docs/superpowers/plans/2026-09-01-rdm-attribution-wording.md
 * has the full record; the source PDFs no longer exist in this repo, see
 * LEG-17) found each agreement's own Schedule 1 Section 8 "ATTRIBUTION"
 * field independently either names a specific required wording or is blank
 * (general "give appropriate credit... in any reasonable manner" clause
 * only). Per feed:
 *   - Darwin Real Time Train Information (Push), the LDBWS/live-departure-
 *     boards source: Schedule 1 requires "powered by NationalRail" verbatim
 *     (lowercase "powered", one word "NationalRail"), linked to
 *     nationalrail.co.uk as a courtesy.
 *   - NationalRail Knowledgebase Stations (JSON): Schedule 1 requires
 *     "NationalRail (Train Information Services Ltd)" verbatim, as plain
 *     text. Production is provisioned under exactly this product
 *     (`1010-nationalrail-knowledgebase-stations-feed-_json_` in the
 *     production GitOps config, confirmed by the 2026-09-27 legal audit,
 *     LEG-23), not the blank-attribution "Stations Reference Data" product,
 *     so this wording applies.
 *   - Knowledgebase Incidents: Schedule 1 blank; Data Publisher is Rail
 *     Delivery Group, NOT National Rail Enquiries. Credited by name on the
 *     attribution page under the general "any reasonable manner" clause.
 *   - Knowledgebase TOC data: Schedule 1 blank. Same as Incidents.
 * Both NationalRail strings appear beside the data they cover: Darwin's
 * under live departures and on National Rail line status (worked out from
 * Darwin samples), Knowledgebase Stations' on station pages and the
 * station search. The two required strings ARE concatenated onto one line: they share the
 * word "NationalRail", so "powered by NationalRail (Train Information
 * Services Ltd)" contains BOTH required strings intact and complete.
 * Neither string is altered. Only "powered by NationalRail" is linked.
 *
 * Network Rail Infrastructure Limited's own open-data feeds (TRUST, which
 * powers individual train tracking) are a THIRD, distinct licence. The
 * NRIL data feeds licence prescribes the statement "Contains Information of
 * Network Rail Infrastructure Limited licensed under the following
 * licence", hyperlinked to the licence (LEG-19). It is rendered verbatim
 * with that link, beside train and journey data and National Rail line
 * status (full-coverage status uses TRUST). Network Rail also forbids its brand or logo and any
 * claim to be "official", so the line stays unbranded.
 *
 * The timetable (CIF, from the DTD/RSP feed) needs "Source: RSP" or a link
 * to the Rail Delivery Group (LEG-22); both are given beside timetable
 * data (train, journey, timetable, search and planner pages) and on the
 * attribution page.
 *
 * Operating basis (decision of 2026-09-27): the operator treats the current
 * and planned use of the Rail Data Marketplace feeds as permitted under the
 * RDM terms. The attribution here is therefore final, not a placeholder
 * awaiting Schedule 1 sign-off: the Darwin/KB Stations wording above, the
 * NRIL statement for TRUST (LEG-19), "Source: RSP" for CIF (LEG-22), and the
 * same National Rail line directly under LDBWS-derived departure data
 * (`NationalRailCredit`, LEG-23). Revisit only if the RDM terms change.
 *
 * Transit networks (Manchester Metrolink; docs/superpowers/specs/2026-10-09-
 * transit-networks-design.md §12.3), shown only while the api serves one
 * (`API_TRANSIT_NETWORKS`): timetables and disruptions from the DfT's Bus
 * Open Data Service and stop names from NaPTAN, all under the Open
 * Government Licence v3.0, whose default statement is used, with the
 * sources named. DS uses no TfGM logo and says it is not affiliated with
 * TfGM. If TfGM's own GTFS (ODbL) is ever used instead, its required ODbL
 * notice replaces the BODS line, in TfGM's wording at that time.
 * Nottingham Express Transit (docs/superpowers/specs/2026-10-24-nottingham-
 * net-design.md §10) is in no BODS feed: its timetables come from the
 * Traveline National Dataset, also under the Open Government Licence v3.0
 * (the same default statement, naming Traveline), and its stop names from
 * NaPTAN. It has no disruptions source. DS uses no NET logo and says it is
 * not affiliated with NET.
 *
 * Irish and Northern Irish sources (LEG-20, LEG-21): Irish Rail GTFS is the
 * NTA's, under CC BY 4.0, which requires the NTA's name, a link and an
 * "as is" statement. Translink station data comes from OpenDataNI under OGL
 * v3.0, whose default statement is used. The Irish Rail realtime API has no
 * published licence, so it gets a courtesy credit only.
 *
 * The footer is a plain Server Component with no interactivity, rendered
 * once by the root layout so it is on every page. */

export const TFL_TERMS_URL = 'https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service';

/** Non-affiliation statement (LEG-25). Also used by `/terms`. */
export const NON_AFFILIATION_STATEMENT =
  'Distant Signal is an independent, unofficial service and is not affiliated with or endorsed by National Rail, Network Rail, Rail Delivery Group, TfL, the National Transport Authority, Iarnród Éireann, Translink or any train operator.';

/** The legal links are decided at render time. Routes Next prerenders at
 * build time (`○` in the `next build` route list: today `/stations`,
 * `/lines/new`, `/groups/new`, `/chat/callback`) render
 * this footer once, with the flags as the build saw them, so they only
 * show the legal links if the flag was set for the image build. Every
 * per-request route, including the legal pages and `/attribution`, reads
 * the runtime value. */
export function OpenDataAttribution() {
  const legalLinks = legalPagesVisible() ? LEGAL_LINKS : [];
  return (
    <Box component="footer" className="siteFooter">
      {/* The nav's and `<main>`'s Container and side padding, inside a
          full-width Box, so the links line up with the page's content and
          the top border still spans the window. */}
      <Container size="lg" px={0}>
        <Box px="lg" py="md">
          {/* No credit lines: each source is credited beside its data
              (`DataCredits`), with the full credits on `/attribution`, the
              first link below. The non-affiliation note stays (LEG-25). */}
          <Text size="xs" c="dimmed">
            Independent and unofficial.
          </Text>
          <Group component="nav" aria-label="Site information" gap="md" mt={4}>
            <TextLink href="/attribution" size="sm" underline="always">
              Data sources and licences
            </TextLink>
            {/* AGPL-3.0 §13: the source of what this site runs, on every
                page: the README's repository index (lib/sourceCode.ts). */}
            <TextLink href={SOURCE_CODE_URL} external size="sm" underline="always">
              Source code
            </TextLink>
            {/* The personal API's guide and reference (docs/personal-api-tokens.md). */}
            <TextLink href={DEVELOPERS_PATH} size="sm" underline="always">
              Developers
            </TextLink>
            {/* Preferences for everyone, wherever they scroll to: the bar's
                gear, account menu and drawer each cover only some visitors. */}
            <TextLink href={PREFERENCES_DESTINATION.href} size="sm" underline="always">
              {PREFERENCES_DESTINATION.label}
            </TextLink>
            {/* Under its own name as well as "Contact", which reads as a page
                for legal matters. Shown with the page it opens. */}
            {legalLinks.length > 0 && (
              <TextLink href={FEEDBACK_DESTINATION.href} size="sm" underline="always">
                {FEEDBACK_DESTINATION.label}
              </TextLink>
            )}
            {legalLinks.map((link) => (
              <TextLink key={link.href} href={link.href} size="sm" underline="always">
                {link.label}
              </TextLink>
            ))}
          </Group>
        </Box>
      </Container>
    </Box>
  );
}

interface DataSource {
  /** Stable key, also used as the section's heading id. */
  id: string;
  title: string;
  /** What this app uses it for. */
  use: string;
  /** The required attribution, rendered verbatim. */
  statement: ReactNode;
  licence: ReactNode;
}

/** Every third-party source, with its required statement. Exported for
 * tests. Order: GB rail, London, UK bank holidays, Ireland, Northern Ireland,
 * development. */
export const DATA_SOURCES: readonly DataSource[] = [
  {
    id: 'national-rail',
    title: 'National Rail (Darwin live departures and Knowledgebase)',
    use: 'Live departure boards, station information, incidents and train operator details, provided through the Rail Data Marketplace. Knowledgebase incidents and operator data are published by Rail Delivery Group.',
    statement: CREDITS['national-rail'],
    licence: 'Rail Data Marketplace data sharing agreements (adapted Open Government Licence v3.0).',
  },
  {
    id: 'network-rail',
    title: 'Network Rail (TRUST train movements)',
    use: 'Live train movements for individual train tracking.',
    statement: CREDITS['network-rail'],
    licence: (
      <>
        <ExternalLink href={NRIL_LICENCE_URL}>Network Rail Infrastructure Limited data feeds licence</ExternalLink>.
      </>
    ),
  },
  {
    id: 'network-rail-delay-attribution',
    title: 'Network Rail (delay attribution glossary)',
    use: 'The descriptions of the reason codes TRUST gives for a cancellation or a change of origin, from the Historic Delay Attribution Glossary (August 2021).',
    statement: (
      <>
        Contains information of Network Rail Infrastructure Limited licensed under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>.
      </>
    ),
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  {
    id: 'rsp-timetable',
    title: 'Timetable (CIF)',
    use: 'Scheduled services and calling points from the rail industry timetable feed.',
    statement: CREDITS['rsp-timetable'],
    licence: 'Rail Settlement Plan timetable data licence.',
  },
  {
    id: 'tfl',
    title: 'Transport for London',
    use: 'Transport for London line status, live arrivals at Tube, DLR and tram stops, and the stops offered when you add a leg we do not track.',
    statement: CREDITS['tfl-stops'],
    licence: (
      <>
        <ExternalLink href={TFL_TERMS_URL}>TfL transport data service terms</ExternalLink> (based on the Open Government
        Licence v2.0).
      </>
    ),
  },
  {
    // Regular journeys skip bank holidays (regular journeys design §8):
    // the api fetches GOV.UK's bank holidays JSON once a day. OGL v3's
    // default statement, as for the delay attribution glossary.
    id: 'gov-uk-bank-holidays',
    title: 'GOV.UK (UK bank holidays)',
    use: 'The bank holidays of England and Wales, Scotland and Northern Ireland, which regular journeys skip.',
    statement: (
      <>
        Contains public sector information licensed under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>. Bank holidays:{' '}
        <ExternalLink href="https://www.gov.uk/bank-holidays">GOV.UK</ExternalLink>.
      </>
    ),
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  {
    id: 'nta-gtfs',
    title: 'Irish Rail timetable (GTFS)',
    use: 'Scheduled Irish Rail services.',
    statement: CREDITS['nta-gtfs'],
    licence: (
      <>
        <ExternalLink href={CC_BY_4_URL}>Creative Commons Attribution 4.0 International</ExternalLink>, under the{' '}
        <ExternalLink href="https://developer.nationaltransport.ie/usagepolicy">NTA usage policy</ExternalLink>.
      </>
    ),
  },
  {
    id: 'irish-rail-realtime',
    title: 'Iarnród Éireann realtime',
    use: 'Live Irish Rail running information.',
    statement: CREDITS['irish-rail-realtime'],
    licence: 'No published licence; provided by Iarnród Éireann "as is".',
  },
  {
    id: 'opendatani',
    title: 'Translink (Northern Ireland Railways) via OpenDataNI',
    use: 'Northern Ireland stations and halts.',
    statement: CREDITS.opendatani,
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  {
    // Used only at development time: `reference-data/crs-tiploc.csv`, which
    // `crates/line-catalogue-validator` checks the line catalogue's station
    // codes against, is generated from the Rail Data Marketplace "NWR
    // CORPUS" extract. None of it is shown on the site. The statement is
    // OGL v3's default, as for the delay attribution glossary.
    id: 'network-rail-corpus',
    title: 'Network Rail (CORPUS location codes)',
    use: 'Used during development to check the station and timing point codes in our line catalogue. Not shown on this site.',
    statement: (
      <>
        Contains information of Network Rail Infrastructure Limited licensed under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>.
      </>
    ),
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  {
    // No committed file comes from this site any more (station codes are
    // from CORPUS above, operator codes from the Knowledgebase TOC list),
    // but the line-catalogue validator's optional `--live` check still
    // reads its CRS pages (the scrape in
    // crates/line-catalogue-validator/src/reference.rs, `fetch_live`).
    // Nothing from it is shown on the site. See LEG-24 for the open
    // permission question. Remove this credit when that scrape is removed:
    // the validator's site-credits.json then says `"railwaycodes": false`,
    // and `OpenDataAttribution.test.tsx` fails while this entry (matched by
    // its id, so keep it) disagrees with that file.
    id: 'railwaycodes',
    title: 'railwaycodes.org.uk',
    use: 'Occasionally used during development to cross-check station codes in our line catalogue. Not shown on this site.',
    statement: (
      <>
        Station codes cross-checked against{' '}
        <ExternalLink href="https://www.railwaycodes.org.uk">railwaycodes.org.uk</ExternalLink>.
      </>
    ),
    licence: 'All rights reserved by its owner.',
  },
];

export const BODS_URL = 'https://www.bus-data.dft.gov.uk/';
export const NAPTAN_URL = 'https://www.gov.uk/government/publications/national-public-transport-access-node-schema';
export const TNDS_URL = 'https://www.travelinedata.org.uk/traveline-open-data/traveline-national-dataset/';

/** The sources of each transit network, by network id, credited only while
 * the network is shown. */
export const TRANSIT_DATA_SOURCES: Readonly<Record<string, DataSource>> = {
  metrolink: {
    id: 'metrolink',
    title: 'Manchester Metrolink (Bus Open Data Service and NaPTAN)',
    use: 'Metrolink timetables, disruptions and stop names. Metrolink is a trademark of Transport for Greater Manchester. Distant Signal is not affiliated with TfGM.',
    statement: (
      <>
        Contains public sector information licensed under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>. Timetables and disruptions:{' '}
        <ExternalLink href={BODS_URL}>Bus Open Data Service</ExternalLink> (Department for Transport). Stops:{' '}
        <ExternalLink href={NAPTAN_URL}>NaPTAN</ExternalLink> (Department for Transport).
      </>
    ),
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  net: {
    id: 'net',
    title: 'Nottingham Express Transit (Traveline National Dataset and NaPTAN)',
    use: 'Nottingham Express Transit timetables and stop names. Distant Signal is not affiliated with Nottingham Express Transit.',
    statement: (
      <>
        Contains public sector information licensed under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>. Timetables:{' '}
        <ExternalLink href={TNDS_URL}>Traveline National Dataset</ExternalLink> (Traveline Information Ltd). Stops:{' '}
        <ExternalLink href={NAPTAN_URL}>NaPTAN</ExternalLink> (Department for Transport).
      </>
    ),
    licence: <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>,
  },
  // The TfL network (the TfL transit design §12): TfL's own credit,
  // "Powered by TfL Open Data", is always shown above (once: the e2e test
  // finds it by its text); this adds its timetables and NaPTAN's stops.
  tfl: {
    id: 'tfl-timetables',
    title: 'TfL timetables (Underground, DLR and London Trams)',
    use: 'Scheduled Underground, DLR and London Trams times, and their stop names.',
    statement: (
      <>
        Timetables: Transport for London&apos;s journey planner timetables. Stops:{' '}
        <ExternalLink href={NAPTAN_URL}>NaPTAN</ExternalLink> (Department for Transport), under the{' '}
        <ExternalLink href={OGL_V3_URL}>Open Government Licence v3.0</ExternalLink>.
      </>
    ),
    licence: (
      <>
        <ExternalLink href={TFL_TERMS_URL}>TfL transport data service terms</ExternalLink> (based on the Open Government
        Licence v2.0).
      </>
    ),
  },
};

/** Full content of `/attribution`. `transitNetworks` are the ids of the
 * tram networks shown, whose sources are added. */
export function OpenDataAttributionDetails({ transitNetworks = [] }: { transitNetworks?: readonly string[] }) {
  const transit = transitNetworks.flatMap((id) => {
    const source = TRANSIT_DATA_SOURCES[id];
    return source ? [source] : [];
  });
  return (
    <Stack gap="lg">
      <Text>
        Distant Signal is built on open data. Each source below is credited with the wording its licence requires.
      </Text>
      {[...DATA_SOURCES, ...transit].map((source) => (
        <Stack key={source.id} gap={4} component="section" aria-labelledby={`source-${source.id}`}>
          <SectionTitle id={`source-${source.id}`}>{source.title}</SectionTitle>
          <Text size="sm">{source.use}</Text>
          <Text size="sm" fw={500} data-attribution-statement>
            {source.statement}
          </Text>
          <Text size="sm" c="dimmed">
            Licence: {source.licence}
          </Text>
        </Stack>
      ))}
      <Stack gap={4} component="section" aria-labelledby="source-disclaimer">
        <SectionTitle id="source-disclaimer">Not an official service</SectionTitle>
        <Text size="sm">{NON_AFFILIATION_STATEMENT}</Text>
        <List size="sm">
          <ListItem>No data provider&apos;s logo or brand is used.</ListItem>
          <ListItem>
            Data is provided &quot;as is&quot; and may be late, incomplete or wrong. Check with the train operator
            before travelling.
          </ListItem>
        </List>
      </Stack>
    </Stack>
  );
}
