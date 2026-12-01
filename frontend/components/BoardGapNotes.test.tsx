import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { BoardGapNotes } from './BoardGapNotes';
import { parseBoardGaps } from '@/lib/departurePicker';

const wrap = (ui: React.ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

describe('BoardGapNotes', () => {
  it('shows nothing without gaps', () => {
    const { container } = wrap(<BoardGapNotes gaps={undefined} />);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(screen.queryByText(/incomplete/)).toBeNull();
  });

  it('shows the truncated note alone', () => {
    wrap(<BoardGapNotes gaps={{ truncatedTo: 10 }} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'This list may be incomplete. We could only load the first 10 trains.',
    );
    expect(screen.queryByText(/refresh/)).toBeNull();
  });

  it('shows the failing note alone, in UK time', () => {
    wrap(<BoardGapNotes gaps={{ failingSince: '2026-07-01T11:05:00Z', polledAt: '2026-07-01T11:00:00Z' }} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      "We couldn't refresh this board since 12:05. Showing the last update from 12:00.",
    );
    expect(screen.queryByText(/incomplete/)).toBeNull();
  });

  it('omits the last-update sentence without a poll time', () => {
    wrap(<BoardGapNotes gaps={{ failingSince: '2026-07-01T11:05:00Z' }} />);
    expect(screen.getByRole('status')).toHaveTextContent("We couldn't refresh this board since 12:05.");
    expect(screen.queryByText(/Showing the last update/)).toBeNull();
  });

  it('shows both together', () => {
    wrap(
      <BoardGapNotes
        gaps={{ truncatedTo: 5, failingSince: '2026-07-01T11:05:00Z', polledAt: '2026-07-01T11:00:00Z' }}
      />,
    );
    expect(screen.getByText(/first 5 trains/)).toBeInTheDocument();
    expect(screen.getByText(/couldn't refresh this board since 12:05/)).toBeInTheDocument();
  });
});

describe('parseBoardGaps', () => {
  const h = (o: Record<string, string>) => new Headers(o);

  it('reads the truncation and failure headers', () => {
    expect(
      parseBoardGaps(
        h({
          'X-Truncated-To': '10',
          'X-Fetch-Failing-Since': '2026-07-01T11:05:00Z',
          'X-Generated-At': '2026-07-01T11:00:00Z',
          'X-Fetch-Failure-Reason': 'some_new_word',
          'X-Fetch-Failure-Count': '3',
        }),
      ),
    ).toEqual({ truncatedTo: 10, failingSince: '2026-07-01T11:05:00Z', polledAt: '2026-07-01T11:00:00Z' });
  });

  it('returns undefined when no gap header is set, or headers are missing', () => {
    expect(parseBoardGaps(h({ 'X-Generated-At': '2026-07-01T11:00:00Z' }))).toBeUndefined();
    expect(parseBoardGaps(undefined)).toBeUndefined();
  });

  it('ignores malformed values', () => {
    expect(parseBoardGaps(h({ 'X-Truncated-To': 'lots', 'X-Fetch-Failing-Since': 'yesterday' }))).toBeUndefined();
    expect(parseBoardGaps(h({ 'X-Truncated-To': '0' }))).toBeUndefined();
  });
});
