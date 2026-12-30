import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { renderWithMantine } from '@/test/render';
import AccountPage, { generateMetadata } from './page';
import { redirect } from 'next/navigation';
import { getSessionIfKnown } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  getSessionIfKnown: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  // Real Next throws from redirect(), so nothing renders after it.
  redirect: vi.fn(() => {
    throw new Error('NEXT_REDIRECT');
  }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(''),
}));

const query = (params: { return_to?: string | string[]; login?: string }) => ({
  searchParams: Promise.resolve(params),
});
const NO_QUERY = query({});

const LOGGED_OUT = {
  authenticated: false,
  id: null,
  username: null,
  name: null,
  groups: [],
  personalTokensEnabled: false,
  regularJourneyRecurrenceEnabled: false,
  regularJourneyDayOverridesEnabled: false,
  calendarFeedEnabled: false,
  webhooksEnabled: false,
  recentlyDeletedEnabled: false,
  logoutEverywhereEnabled: false,
  analyticsOptIn: false,
};

describe('AccountPage, logged out', () => {
  beforeEach(() => {
    vi.mocked(getSessionIfKnown).mockResolvedValue(LOGGED_OUT);
  });

  it('names the accounts that work, and says what needs one and what does not', async () => {
    renderWithMantine(await AccountPage(NO_QUERY));
    expect(screen.getByRole('heading', { level: 1, name: 'Log in or sign up' })).toBeInTheDocument();
    expect(screen.getByText(/Discord, Google or personal Microsoft account/)).toBeInTheDocument();
    expect(
      screen.getByText('The other option, Staff sign-in, is for our staff and people we have invited.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/A different one starts a separate account/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'With an account' })).toHaveTextContent(/Delay Repay/);
    const without = screen.getByRole('region', { name: 'Without one' });
    expect(within(without).getByRole('link', { name: 'Plan a journey' })).toHaveAttribute('href', '/plan');
  });

  it.each([
    [
      query({ return_to: '/journeys/regular?x=1' }),
      '/api/auth/login?return_to=%2Faccount%3Freturn_to%3D%252Fjourneys%252Fregular%253Fx%253D1',
    ],
    [NO_QUERY, '/api/auth/login?return_to=%2Faccount'],
    [query({ return_to: '//evil.example' }), '/api/auth/login?return_to=%2Faccount'],
  ])('has a button for each way of logging in, with the page to come back to (%#)', async (props, href) => {
    renderWithMantine(await AccountPage(props));
    for (const [name, option] of [
      ['Continue with Discord', 'discord'],
      ['Continue with Google', 'google'],
      ['Continue with Microsoft', 'microsoft'],
      ['Staff sign-in', 'staff'],
    ] as const) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', `${href}&with=${option}`);
    }
  });

  it('says which one this browser used last, when it knows', async () => {
    localStorage.setItem('ds-last-login-option', 'discord');
    renderWithMantine(await AccountPage(NO_QUERY));
    expect(
      screen.getByText(/^You pressed "Continue with Discord" last time\. A different one starts a separate account/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^Use the same one each time/)).toBeNull();
    localStorage.clear();
  });

  it('never remembers Staff sign-in, and forgets the one before it', async () => {
    localStorage.setItem('ds-last-login-option', 'discord');
    sessionStorage.setItem('ds-pressed-login-option', 'google');
    renderWithMantine(await AccountPage(NO_QUERY));
    const staff = screen.getByRole('link', { name: 'Staff sign-in' });
    staff.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(staff);
    expect(localStorage.getItem('ds-last-login-option')).toBeNull();
    expect(sessionStorage.getItem('ds-pressed-login-option')).toBeNull();
  });

  it('says once that a login failed, as an alert, and takes that out of the address', async () => {
    window.history.replaceState(null, '', '/account?return_to=%2Fgroups&login=failed');
    renderWithMantine(await AccountPage(query({ return_to: '/groups', login: 'failed' })));
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't log you in. Try again.");
    // So neither a reload nor a copied link says it again.
    expect(window.location.search).toBe('?return_to=%2Fgroups');
  });

  it('keeps saying it when a refresh renders the page from the cleaned address', async () => {
    const { rerender } = renderWithMantine(await AccountPage(query({ return_to: '/groups', login: 'failed' })));
    rerender(<MantineProvider env="test">{await AccountPage(query({ return_to: '/groups' }))}</MantineProvider>);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't log you in. Try again.");
  });

  it('says nothing of a failed login otherwise', async () => {
    renderWithMantine(await AccountPage(query({ return_to: '/groups' })));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is titled by its heading', async () => {
    expect((await generateMetadata()).title).toBe('Log in or sign up');
    vi.mocked(getSessionIfKnown).mockResolvedValue({ ...LOGGED_OUT, authenticated: true });
    expect((await generateMetadata()).title).toBe('Account & data');
  });
});

describe('AccountPage, when the session check fails', () => {
  beforeEach(() => {
    vi.mocked(getSessionIfKnown).mockResolvedValue(null);
  });

  it('says so and offers to try again, rather than asking for a login or guessing where to go', async () => {
    vi.mocked(redirect).mockClear();
    renderWithMantine(await AccountPage(query({ return_to: '/groups?x=1' })));
    expect(screen.getByText("Couldn't check whether you're logged in. Try again.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute(
      'href',
      '/account?return_to=%2Fgroups%3Fx%3D1',
    );
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: /^Continue with/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
  });

  it.each([false, true])(
    'keeps saying that the login failed once the check works again (logged in: %s)',
    async (authenticated) => {
      const { rerender } = renderWithMantine(await AccountPage(query({ login: 'failed' })));
      expect(screen.getByText("Couldn't log you in. Try again.")).toBeInTheDocument();
      vi.mocked(getSessionIfKnown).mockResolvedValue({ ...LOGGED_OUT, authenticated });
      rerender(<MantineProvider env="test">{await AccountPage(NO_QUERY)}</MantineProvider>);
      expect(screen.queryByText(/Couldn't check/)).toBeNull();
      expect(screen.getByText("Couldn't log you in. Try again.")).toBeInTheDocument();
    },
  );

  it('tries the account page itself again when there is no page to go on to', async () => {
    renderWithMantine(await AccountPage(NO_QUERY));
    expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/account');
    expect((await generateMetadata()).title).toBe('Account & data');
  });
});

describe('AccountPage', () => {
  it('sends a visitor who is already logged in on to return_to, never off the site', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({ ...LOGGED_OUT, authenticated: true });
    await expect(AccountPage(query({ return_to: '/groups' }))).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenCalledWith('/groups');
    vi.mocked(redirect).mockClear();
    renderWithMantine(await AccountPage(query({ return_to: 'https://evil.example' })));
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Account & data' })).toBeInTheDocument();
  });

  it('asks an anonymous visitor to log in and offers no data actions', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({
      authenticated: false,
      id: null,
      username: null,
      name: null,
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage(NO_QUERY));
    expect(screen.getByText(/Log in to download your data/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Download my data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
  });

  it('offers a download link to the export endpoint and the delete flow when logged in', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage(NO_QUERY));
    const link = screen.getByRole('link', { name: 'Download my data' });
    expect(link).toHaveAttribute('href', '/api/account/export');
    expect(link).toHaveAttribute('download');
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeInTheDocument();
  });

  it('states the retention periods, including the 14-day backup window', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage(NO_QUERY));
    expect(screen.getByText(/18 months after the day of travel/)).toBeInTheDocument();
    expect(screen.getByText(/can stay in them for up to 14\s+days/)).toBeInTheDocument();
  });

  it('explains that a different login method starts a separate account', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage(NO_QUERY));
    const region = screen.getByRole('region', { name: 'Logging in another way' });
    expect(region).toHaveTextContent(/separate account with no journeys/);
    expect(region).not.toHaveTextContent(/Google|Microsoft|account settings|link/i);
  });

  it('shows the log out options the menu no longer carries, gated by the session', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: true,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: true,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage(NO_QUERY));
    const region = screen.getByRole('region', { name: 'Logging out of other devices' });
    expect(region).toContainElement(screen.getByRole('button', { name: 'Log out other sessions' }));
    expect(region).toContainElement(screen.getByRole('button', { name: 'Log out everywhere' }));
    expect(region).toContainElement(screen.getByRole('button', { name: 'Revoke all API tokens' }));
  });
});
