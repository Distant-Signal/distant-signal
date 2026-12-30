import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { getSessionIfKnown } from '@/lib/api';
import type { SessionInfo } from '@/lib/types';
import { renderWithMantine } from '@/test/render';
import LoggedOutPage from './page';

vi.mock('@/lib/api', () => ({ getSessionIfKnown: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect ${url}`);
  },
}));

async function show(loginService?: string | string[]) {
  renderWithMantine(await LoggedOutPage({ searchParams: Promise.resolve({ 'login-service': loginService }) }));
}

beforeEach(() => {
  vi.mocked(getSessionIfKnown).mockResolvedValue({ authenticated: false } as SessionInfo);
});

describe('LoggedOutPage', () => {
  it('says that the login service has forgotten this browser, and what stays as it was', async () => {
    await show('ended');
    expect(screen.getByRole('heading', { level: 1, name: "You're logged out" })).toBeInTheDocument();
    expect(screen.getByText(/logged out of Distant Signal and of our login service/)).toHaveTextContent(
      'Your other devices stay logged in, and apps you connected stay connected.',
    );
    expect(screen.getByText(/On a shared computer, log out of Discord, Google or Microsoft/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in again' })).toHaveAttribute('href', '/account');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('warns, and offers to try again, when the login service did not answer', async () => {
    await show('unreachable');
    expect(screen.getByRole('heading', { level: 1, name: "You're logged out" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(/and of our login service/)).not.toBeInTheDocument();
  });

  it.each([[undefined], ['something-else'], [['ended', 'unreachable']]])(
    'claims nothing about the login service for %j',
    async (value) => {
      await show(value);
      expect(screen.getByText(/This browser is logged out of Distant Signal\./)).toBeInTheDocument();
      expect(screen.queryByText(/our login service/)).not.toBeInTheDocument();
    },
  );

  it('still shows when the session check fails', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue(null);
    await show('ended');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });

  it("doesn't say that the session is over when that can't be checked after a failed log-out", async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue(null);
    await show('unreachable');
    expect(screen.getByRole('heading', { level: 1, name: 'You may still be logged in' })).toBeInTheDocument();
    expect(screen.queryByText(/This browser is logged out/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('sends someone who is logged in to the home page', async () => {
    vi.mocked(getSessionIfKnown).mockResolvedValue({ authenticated: true } as SessionInfo);
    await expect(show('ended')).rejects.toThrow('redirect /');
  });
});
