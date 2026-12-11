import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { LiveDataNote } from './LiveDataNote';
import { liveDataNote } from '@/lib/liveDataNote';

const wrap = (ui: React.ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

describe('liveDataNote', () => {
  it('is null when the live times are available, or the api does not say', () => {
    expect(liveDataNote(undefined)).toBeNull();
    expect(liveDataNote({})).toBeNull();
    expect(liveDataNote({ liveDataAvailable: true, liveDataAsOf: '2026-07-01T11:00:00Z' })).toBeNull();
  });

  it('is a note when they are not, with the last update when given', () => {
    expect(liveDataNote({ liveDataAvailable: false })).toEqual({ asOf: undefined });
    expect(liveDataNote({ liveDataAvailable: false, liveDataAsOf: null })).toEqual({ asOf: undefined });
    expect(liveDataNote({ liveDataAvailable: false, liveDataAsOf: '2026-07-01T11:00:00Z' })).toEqual({
      asOf: '2026-07-01T11:00:00Z',
    });
  });
});

describe('LiveDataNote', () => {
  it('shows nothing without a note', () => {
    const { container } = wrap(<LiveDataNote note={null} />);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('says live times are unavailable', () => {
    wrap(<LiveDataNote note={{ asOf: undefined }} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Live times are unavailable right now. Showing the timetable.',
    );
    expect(screen.queryByText(/Last live update/)).toBeNull();
  });

  it('adds the last live update in UK time', () => {
    wrap(<LiveDataNote note={{ asOf: '2026-07-01T11:05:00Z' }} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Live times are unavailable right now. Showing the timetable. Last live update 12:05.',
    );
  });
});
