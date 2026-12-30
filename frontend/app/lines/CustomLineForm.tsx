'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  Alert,
  TextInput,
  TagsInput,
  Button,
  Stack,
  Group,
  Badge,
  CloseButton,
  Text,
  Collapse,
  Pill,
} from '@mantine/core';
import { searchStations, searchTocs } from '@/lib/suggestions';
import { useSuggestions } from '@/lib/useSuggestions';
import { operatorLabels, stationLabels, useCodeLabels } from '@/lib/codeLabels';
import type { Suggestion } from '@/lib/types';
import { StationField } from '@/components/StationField';
import { useFocusFirstInvalid } from '@/components/useFocusFirstInvalid';
import { useNeedsLogin } from '@/components/useNeedsLogin';
import { LoginPromptModal } from '@/components/LoginPromptModal';
import { DeleteLineButton } from '@/components/DeleteLineButton';
import type { CustomLineDetail } from '@/lib/types';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { ButtonLink } from '@/components/ButtonLink';

/** Posts to the same-origin `/api/*` proxy (see `app/api/[...path]/route.ts`)
 * — this is a Client Component and cannot reach the `api` service directly.
 * With `existingLine` set, edits that line via PUT instead of creating a
 * new one via POST. `cancelHref` opts into a Cancel action rendered beside
 * the submit button; without it the submit button keeps the Stack's full
 * width, which is what the create-line page wants.
 *
 * `create_line`/`update_line` both require `AuthenticatedUser`
 * (`crates/api/src/routes/lines.rs`), and `/lines/[id]/page.tsx` now only
 * links to this form's edit mode for the line's real owner (see that
 * page's `isOwner` gate). So a `401` here can, in practice, only happen
 * from a session that lapses between page load and this submit — the same
 * narrow race `TicketPanel`'s design already reasoned about
 * (docs/superpowers/specs/2026-08-29-journey-ticket-tracking-frontend-design.md).
 * Matches `PinToggle`'s established `needsLogin` pattern: catch the `401`
 * specifically and show a login prompt, never the raw backend rejection
 * text (`"no session"`) this used to fall through to.
 *
 * `signedIn` hides the note that saving needs an account.
 *
 * A missing name or station is that field's own error, shown from the
 * first refused save until it is put right; only a failed request is
 * reported above the buttons, in an alert that is read out. */
export function CustomLineForm({
  existingLine,
  cancelHref,
  signedIn = false,
}: {
  existingLine?: CustomLineDetail;
  cancelHref?: string;
  signedIn?: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(existingLine?.name ?? '');
  const [operators, setOperators] = useState<string[]>(existingLine?.operators ?? []);
  const [stationInput, setStationInput] = useState('');
  const [stations, setStations] = useState<string[]>(existingLine?.stations ?? []);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [destinationCrsFilter, setDestinationCrsFilter] = useState<string[]>(existingLine?.destinationCrsFilter ?? []);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState(false);
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid<HTMLDivElement>();
  const nameError = name.trim().length === 0 ? 'Enter a name.' : null;
  const stationsError = stations.length < 2 ? 'Add at least two stations.' : null;
  const needsLoginState = useNeedsLogin();
  const submitRef = useRef<HTMLButtonElement>(null);

  /** Ends a save that failed. The button is disabled while it saves, which
   * drops focus to the page, so it gets it back, before the login prompt
   * opens and remembers where focus was. Not if the reader has moved on. */
  function endSubmit() {
    flushSync(() => setSubmitting(false));
    if (document.activeElement === null || document.activeElement === document.body) submitRef.current?.focus();
  }

  const [operatorsQuery, setOperatorsQuery] = useState('');
  const { suggestions: operatorSuggestions } = useSuggestions(operatorsQuery, searchTocs);

  // "Add station"'s live suggestions, for Add on text nothing was picked for.
  const [stationSuggestions, setStationSuggestions] = useState<Suggestion[]>([]);

  const [destinationQuery, setDestinationQuery] = useState('');
  const { suggestions: destinationSuggestions } = useSuggestions(destinationQuery, searchStations);

  // Committed tags and stations only carry a code, so each is shown by its
  // label from the page-wide caches the fields share (`lib/codeLabels.ts`):
  // "London Euston (EUS)", "Avanti West Coast (VT)". Filled from every
  // suggestion list here, and looked up once for a saved line's codes.
  useEffect(() => {
    operatorLabels.remember(operatorSuggestions);
  }, [operatorSuggestions]);
  useEffect(() => {
    stationLabels.remember(destinationSuggestions);
  }, [destinationSuggestions]);
  const operatorLabel = useCodeLabels(operatorLabels, operators);
  const stationLabel = useCodeLabels(stationLabels, [...stations, ...destinationCrsFilter]);

  function addStation() {
    const trimmed = stationInput.trim();
    if (!trimmed) return;
    // Resolve the typed text the same way selecting a dropdown suggestion
    // would: an exact code or name match first, then the best (first)
    // substring match already returned by the server, and only fall back
    // to the raw text uppercased if nothing matched at all (e.g. a network
    // hiccup) -- mirrors `StationSearchForm`'s "Look up" resolution, so
    // clicking Add after typing a station name (without picking the
    // dropdown option) still resolves to the right CRS code.
    const exactCode = stationSuggestions.find((s) => s.code.toLowerCase() === trimmed.toLowerCase());
    const exactName = stationSuggestions.find((s) => s.name.toLowerCase() === trimmed.toLowerCase());
    const crs = exactCode?.code ?? exactName?.code ?? stationSuggestions[0]?.code ?? trimmed.toUpperCase();
    // The usual dedup/length gate still applies to whatever the above
    // resolved to, whether that came from a suggestion or the raw
    // fallback -- the autocomplete only changes how `crs` is derived, not
    // what counts as a valid one.
    if (crs.length !== 3 || stations.includes(crs)) return;
    setStations([...stations, crs]);
    setStationInput('');
  }

  function removeStation(crs: string) {
    setStations(stations.filter((s) => s !== crs));
  }

  async function handleSubmit() {
    setError(null);
    needsLoginState.reset();
    if (nameError || stationsError) {
      setRefused(true);
      focusFirstInvalid();
      return;
    }
    setSubmitting(true);
    try {
      const url = existingLine ? `/api/lines/${existingLine.id}` : '/api/lines';
      const method = existingLine ? 'PUT' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        // No `headcodePrefixes`: the sampled departure boards carry no
        // headcode, so the filter could never match and the api now
        // rejects a non-empty list (DS-804). Leaving it out saves `[]`.
        body: JSON.stringify({ name, operators, stations, destinationCrsFilter }),
      });
      if (!response.ok) {
        // A 401's body is the backend's plain-text rejection ("no
        // session") -- never shown to the user as-is (see this
        // component's own doc comment). Every other non-ok status still
        // falls through to the generic error text, unchanged from before.
        const failure = response.status === 401 ? null : await failureFromResponse('save', 'this line', response);
        endSubmit();
        if (failure === null) needsLoginState.markNeedsLogin();
        else setError(failure);
        return;
      }
      // Both create and edit now navigate to a route different from
      // wherever this form is rendered (`/lines/new` for create,
      // `/lines/{id}/edit` for edit) -- App Router remounts this
      // component on the way there either way, so `submitting` and every
      // field reset for free, with no manual work needed here.
      router.push(existingLine ? `/lines/${existingLine.id}` : '/lines');
    } catch {
      endSubmit();
      setError(describeFailure('save', 'this line'));
    }
  }

  return (
    <Stack gap="sm" ref={formRef}>
      {/* What a custom line actually is, rendered here once rather than
          duplicated across `app/lines/new/page.tsx` and
          `app/lines/[id]/edit/page.tsx`, since both mount this form
          immediately below their own `<h1>` with nothing in between. */}
      <Text size="sm" c="dimmed">
        A custom line groups any stations and operators you choose into one line you can track status for. It&apos;s
        private to you and appears in your own lines table.
      </Text>
      {/* Only for a visitor who isn't logged in: an owner reaching the edit
          form always is (the route 404s a non-owner). Deliberately does NOT promise the in-progress entry
          survives the trip through the OIDC login redirect: verified
          against this component (no sessionStorage/localStorage anywhere
          in it) that it does not -- an honest "you'll be sent to log in" beats a false
          "your entries are kept". An `Alert` rather than plain `Text` for
          visual weight. */}
      {!existingLine && !signedIn && (
        <Alert color="grape" variant="light">
          Creating a line needs a Distant Signal account. You&apos;ll be sent to log in when you save.
        </Alert>
      )}
      <TextInput
        label="Name"
        withAsterisk
        value={name}
        onChange={(event) => setName(event.currentTarget.value)}
        error={refused && nameError}
      />
      <TagsInput
        label="Operators"
        placeholder="e.g. SW"
        value={operators}
        onChange={setOperators}
        onSearchChange={setOperatorsQuery}
        data={operatorSuggestions.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))}
        renderPill={({ option, onRemove }) => (
          <Pill withRemoveButton {...(onRemove && { onRemove })}>
            {operatorLabel(String(option.value))}
          </Pill>
        )}
      />
      {/* The field asks for 12rem, not its full width, so "Add" stays beside
          it on a phone and goes under it only with large text. */}
      <Group align="flex-end" gap="xs">
        <StationField
          flex="1 1 12rem"
          error={refused && stationsError}
          // Above the input, so "Add" stays level with it.
          inputWrapperOrder={['label', 'description', 'error', 'input']}
          label="Add station"
          fieldName="Station to add"
          placeholder="e.g. Woking or WOK"
          value={stationInput}
          onChange={setStationInput}
          onSuggestionsChange={setStationSuggestions}
        />
        {/* Not gated on `.length === 3` any more -- a typed station name
         * (e.g. "Woking") is longer than 3 characters but still resolves
         * to a valid code inside `addStation`, which remains the actual
         * validation gate. */}
        <Button variant="outline" onClick={addStation} disabled={stationInput.trim().length === 0}>
          Add
        </Button>
      </Group>
      {/* The list needs an empty state and an indication that order matters
          (it's travel order, per DESIGN.md §5.1's ordered-list domain
          model): an empty `Group` gives no feedback before the first
          station, and nothing otherwise shows the chips are sequential.
          Numbering the chips inline is the smaller fix than a full
          drag-reorderable vertical list; reordering stays out of scope. */}
      {stations.length === 0 ? (
        <Text size="sm" c="dimmed">
          No stations yet. Add at least two, in travel order.
        </Text>
      ) : (
        <Group gap="xs">
          {stations.map((crs, index) => (
            <Badge
              tt="none"
              key={crs}
              rightSection={
                /* `aria-label` is not optional here: Mantine's `CloseButton`
                 renders a bare `<button>` around an SVG with no text and no
                 name of its own, so axe's `button-name` fires (critical) --
                 once per station chip, which on a prefilled
                 `/lines/[id]/edit` is every chip on the page. Naming the
                 station it removes (rather than a generic "Remove") is what
                 makes a list of these distinguishable when tabbed through
                 or listed by a screen reader; its label falls back to the
                 code before the station lookup resolves. */
                <CloseButton
                  size="xs"
                  c="white"
                  aria-label={`Remove ${stationLabel(crs)}`}
                  onClick={() => removeStation(crs)}
                />
              }
            >
              {index + 1} {stationLabel(crs)}
            </Badge>
          ))}
        </Group>
      )}
      <Button
        // `variant="transparent"`, not `"subtle"`: `"subtle"` paints a
        // `--mantine-color-grape-light-hover` background (grape 1,
        // `#eebefa`) under the pointer/on focus, which Mantine designed to
        // pair with `"subtle"`'s OWN default text colour
        // (`--mantine-color-grape-light-color`) -- not with the
        // `--mantine-color-anchor` override below, which this button needs
        // for its resting, transparent-background state (see that override's
        // own comment). Grape 7 anchor text on that grape-1 hover background
        // is only 3.08:1, short of AA's 4.5:1 -- reproduced live: click the
        // button (which leaves a real mouse pointer hovering over it,
        // exactly like clicking with an actual mouse), and axe flags the
        // hovered/focused state, not the resting one, which is why this
        // slipped past a scan of the page's initial render. `"transparent"`
        // keeps the background transparent in every state, so the anchor
        // colour is always measured against the page background it was
        // actually chosen for.
        variant="transparent"
        // Against the left edge, level with the fields, like a text link.
        className="ds-self-start"
        px={0}
        // Mantine `Button variant="subtle"`'s default text
        // colour measured near-white on this app's near-white dark
        // background -- effectively invisible as a link. Pinned to the
        // same `--mantine-color-anchor` token every ordinary text link in
        // this app already uses (grape 7 / 4.85:1 in light, grape 4 /
        // 5.70:1 in dark -- see app/globals.css's own anchor-contrast
        // comment), so both the "Show" and "Hide" states of this one
        // `Button` -- there is only ever one, never two differently
        // coloured elements -- read as the same, correctly-contrasted
        // affordance in both colour schemes.
        c="var(--mantine-color-anchor)"
        onClick={() => setAdvancedOpen((open) => !open)}
      >
        {advancedOpen ? 'Hide' : 'Show'} advanced options
      </Button>
      <Collapse expanded={advancedOpen}>
        <Stack gap="sm">
          <TagsInput
            label="Only trains to these stations"
            placeholder="e.g. AON"
            value={destinationCrsFilter}
            onChange={setDestinationCrsFilter}
            onSearchChange={setDestinationQuery}
            data={destinationSuggestions.map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` }))}
            renderPill={({ option, onRemove }) => (
              <Pill withRemoveButton {...(onRemove && { onRemove })}>
                {stationLabel(String(option.value))}
              </Pill>
            )}
          />
        </Stack>
      </Collapse>
      {error && <Alert color="red">{error}</Alert>}
      <LoginPromptModal opened={needsLoginState.needsLogin} onClose={needsLoginState.reset} loses="form">
        Log in to {existingLine ? 'edit' : 'create'} a custom line.
      </LoginPromptModal>
      {cancelHref ? (
        // Paired actions sit on one right-aligned row so the secondary
        // reads as a peer of the primary rather than an afterthought
        // beneath a full-width button. Cancel is a `ButtonLink`: one
        // `<a>` drawn as a button, not a `<button>` nested in a link.
        <Group justify="flex-end">
          <ButtonLink href={cancelHref} variant="default">
            Cancel
          </ButtonLink>
          <Button ref={submitRef} onClick={handleSubmit} loading={submitting}>
            {existingLine ? 'Save changes' : 'Create line'}
          </Button>
        </Group>
      ) : (
        <Button ref={submitRef} onClick={handleSubmit} loading={submitting}>
          {existingLine ? 'Save changes' : 'Create line'}
        </Button>
      )}
      {/* Delete from the edit page too, not only the detail page's own
          heading-row `Button`. Reuses that
          same component/modal/`handleDelete` (rather than a second,
          separately-implemented delete flow), rendered as a quieter text
          link appropriate to a form's footer. `existingLine` gates it
          precisely because there is nothing to delete yet while creating,
          and `CustomLineForm` is otherwise the one file both `/lines/new`
          and `/lines/[id]/edit` share. */}
      {existingLine && (
        <Group justify="center">
          <DeleteLineButton id={existingLine.id} />
        </Group>
      )}
    </Stack>
  );
}
