import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { FinishLoggingOut } from './FinishLoggingOut';

const URL_AT_LOGIN_SERVICE = 'https://sso.example.invalid/log-out/';
const replace = vi.fn();

function answer(loginServiceReachable: boolean) {
  return Response.json({ loginServiceLogoutUrl: URL_AT_LOGIN_SERVICE, loginServiceReachable });
}

beforeEach(() => {
  replace.mockClear();
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('location', { replace });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FinishLoggingOut', () => {
  it('says what is over, what is not, and what to do on a shared computer', () => {
    renderWithMantine(<FinishLoggingOut loggedOut />);
    expect(screen.getByText(/logged out of Distant Signal, but we couldn't reach our login service/)).toBeVisible();
    expect(screen.getByText(/try again, or delete this browser's cookies/)).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says so when the login service still does not answer, then goes there once it does', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(answer(false)).mockResolvedValueOnce(answer(true));
    renderWithMantine(<FinishLoggingOut loggedOut />);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText("Couldn't reach our login service. Try again.")).toBeVisible();
    expect(replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith(URL_AT_LOGIN_SERVICE));
    expect(screen.queryByText("Couldn't reach our login service. Try again.")).not.toBeInTheDocument();
  });

  it.each([
    ['our own request fails', () => Promise.reject(new TypeError('Failed to fetch')), 'Try again.'],
    ['our api refuses', () => Promise.resolve(new Response(null, { status: 503 })), 'Try again.'],
    [
      'there were too many requests',
      () => Promise.resolve(new Response(null, { status: 429 })),
      'Too many requests. Wait a minute and try again.',
    ],
  ])('leaves the login service out of it when %s', async (_name, answer, nextStep) => {
    vi.mocked(fetch).mockImplementation(answer);
    renderWithMantine(<FinishLoggingOut loggedOut />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(`Couldn't finish logging out. ${nextStep}`)).toBeVisible();
    expect(screen.queryByText(/Couldn't reach our login service/)).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it('claims nothing when it is not known whether the session is over', () => {
    renderWithMantine(<FinishLoggingOut loggedOut={false} />);
    expect(screen.getByText("We couldn't check that you're logged out")).toBeVisible();
    expect(screen.queryByText(/This browser is logged out/)).not.toBeInTheDocument();
  });

  it('drops the warning when there is nothing to do at the login service', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    renderWithMantine(<FinishLoggingOut loggedOut />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/logged-out'));
  });
});
