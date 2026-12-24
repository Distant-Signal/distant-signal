import { Card, Text } from '@mantine/core';
import { CardTitleLink, ClickableCard } from './ClickableCard';
import { tokens } from '@/lib/theme';
import { severityGroupTextColor, type SeverityGroup } from '@/lib/severity';

/** A count over its label: the /status strip of five severity groups.
 *
 * Below `sm` the five sit two over three in small tiles, a linked one with
 * its label in the link colour; from `sm` up they are five across, with a
 * "View lines" cue. `.statusTile*` in `globals.css` sets both, so the label
 * has no `size` here and the card itself carries no padding.
 *
 * With `href` (a non-zero count) the tile is a `ClickableCard`: the label
 * is the link, stretched over the tile, and `ariaLabel` names where it
 * goes. A zero tile is flat
 * and dimmed: there is nothing to view.
 *
 * `severity` colours a linked tile's count in its group's hue
 * (`severityGroupTextColor`), the same hue as that group's `StatusBadge`,
 * so the strip reads red to green at a glance. The label still names the
 * group, so colour is never the only signal. A zero tile stays dimmed
 * whatever its group: there is nothing there to flag. */
export function StatusTile({
  count,
  label,
  severity,
  href,
  ariaLabel,
}: {
  count: number;
  label: string;
  severity?: SeverityGroup;
  href?: string;
  ariaLabel?: string;
}) {
  const muted = href === undefined;
  const countColor = muted ? 'dimmed' : severity && severityGroupTextColor(severity);
  const body = (
    <div className="statusTile" data-status-tile data-severity={severity}>
      <Text
        size={tokens.statusTile.valueSize}
        fw={tokens.statusTile.valueWeight}
        className="statusTile__count"
        {...(countColor && { c: countColor })}
      >
        {count}
      </Text>
      <Text c="dimmed" className="statusTile__label">
        {href === undefined ? (
          label
        ) : (
          <CardTitleLink href={href} ariaLabel={ariaLabel}>
            {label}
          </CardTitleLink>
        )}
      </Text>
      {!muted && (
        // The link's own name already says where it goes; this is the
        // sighted cue, in link colour.
        <Text size="xs" c="var(--mantine-color-anchor)" className="statusTile__cue" aria-hidden>
          View lines
        </Text>
      )}
    </div>
  );
  if (muted) {
    return (
      <Card {...tokens.card.static} padding={0} h="100%">
        {body}
      </Card>
    );
  }
  return (
    <ClickableCard padding={0} fill>
      {body}
    </ClickableCard>
  );
}
