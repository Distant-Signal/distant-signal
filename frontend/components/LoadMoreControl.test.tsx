import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { theme } from '@/lib/theme';
import { renderWithMantine } from '@/test/render';
import { LoadMoreControl } from './LoadMoreControl';

/** What `rerender` needs around it, as `renderWithMantine` puts it. */
const inMantine = (ui: ReactNode) => (
  <MantineProvider theme={theme} env="test">
    {ui}
  </MantineProvider>
);

const END_MESSAGE = "You've reached the end. No more results.";

describe('LoadMoreControl', () => {
  it('renders the button, and no end-of-results copy, while there is another page', () => {
    renderWithMantine(<LoadMoreControl hasMore loading={false} onLoadMore={() => {}} endMessage={END_MESSAGE} />);

    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled();
    expect(screen.queryByText(END_MESSAGE)).not.toBeInTheDocument();
  });

  it('replaces the button with the end-of-results message once there is no next page', () => {
    renderWithMantine(
      <LoadMoreControl hasMore={false} loading={false} onLoadMore={() => {}} endMessage={END_MESSAGE} />,
    );

    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(screen.getByText(END_MESSAGE)).toBeInTheDocument();
  });

  it('keeps the live region mounted, and silent, while there are more pages', () => {
    renderWithMantine(<LoadMoreControl hasMore loading={false} onLoadMore={() => {}} endMessage={END_MESSAGE} />);

    // Present from the start -- a region inserted into the DOM together with
    // its text is announced inconsistently, so the end message has to land in
    // a region that was already there -- but silent while paging continues.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('puts the end-of-results message in that same live region', () => {
    renderWithMantine(
      <LoadMoreControl hasMore={false} loading={false} onLoadMore={() => {}} endMessage={END_MESSAGE} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(END_MESSAGE);
  });

  it('calls onLoadMore when the button is pressed', () => {
    const onLoadMore = vi.fn();
    renderWithMantine(<LoadMoreControl hasMore loading={false} onLoadMore={onLoadMore} endMessage={END_MESSAGE} />);

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('ignores a press while a page is in flight, and keeps the focus', () => {
    const onLoadMore = vi.fn();
    const control = (loading: boolean) => (
      <LoadMoreControl hasMore loading={loading} onLoadMore={onLoadMore} endMessage={END_MESSAGE} />
    );
    const { rerender } = renderWithMantine(control(false));
    const button = screen.getByRole('button', { name: 'Load more' });
    button.focus();
    rerender(inMantine(control(true)));

    fireEvent.click(button);
    expect(onLoadMore).not.toHaveBeenCalled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveFocus();
  });

  it('says what a page brought, and clears it while the next loads so that it is heard again', () => {
    const control = (loading: boolean) => (
      <LoadMoreControl
        hasMore
        loading={loading}
        loadedMessage="20 more incidents loaded."
        onLoadMore={() => {}}
        endMessage={END_MESSAGE}
      />
    );
    const { rerender } = renderWithMantine(control(false));
    expect(screen.getByRole('status')).toHaveTextContent('20 more incidents loaded.');
    rerender(inMantine(control(true)));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    rerender(inMantine(control(false)));
    expect(screen.getByRole('status')).toHaveTextContent('20 more incidents loaded.');
  });

  it('moves the focus to the end message when the last page takes the button away', () => {
    const control = (hasMore: boolean) => (
      <LoadMoreControl hasMore={hasMore} loading={false} onLoadMore={() => {}} endMessage={END_MESSAGE} />
    );
    const { rerender } = renderWithMantine(control(true));
    const button = screen.getByRole('button', { name: 'Load more' });
    button.focus();
    fireEvent.click(button);
    rerender(inMantine(control(false)));
    expect(screen.getByRole('status')).toHaveFocus();
  });

  it('reports a failed page and keeps the button for a retry -- it must NOT read as the end of the list', () => {
    renderWithMantine(
      <LoadMoreControl hasMore loading={false} failed onLoadMore={() => {}} endMessage={END_MESSAGE} />,
    );

    expect(screen.getByRole('status')).toHaveTextContent("Couldn't load more results. Try again.");
    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled();
    expect(screen.queryByText(END_MESSAGE)).not.toBeInTheDocument();
  });

  it('hides the previous failure, and blocks the button, while the retry is in flight', () => {
    renderWithMantine(<LoadMoreControl hasMore loading failed onLoadMore={() => {}} endMessage={END_MESSAGE} />);

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: 'Load more' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('reports the failure rather than claiming the end of the list when there is no cursor left to retry with', () => {
    renderWithMantine(
      <LoadMoreControl hasMore={false} loading={false} failed onLoadMore={() => {}} endMessage={END_MESSAGE} />,
    );

    // No "Try again" -- there is nothing left to retry with -- but the list
    // must still not claim to be complete.
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't load more results.");
    expect(screen.queryByText(/Try again/)).not.toBeInTheDocument();
    expect(screen.queryByText(END_MESSAGE)).not.toBeInTheDocument();
  });
});
