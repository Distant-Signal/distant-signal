import { Alert, Stack, Text } from '@mantine/core';
import { provisionalFollowUp } from '@/lib/reliabilityDigest';

/** The one notice at the top of the Journeys page's Past list when any
 * recent journey may qualify for Delay Repay or has a provisional estimate
 * (labelled apart from the confirmed count, never mixed into it). Each
 * such row carries a "May qualify for Delay Repay" or "Provisional Delay
 * Repay estimate" badge. A static note, not an alert. */
export function DelayRepayNotice({ count, provisionalCount = 0 }: { count: number; provisionalCount?: number }) {
  if (count === 0 && provisionalCount === 0) return null;
  const openIt = `Open ${count + provisionalCount === 1 ? 'it' : 'each one'} to see the estimate and the operator's claim page.`;
  const provisional =
    provisionalCount === 1
      ? '1 recent journey has a provisional estimate'
      : `${provisionalCount} recent journeys have provisional estimates`;
  const title =
    count === 0
      ? provisionalCount === 1
        ? '1 recent journey has a provisional Delay Repay estimate'
        : `${provisionalCount} recent journeys have provisional Delay Repay estimates`
      : count === 1
        ? '1 recent journey may qualify for Delay Repay'
        : `${count} recent journeys may qualify for Delay Repay`;
  return (
    <Alert color="grape" variant="light" role="note" title={title} data-testid="delay-repay-notice">
      <Stack gap="xs">
        {count > 0 && (
          <Text size="sm">
            {openIt} It&apos;s a rough estimate: your ticket and the operator decide, and Distant Signal never claims
            for you.
          </Text>
        )}
        {provisionalCount > 0 && (
          <Text size="sm" data-testid="delay-repay-provisional-note">
            {count > 0 ? `Also ${provisional}. ` : `${openIt} `}
            {provisionalFollowUp(provisionalCount, count > 0)}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
