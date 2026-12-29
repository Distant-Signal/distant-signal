import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { inlineStyle } from '@/test/inlineStyle';
import { renderWithMantine } from '@/test/render';
import { LoginConsentProvider } from './LoginConsentNote';
import { LoginControl } from './LoginControl';

const mockUsePathname = vi.fn();
const mockUseSearchParams = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
}));

// See TextLink.test.tsx's own comment on this mock shape -- surfaces
// `prefetch`, which real next/link never renders as a DOM attribute, so
// this is the only way to assert it landed on the underlying `<Link>`.
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => (
    <a href={href} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

describe('LoginControl (link)', () => {
  it('disables next/link prefetch, so a link on every page costs nothing until it is pressed', () => {
    mockUsePathname.mockReturnValue('/stations');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('data-prefetch', 'false');
  });

  it('appends the current pathname as return_to when there is no query string', () => {
    mockUsePathname.mockReturnValue('/lines/some-line');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/account?return_to=%2Flines%2Fsome-line',
    );
  });

  it('appends pathname + query string, URL-encoded, when a query string is present', () => {
    mockUsePathname.mockReturnValue('/lines/some-line');
    mockUseSearchParams.mockReturnValue(new URLSearchParams('tab=history'));
    renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/account?return_to=%2Flines%2Fsome-line%3Ftab%3Dhistory',
    );
  });

  it('is marked as the current page on the log-in page, and only there', () => {
    mockUsePathname.mockReturnValue('/account');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    const { unmount } = renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('aria-current', 'page');
    unmount();
    mockUsePathname.mockReturnValue('/account/preferences');
    renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).not.toHaveAttribute('aria-current');
  });

  it('passes through the underline prop to TextLink', () => {
    mockUsePathname.mockReturnValue('/');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl underline="always">Log in to pin</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in to pin' })).toHaveAttribute('data-text-link', 'always');
  });

  // AuthStatus's nav-bar use of this component sets `size="sm"` explicitly,
  // matching the size the rest of the chrome's text-link-styled controls use.
  it('passes through the size prop to TextLink', () => {
    mockUsePathname.mockReturnValue('/');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl size="sm">Log in</LoginControl>);
    expect(inlineStyle(screen.getByText('Log in'), '--text-fz')).toBe('var(--mantine-font-size-sm)');
  });

  it('renders the root path correctly', () => {
    mockUsePathname.mockReturnValue('/');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl>Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/account?return_to=%2F');
  });
});

describe('LoginControl (button)', () => {
  it('is a filled button-styled link to the same login href, not a <button> inside an <a>', () => {
    mockUsePathname.mockReturnValue('/groups/join/tok123');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl variant="button">Log in to join Family</LoginControl>);
    const link = screen.getByRole('link', { name: 'Log in to join Family' });
    expect(link).toHaveAttribute('href', '/account?return_to=%2Fgroups%2Fjoin%2Ftok123');
    expect(link).toHaveClass('mantine-Button-root');
    expect(link.querySelector('button')).toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('disables next/link prefetch, like the link variant', () => {
    mockUsePathname.mockReturnValue('/groups');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl variant="button">Log in</LoginControl>);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('data-prefetch', 'false');
  });

  it('is a 44px touch target that can grow with a wrapped label', () => {
    mockUsePathname.mockReturnValue('/groups');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl variant="button">Log in</LoginControl>);
    const { style } = screen.getByRole('link', { name: 'Log in' });
    expect(style.minHeight).toContain('2.75rem');
    expect(style.height).toBe('');
  });

  it('carries an optional title hint, and none when not given', () => {
    mockUsePathname.mockReturnValue('/groups');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(
      <>
        <LoginControl variant="button" title="Log in (needs a Distant Signal account)">
          Log in
        </LoginControl>
        <LoginControl variant="button">Log in again</LoginControl>
      </>,
    );
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'title',
      'Log in (needs a Distant Signal account)',
    );
    expect(screen.getByRole('link', { name: 'Log in again' })).not.toHaveAttribute('title');
  });

  it('keeps the button at its natural width: the wrapper is start-aligned, so a plain parent does not stretch it', () => {
    mockUsePathname.mockReturnValue('/groups');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(<LoginControl variant="button">Log in</LoginControl>);
    const wrapper = screen.getByRole('link', { name: 'Log in' }).parentElement;
    expect(wrapper).toHaveClass('mantine-Stack-root');
    expect(wrapper).toHaveStyle({ '--stack-align': 'flex-start' });
  });

  it('keeps the button start-aligned above the consent note when the legal pages are published', () => {
    mockUsePathname.mockReturnValue('/groups');
    mockUseSearchParams.mockReturnValue(new URLSearchParams(''));
    renderWithMantine(
      <LoginConsentProvider published>
        <LoginControl variant="button">Log in</LoginControl>
      </LoginConsentProvider>,
    );
    const wrapper = screen.getByRole('link', { name: 'Log in' }).parentElement;
    expect(wrapper).toHaveStyle({ '--stack-align': 'flex-start' });
    expect(wrapper).toContainElement(document.querySelector('[data-login-consent]'));
  });
});
