'use client';

import { ActionIcon, Divider, Modal, Stack, Tooltip } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { JourneyGroupSection, useJourneyGroupShares } from './JourneyGroupSection';
import { JourneyLinkSection, useJourneyShareLink } from './JourneyLinkSection';
import { ShareIcon } from './ShareIcon';
import type { JourneyShareLink, LineGroupRef } from '@/lib/types';
import { tokens } from '@/lib/theme';

const LABEL = 'Share this journey';

/** The journey page's one share control, the owner's: a share icon in the
 * same 44px outline gray style as `ShareButton` that opens a popup with the
 * unlisted link (`JourneyLinkSection`) and, for a viewer in at least one
 * group, the groups it is shared with, with Unshare, and sharing into the
 * others (`JourneyGroupSection`).
 *
 * Opening the popup never creates anything: a journey link lets anyone who
 * has it view the journey and expires after 30 days, so the link section
 * offers an explicit "Create link". The link state lives here, above the
 * Modal, so a just-created link (whose token is shown only once) is still
 * there when the popup is reopened. */
export function ShareJourneyControl({
  journeyId,
  shareLink,
  origin,
  sharedWithGroups = [],
}: {
  journeyId: string;
  shareLink: JourneyShareLink | null;
  origin: string;
  /** The groups the journey is already shared with (the owner's view). */
  sharedWithGroups?: LineGroupRef[];
}) {
  const [opened, { open, close }] = useDisclosure(false);
  const link = useJourneyShareLink({ journeyId, shareLink, origin });
  const shares = useJourneyGroupShares({ journeyId, sharedWithGroups });

  return (
    <>
      <Tooltip label="Share this journey (link or group)">
        <ActionIcon
          variant="outline"
          color="gray"
          onClick={open}
          aria-label={LABEL}
          size={tokens.iconButton.pageAction}
        >
          <ShareIcon />
        </ActionIcon>
      </Tooltip>
      <Modal opened={opened} onClose={close} title={LABEL}>
        <Stack gap="md">
          <JourneyLinkSection link={link} />
          {(shares.shared.length > 0 || shares.available.length > 0) && (
            <>
              <Divider />
              <JourneyGroupSection shares={shares} />
            </>
          )}
        </Stack>
      </Modal>
    </>
  );
}
