'use client';

import { useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Group, Loader, Menu, VisuallyHidden } from '@mantine/core';
import { AddJourneyLegButton } from './AddJourneyLegButton';
import type { ConfirmActionButtonHandle } from './ConfirmActionButton';
import { DeleteJourneyButton } from './DeleteJourneyButton';
import { DownloadCalendarButton } from './DownloadCalendarButton';
import { KebabIcon } from './KebabIcon';
import { MoveJourneyButton } from './MoveJourneyButton';
import { SaveAsTemplateButton } from './SaveAsTemplateButton';
import { TrackJourneyAgainButton } from './TrackJourneyAgainButton';
import {
  journeyCanAddLeg,
  journeyFirstLegStart,
  journeyPriorArrival,
  journeyPriorDestination,
  journeyPriorDestinationCrs,
  journeyPriorDestinationName,
} from '@/lib/journeyLegChaining';
import { canPlanAgain, hasTrainLeg, repeatActionName } from '@/lib/journeyRepeat';
import { tokens } from '@/lib/theme';
import { trackAgainHref } from '@/lib/trackAgainPrefill';
import { isUntrackedLeg } from '@/lib/untrackedLeg';
import type { JourneyDetail } from '@/lib/types';

/** The owner's actions on a journey, in one menu beside its name, so that
 * the journey's status comes before them on a phone.
 *
 * Each action's own component renders outside the menu with no button of
 * its own, and the item opens it through a ref: a dialog inside the dropdown
 * goes when the menu closes (see `TrackedTrainRowMenu`). */
export function JourneyActionsMenu({
  journey,
  calendarDownload,
  canMove,
  viaShareLink,
  children,
}: {
  journey: JourneyDetail;
  /** The api's calendar feed is on. */
  calendarDownload: boolean;
  /** Not started, and its route can be planned again. */
  canMove: boolean;
  viaShareLink: boolean;
  /** Buttons to keep on the menu's row, ahead of it. */
  children?: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  const kebabRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<ConfirmActionButtonHandle>(null);
  const insertRef = useRef<ConfirmActionButtonHandle>(null);
  const calendarRef = useRef<ConfirmActionButtonHandle>(null);
  const regularRef = useRef<ConfirmActionButtonHandle>(null);
  const moveRef = useRef<ConfirmActionButtonHandle>(null);
  const againRef = useRef<ConfirmActionButtonHandle>(null);
  const deleteRef = useRef<ConfirmActionButtonHandle>(null);

  // An item's work outlasts the menu, so the kebab shows it.
  const [findingStation, setFindingStation] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const busy = findingStation || downloading;

  const id = journey.publicId;
  // Hidden until the last leg is matched: while it still needs a train there
  // is nothing to chain a new leg onto.
  const canAddLeg = journeyCanAddLeg(journey);
  // Insert before the first leg (spec 2026-10-20 §2.3): a Tube ride or walk
  // to the station, added after the trains.
  const firstLegStart = journeyFirstLegStart(journey);
  // A regular journey is made from the train legs; the api refuses one with
  // none.
  const canMakeRegular = journey.legs.some((leg) => !isUntrackedLeg(leg));
  const canTrackAgain = (!viaShareLink && canPlanAgain(journey)) || trackAgainHref(journey) !== null;

  /** The item goes as the menu closes, so focus moves to the kebab first:
   * that is where a dialog gives it back. */
  function openFromMenu(open: () => void) {
    kebabRef.current?.focus();
    open();
  }

  /** The dialog opens as the lookup ends. The menu may have been opened again
   * meanwhile, and would stay open under it; focus goes to the kebab for the
   * dialog to give back, as in `openFromMenu`. */
  function handleStationLookup(finding: boolean) {
    setFindingStation(finding);
    if (finding) return;
    kebabRef.current?.focus();
    setOpened(false);
  }

  return (
    <>
      <Group gap="sm" wrap="nowrap">
        {children}
        <Menu
          opened={opened}
          onChange={setOpened}
          position="bottom-end"
          withinPortal
          // As in `TrackedTrainRowMenu`: axe rejects Mantine's placeholder
          // inside `role="menu"`, and items in the tab order don't need it.
          menuItemTabIndex={0}
          withInitialFocusPlaceholder={false}
        >
          <Menu.Target>
            <ActionIcon
              ref={kebabRef}
              variant="outline"
              color="gray"
              size={tokens.iconButton.pageAction}
              aria-label="More actions for this journey"
              aria-busy={busy || undefined}
            >
              {/* Not `loading`: that disables the button, and focus is on it. */}
              {busy ? <Loader size="xs" aria-hidden="true" /> : <KebabIcon />}
            </ActionIcon>
          </Menu.Target>
          {/* Large text would make the longest item wider than a phone. */}
          <Menu.Dropdown maw="calc(100vw - 16px)">
            {canAddLeg && <Menu.Item onClick={() => openFromMenu(() => addRef.current?.open())}>Add a leg</Menu.Item>}
            {firstLegStart && (
              <Menu.Item onClick={() => openFromMenu(() => insertRef.current?.open())}>
                Add a leg at the start
              </Menu.Item>
            )}
            {canMove && (
              <Menu.Item onClick={() => openFromMenu(() => moveRef.current?.open())}>Move this journey</Menu.Item>
            )}
            {canTrackAgain && (
              <Menu.Item onClick={() => openFromMenu(() => againRef.current?.open())}>
                {repeatActionName(hasTrainLeg(journey.legs))}
              </Menu.Item>
            )}
            {canMakeRegular && (
              <Menu.Item onClick={() => openFromMenu(() => regularRef.current?.open())}>
                Make this a regular journey
              </Menu.Item>
            )}
            {calendarDownload && (
              <Menu.Item onClick={() => openFromMenu(() => calendarRef.current?.open())}>
                Download calendar file
              </Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item color="var(--ds-menu-danger-text)" onClick={() => openFromMenu(() => deleteRef.current?.open())}>
              Delete journey
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
        <VisuallyHidden role="status">
          {findingStation ? 'Finding the station' : downloading ? 'Downloading the calendar file' : ''}
        </VisuallyHidden>
      </Group>
      {canAddLeg && (
        <AddJourneyLegButton
          ref={addRef}
          hideTrigger
          onBusyChange={handleStationLookup}
          journeyId={id}
          priorDestinationCrs={journeyPriorDestinationCrs(journey)}
          priorStopId={journeyPriorDestination(journey)?.stopId ?? null}
          priorArrival={journeyPriorArrival(journey)}
          priorPlaceName={journeyPriorDestinationName(journey)}
        />
      )}
      {firstLegStart && (
        <AddJourneyLegButton
          ref={insertRef}
          hideTrigger
          onBusyChange={handleStationLookup}
          journeyId={id}
          priorDestinationCrs={null}
          beforeLegId={firstLegStart.legRef}
          nextLegStart={firstLegStart}
        />
      )}
      {/* Whatever `canMove` says: a refresh after a move can end it with the
          dialog still open. */}
      <MoveJourneyButton ref={moveRef} hideTrigger journeyId={id} legs={journey.legs} />
      <TrackJourneyAgainButton ref={againRef} hideTrigger journey={journey} viaShareLink={viaShareLink} />
      {canMakeRegular && <SaveAsTemplateButton ref={regularRef} hideTrigger journeyId={id} legs={journey.legs} />}
      {calendarDownload && (
        <DownloadCalendarButton ref={calendarRef} hideTrigger onBusyChange={setDownloading} journeyId={id} />
      )}
      <DeleteJourneyButton ref={deleteRef} hideTrigger journeyId={id} />
    </>
  );
}
