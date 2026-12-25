import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { getSessionOrLoggedOut } from '@/lib/api';
import type { SessionInfo } from '@/lib/types';
import NewCustomLinePage from './page';

// CustomLineForm calls useRouter() from next/navigation unconditionally
// at the top of its component body -- throws outside a real Next.js App
// Router tree. Same workaround CustomLineForm.test.tsx's own top-of-file
// mock uses; usePathname/useSearchParams are included too since a real
// 401 on this page would mount LoginControl, which needs them, even though
// no test below exercises that path (CustomLineForm.test.tsx already
// covers 401 handling directly).
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/lines/new',
  useSearchParams: () => new URLSearchParams(''),
}));

vi.mock('@/lib/api', () => ({ getSessionOrLoggedOut: vi.fn(async () => ({ authenticated: false })) }));

describe('NewCustomLinePage', () => {
  it('renders the "New custom line" heading and mounts CustomLineForm in create mode with cancelHref="/lines"', async () => {
    renderWithMantine(await NewCustomLinePage());

    expect(screen.getByRole('heading', { name: 'New custom line', level: 1 })).toBeInTheDocument();
    // Create mode, not edit: the Name field is present and the submit button reads "Create line".
    // `exact: false`: `withAsterisk` makes the label's text "Name *", not a bare "Name".
    expect(screen.getByLabelText('Name', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create line' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/lines');
  });

  it('hints that creating a line needs an account, to a logged-out visitor only', async () => {
    const { unmount } = renderWithMantine(await NewCustomLinePage());
    expect(screen.getByText(/needs a Distant Signal account/)).toBeInTheDocument();
    unmount();

    vi.mocked(getSessionOrLoggedOut).mockResolvedValueOnce({ authenticated: true } as SessionInfo);
    renderWithMantine(await NewCustomLinePage());
    expect(screen.queryByText(/needs a Distant Signal account/)).not.toBeInTheDocument();
  });
});
