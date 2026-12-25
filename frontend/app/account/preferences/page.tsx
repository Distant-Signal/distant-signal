import { Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import type { Metadata } from 'next';
import { ConnectedApps } from '@/components/ConnectedApps';
import { getCalendarFeedStatus, getConnectedApps, getPreferences, getSessionOrLoggedOut, getTimeAway } from '@/lib/api';
import { legalPagesVisible } from '@/lib/legal';
import { pageMetadata } from '@/lib/pageMetadata';
import { AccountSettingsLoginPrompt } from './AccountSettingsLoginPrompt';
import { AppearanceSection } from './AppearanceSection';
import { BankHolidaysSection } from './BankHolidaysSection';
import { CalendarFeedSection } from './CalendarFeedSection';
import { ChangeTimeSection } from './ChangeTimeSection';
import { TimeAwaySection } from './TimeAwaySection';
import { ClaudeKeySection } from './ClaudeKeySection';
import { NotificationsSection } from './NotificationsSection';
import { PreferencesSection } from './PreferencesSection';
import { UsageAnalyticsSection } from './UsageAnalyticsSection';

// Session-dependent: never prerender (see app/page.tsx's own comment).
export const revalidate = 0;

export const metadata: Metadata = {
  ...pageMetadata('Preferences', 'Choose a colour theme, turn on notifications and set other options.'),
  robots: { index: false },
};

/** `/account/preferences` (round 2, item 4): the one place for settings
 * that used to be scattered. Reached from the drawer, the account menu, the
 * logged-out bar's gear and the footer (`PREFERENCES_DESTINATION` in
 * `lib/navLinks.ts`).
 *
 * Open to everyone, and never a redirect: a logged-out visitor gets the
 * device-local sections in full and one prompt to log in for the rest.
 *
 * - Device-local, saved in this browser, no account needed:
 *   `AppearanceSection` (colour theme, pride flag).
 * - Either way: `UsageAnalyticsSection` (the usage-counts opt-in,
 *   DS-190), saved to the account when logged in and in this browser
 *   when not.
 * - Account-backed, logged in only: `NotificationsSection`,
 *   `BankHolidaysSection` (whose bank holidays regular journeys skip),
 *   `ChangeTimeSection` (extra minutes to change trains, DS-757),
 *   `TimeAwaySection` (dates none of their regular journeys runs on),
 *   `CalendarFeedSection` (the opt-in calendar link, only while the api
 *   has it on),
 *   `ClaudeKeySection`, then Connected apps (`ConnectedApps`, the apps
 *   that can work with the visitor's journeys; also at
 *   `/account/connected-apps`, docs/connected-apps.md). A logged-out
 *   visitor sees `AccountSettingsLoginPrompt` in their place. A new
 *   account-backed section goes in the logged-in list below and is covered
 *   by that prompt; a new device-local one goes beside `AppearanceSection`.
 *
 * Logging in keeps whatever was chosen while logged out: the account
 * stores no copy of the device-local settings, so there is nothing to
 * merge or overwrite, and logging out leaves them too (they are not in
 * `lib/browserAccountData.ts`'s cleared keys). */
export default async function PreferencesPage() {
  // Degrades rather than throws: a logged-out visitor is a session with
  // `authenticated: false`, never a 401.
  const session = await getSessionOrLoggedOut();
  // Connected apps: fetched here rather than through the async
  // `ConnectedAppsSection`, so this page renders in one pass. A failure
  // drops only that section.
  const connectedApps = session.authenticated ? await getConnectedApps().catch(() => null) : null;
  // The bank holidays choice; a failure drops only that section.
  const preferences = session.authenticated ? await getPreferences().catch(() => null) : null;
  // Time away; a failure drops only that section.
  const timeAway = session.authenticated ? await getTimeAway().catch(() => null) : null;
  // The calendar feed (opt-in, off until the api turns it on); a failure
  // drops only that section.
  const calendarFeed =
    session.authenticated && session.calendarFeedEnabled ? await getCalendarFeedStatus().catch(() => null) : null;

  return (
    <PageColumn width="form" gap="lg">
      <Title order={1}>Preferences</Title>
      <AppearanceSection />
      <UsageAnalyticsSection
        signedIn={session.authenticated}
        accountOptIn={session.analyticsOptIn}
        showPrivacyLink={legalPagesVisible()}
      />
      {session.authenticated ? (
        <>
          <NotificationsSection />
          {preferences && <BankHolidaysSection initial={preferences.bankHolidayDivision} />}
          {preferences && <ChangeTimeSection initial={preferences.changeExtraMinutes ?? 0} />}
          {timeAway && <TimeAwaySection initial={timeAway} />}
          {calendarFeed && <CalendarFeedSection initialActive={calendarFeed.active} />}
          <ClaudeKeySection />
          {connectedApps && (
            <PreferencesSection id="connected-apps-heading" title="Connected apps">
              <ConnectedApps data={connectedApps} headingOrder={3} showTitle={false} landmark={false} />
            </PreferencesSection>
          )}
        </>
      ) : (
        <AccountSettingsLoginPrompt />
      )}
    </PageColumn>
  );
}
