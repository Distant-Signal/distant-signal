import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DelayRepayNotice } from './DelayRepayNotice';

describe('DelayRepayNotice', () => {
  it('renders nothing when no journey may qualify', () => {
    renderWithMantine(<DelayRepayNotice count={0} />);
    expect(screen.queryByTestId('delay-repay-notice')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('one journey: singular title and "Open it", as a note rather than an alert', () => {
    renderWithMantine(<DelayRepayNotice count={1} />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('1 recent journey may qualify for Delay Repay');
    expect(note).toHaveTextContent("Open it to see the estimate and the operator's claim page.");
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('several journeys: plural title and "Open each one"', () => {
    renderWithMantine(<DelayRepayNotice count={3} />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('3 recent journeys may qualify for Delay Repay');
    expect(note).toHaveTextContent('Open each one to see the estimate');
  });

  it('keeps the hedge: a rough estimate, never a claim made for the traveller, and nothing to dismiss', () => {
    renderWithMantine(<DelayRepayNotice count={2} />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent(
      "It's a rough estimate: your ticket and the operator decide, and Distant Signal never claims for you.",
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('names provisional estimates in words, apart from the confirmed count', () => {
    renderWithMantine(<DelayRepayNotice count={2} provisionalCount={1} />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('2 recent journeys may qualify for Delay Repay');
    // The claim-page pointer covers the provisional journey too.
    expect(note).toHaveTextContent("Open each one to see the estimate and the operator's claim page.");
    expect(screen.getByTestId('delay-repay-provisional-note')).toHaveTextContent(
      "Also 1 recent journey has a provisional estimate. It may change once the train's arrival is confirmed, and it's not in the may-qualify count until then.",
    );
  });

  it('one confirmed and one provisional journey: "each one", as there are two to open', () => {
    renderWithMantine(<DelayRepayNotice count={1} provisionalCount={1} />);
    expect(screen.getByRole('note')).toHaveTextContent('Open each one to see the estimate');
  });

  it('shows a provisional-only notice with no qualify claim', () => {
    renderWithMantine(<DelayRepayNotice count={0} provisionalCount={2} />);
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('2 recent journeys have provisional Delay Repay estimates');
    expect(note).not.toHaveTextContent('may qualify');
    expect(note).toHaveTextContent("Open each one to see the estimate and the operator's claim page.");
    expect(note).toHaveTextContent("They may change once the trains' arrivals are confirmed.");
  });
});
