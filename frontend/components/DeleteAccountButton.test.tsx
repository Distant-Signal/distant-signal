import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { LAST_LOGIN_OPTION_KEY } from '@/lib/lastLoginOption';
import { DeleteAccountButton, DELETE_ACCOUNT_CONFIRMATION } from './DeleteAccountButton';

const pushMock = vi.fn();
const refreshMock = vi.fn();
let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(search),
}));

async function openAndType(text: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
  const input = await screen.findByLabelText(`Type "${DELETE_ACCOUNT_CONFIRMATION}" to confirm`);
  fireEvent.change(input, { target: { value: text } });
}

function confirmButton() {
  return screen.getByRole('button', { name: 'Confirm delete my account permanently' });
}

describe('DeleteAccountButton', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    pushMock.mockClear();
    refreshMock.mockClear();
    search = '';
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('explains what is deleted, what happens to groups, and the 14-day backup retention before anything is sent', async () => {
    renderWithMantine(<DeleteAccountButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(await screen.findByText(/tracked trains, tickets, journeys and regular journeys/)).toBeInTheDocument();
    expect(screen.getByText(/Groups carry on for their other members/)).toBeInTheDocument();
    expect(screen.getByText(/your data can stay in them for up to 14 days/)).toBeInTheDocument();
    expect(screen.getByText(/login account/)).toBeInTheDocument();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('keeps the delete button disabled until the confirmation phrase is typed', async () => {
    renderWithMantine(<DeleteAccountButton />);
    await openAndType('delete');
    expect(confirmButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(`Type "${DELETE_ACCOUNT_CONFIRMATION}" to confirm`), {
      target: { value: '  Delete My Account ' },
    });
    expect(confirmButton()).toBeEnabled();
  });

  it('sends DELETE /api/account with the confirmation body, clears browser-only data and leaves the page', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    sessionStorage.setItem('ds-anthropic-api-key', 'sk-test');
    sessionStorage.setItem('ds-mcp-oauth:tokens', '{}');
    localStorage.setItem('ds-color-scheme', 'dark');
    localStorage.setItem('ds-last-login-option', 'discord');

    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/account/deleted'));
    expect(localStorage.getItem('ds-last-login-option')).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: DELETE_ACCOUNT_CONFIRMATION }),
    });
    expect(sessionStorage.getItem('ds-anthropic-api-key')).toBeNull();
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBeNull();
    expect(localStorage.getItem('ds-color-scheme')).toBe('dark');
  });

  it("shows the backend's error and stays put when deletion fails", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('account deletion failed', { status: 500 }));

    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());

    expect(await screen.findByText("Couldn't delete your account. Try again.")).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('asks the visitor to log in again on a 401', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('no session', { status: 401 }));

    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());

    expect(await screen.findByText(/session has expired/)).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('shows a "Confirm it\'s you" step on recent_login_required, linking to a forced re-login that returns here', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'recent_login_required', message: 'x' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());

    const link = await screen.findByRole('link', { name: "Confirm it's you" });
    expect(link).toHaveAttribute('href', '/api/auth/login?reauth=1&return_to=%2Faccount');
    expect(screen.getByRole('alert')).toHaveTextContent(/log in again before deleting your account/);
    expect(screen.queryByText(/Couldn't delete/)).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('leaves an earlier failed login out of the page to come back to', async () => {
    search = 'login=failed&x=1';
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'recent_login_required', message: 'x' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('link', { name: "Confirm it's you" })).toHaveAttribute(
      'href',
      '/api/auth/login?reauth=1&return_to=%2Faccount%3Fx%3D1',
    );
  });

  // The api takes both, but this is a check of who someone is, not a choice of
  // how to log in, and a remembered option may not be this account's.
  it('never names a log-in option when it asks for a new login, even one this browser remembers', async () => {
    window.localStorage.setItem(LAST_LOGIN_OPTION_KEY, 'discord');
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'recent_login_required', message: 'x' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());
    const link = await screen.findByRole('link', { name: "Confirm it's you" });
    const query = new URL(link.getAttribute('href') ?? '', 'http://site.invalid').searchParams;
    expect(query.get('reauth')).toBe('1');
    expect(query.has('with')).toBe(false);
  });

  it('treats any other 403 as an ordinary failure', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('cross-site request rejected', { status: 403 }));

    renderWithMantine(<DeleteAccountButton />);
    await openAndType(DELETE_ACCOUNT_CONFIRMATION);
    fireEvent.click(confirmButton());

    expect(await screen.findByText(/cross-site request rejected/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: "Confirm it's you" })).not.toBeInTheDocument();
  });
});
