import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { SessionControls } from './SessionControls';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(''),
}));

const END_SESSION_URL = 'https://sso.example.invalid/application/o/ds/end-session/';
const assign = vi.fn();

function endSessionResponse(url: unknown = END_SESSION_URL) {
  return new Response(JSON.stringify({ endSessionUrl: url }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function seedBrowserAccountData() {
  sessionStorage.setItem('ds-mcp-oauth:tokens', '{"access_token":"t"}');
  sessionStorage.setItem('ds-mcp-oauth:client-information', '{}');
  sessionStorage.setItem('ds-anthropic-api-key', 'sk-ant-x');
  localStorage.setItem('mantine-color-scheme-value', 'dark');
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('location', { assign });
  assign.mockClear();
  refresh.mockClear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SessionControls, other sessions', () => {
  it('is a labelled section with a short explanation of what the button does', () => {
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere={false} />);
    const region = screen.getByRole('region', { name: 'Logging out of other devices' });
    expect(region).toHaveTextContent(/You stay logged in here/);
    expect(screen.getByRole('button', { name: 'Log out other sessions' })).toBeInTheDocument();
  });

  it('posts to /api/auth/sessions/revoke-others, clears browser account data and refreshes', async () => {
    seedBrowserAccountData();
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Log out other sessions' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/auth/sessions/revoke-others', { method: 'POST' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBeNull();
    expect(sessionStorage.getItem('ds-anthropic-api-key')).toBeNull();
    expect(localStorage.getItem('mantine-color-scheme-value')).toBe('dark');
  });

  it('shows an error, and keeps the browser data, when it fails', async () => {
    seedBrowserAccountData();
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Log out other sessions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't log out other sessions. Try again.");
    expect(refresh).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).not.toBeNull();
  });
});

describe('SessionControls, personal API tokens', () => {
  it('offers no token action while personal API tokens are off', () => {
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere={false} />);
    expect(screen.queryByRole('button', { name: 'Revoke all API tokens' })).not.toBeInTheDocument();
  });

  it('revokes every token after a confirmation', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    renderWithMantine(<SessionControls canRevokeTokens canLogOutEverywhere={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all API tokens' }));
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm revoke all API tokens' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/account/personal-tokens', { method: 'DELETE' }));
  });
});

describe('SessionControls, log out everywhere', () => {
  async function openConfirmation() {
    fireEvent.click(screen.getByRole('button', { name: 'Log out everywhere' }));
    return screen.findByRole('button', { name: 'Confirm log out everywhere' });
  }

  it('is hidden unless the session says the api offers it', () => {
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere={false} />);
    expect(screen.queryByRole('button', { name: 'Log out everywhere' })).not.toBeInTheDocument();
  });

  it('asks first, and cancelling sends nothing', async () => {
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere />);
    await openConfirmation();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByText(/ends the login session on this browser\. Apps you connected/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Confirm log out everywhere' })).toBeNull());
    expect(fetch).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('on success clears the browser account data and navigates to the end-session url', async () => {
    seedBrowserAccountData();
    vi.mocked(fetch).mockResolvedValue(endSessionResponse());
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere />);
    fireEvent.click(await openConfirmation());
    await waitFor(() => expect(assign).toHaveBeenCalledWith(END_SESSION_URL));
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout-everywhere', { method: 'POST' });
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['an http url', 'http://sso.example.invalid/end-session/'],
    ['a javascript url', 'javascript:alert(1)'],
    ['a relative url', '/end-session/'],
    ['a url with a password', 'https://user:pw@sso.example.invalid/end-session/'],
    ['a null url', null],
  ])('never navigates to %s: it refreshes into the logged-out state instead', async (_name, url) => {
    seedBrowserAccountData();
    vi.mocked(fetch).mockResolvedValue(endSessionResponse(url));
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere />);
    fireEvent.click(await openConfirmation());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).toBeNull();
  });

  it('shows the failure copy and keeps the browser data when the api refuses', async () => {
    seedBrowserAccountData();
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere />);
    fireEvent.click(await openConfirmation());
    expect(await screen.findByText("Couldn't log out everywhere. Try again.")).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('ds-mcp-oauth:tokens')).not.toBeNull();
  });

  it('shows the failure copy on a network error', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    renderWithMantine(<SessionControls canRevokeTokens={false} canLogOutEverywhere />);
    fireEvent.click(await openConfirmation());
    expect(await screen.findByText("Couldn't log out everywhere. Try again.")).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });
});
