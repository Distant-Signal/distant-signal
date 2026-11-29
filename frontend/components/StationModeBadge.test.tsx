import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { StationModeBadge, stationModeLabel } from './StationModeBadge';

describe('StationModeBadge', () => {
  it.each([
    ['metro', 'Metro'],
    ['underground', 'Underground'],
    ['bus', 'Bus'],
  ] as const)('labels %s as %s', (mode, label) => {
    renderWithMantine(<StationModeBadge mode={mode} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each([[undefined], [null], ['rail']] as const)('renders nothing for %s', (mode) => {
    const { container } = renderWithMantine(<StationModeBadge mode={mode} />);
    expect(container.querySelector('[data-state-badge]')).toBeNull();
    expect(stationModeLabel(mode)).toBeUndefined();
  });
});
