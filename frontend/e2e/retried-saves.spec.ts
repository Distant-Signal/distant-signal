import { test, expect, type Page } from '@playwright/test';
import { scanPageBothSchemes } from './a11y-helpers';
import { londonDate } from './dates';
import { chooseJourneyAction } from './journeyActions';
import { asUser, FRIEND_SESSION_COOKIE } from './missFixtures';
import { deleteJourney, logIn, londonTomorrow, ownerHeaders, SESSION_COOKIE } from './screenReaderFixtures';
import { ITINERARY_DEFAULTS, plannedTrainLeg, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS } from '../test/apiDefaults';
import { REFRESH_INTERVAL_MS } from '../lib/refresh';
import type { JourneyDetail, RevisionsResponse, TripPlanResponse } from '../lib/types';

// Every kind of save whose answer is lost after the api has saved it, or
// comes back as a 503, then sent again by the same button: the real api
// recognises the Idempotency-Key and saves nothing twice. Runs as the seed's
// owner on journeys it makes on the fixture trains (seed.sql: E2EMJ1 09:00,
// E2EMJ2 09:30, E2EMJ3 10:00, ZMA to ZMB, tomorrow) and deletes again.

interface Saves {
  /** What the api answered to each request. */
  answers: Record<string, unknown>[];
  keys: (string | undefined)[];
}

/** Lets each POST to `path` reach the api, but not its first answer back. */
async function loseFirstAnswer(page: Page, path: RegExp, how: 'lost' | 'busy' = 'lost'): Promise<Saves> {
  const saves: Saves = { answers: [], keys: [] };
  await page.route(
    (url) => path.test(url.pathname),
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      saves.keys.push(route.request().headers()['idempotency-key']);
      saves.answers.push((await response.json()) as Record<string, unknown>);
      if (saves.answers.length > 1) return route.fulfill({ response });
      if (how === 'lost') return route.abort('connectionreset');
      return route.fulfill({ status: 503, json: { error: 'service_unavailable', retryable: true } });
    },
  );
  return saves;
}

/** Presses `button`, waits for the failure and presses `button` again. */
async function saveTwice(page: Page, button: string | RegExp, saves: Saves) {
  const press = page.getByRole('button', { name: button }).first();
  await press.click();
  await expect(page.getByText(/^Couldn't .* Try again\.$/)).toBeVisible();
  await press.click();
  await expect.poll(() => saves.answers.length).toBe(2);
  expect(saves.keys[0]).toMatch(/^\S{8,}$/);
  expect(saves.keys[1]).toBe(saves.keys[0]);
  // The first answer again, not another save.
  expect(saves.answers[1]).toEqual(saves.answers[0]);
}

async function makeJourney(page: Page, ...trainUids: string[]): Promise<string> {
  const created = await page.request.post('/api/Journeys/itinerary', {
    headers: ownerHeaders(),
    data: {
      customName: 'E2E sent twice',
      legs: trainUids.map(fixtureLeg),
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
}

const CHANGED = 'This journey has changed since we found these trains. Find trains again before you move it.';

/** How often an open page refreshes, and a little more. */
const REFRESH_MS = REFRESH_INTERVAL_MS + 1000;

const fixtureLeg = (trainUid: string) => ({
  trainUid,
  serviceDate: londonTomorrow(),
  originCrs: 'ZMA',
  destinationCrs: 'ZMB',
});

/** Changes the owner's journey as another of their devices would. */
async function changeElsewhere(page: Page, path: string, data: object) {
  const response = await page.request.post(`/api${path}`, { headers: ownerHeaders(), data });
  expect(response.ok(), await response.text()).toBe(true);
}

async function read<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(`/api${path}`, { headers: ownerHeaders() });
  expect(response.ok(), path).toBe(true);
  return (await response.json()) as T;
}

/** Opens "Track this journey again" planned for tomorrow. Before the train's
 * time it would plan today, which the seed has no trains on. */
async function trackAgainTomorrow(page: Page) {
  await page.route('**/api/Journeys/*/repeat', (route) =>
    route.continue({ url: `${route.request().url()}?date=${londonTomorrow()}` }),
  );
  await chooseJourneyAction(page, 'Track this journey again');
}

const trainsOf = (journey: JourneyDetail) => journey.legs.map((leg) => leg.trackedTrainState?.trainUid);

test.describe('a save sent again after its answer was lost', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');
  test.beforeEach(({ context }) => logIn(context));

  test('tracks a train once, after a lost answer and after a 503', async ({ page }) => {
    // The page has a train once someone tracks it, here another user, and
    // offers it only to those who don't: no other spec tracks this one.
    const serviceDate = londonDate(2);
    const theirs = await page.request.post('/api/Journeys', {
      headers: asUser(FRIEND_SESSION_COOKIE),
      data: { leg: { mode: 'knownTrain', trainUid: 'E2EMJ2', serviceDate } },
    });
    expect(theirs.ok(), await theirs.text()).toBe(true);
    const { journeyPublicId: theirId } = (await theirs.json()) as { journeyPublicId: string };
    for (const how of ['lost', 'busy'] as const) {
      await page.goto(`/train/E2EMJ2/${serviceDate}`);
      const saves = await loseFirstAnswer(page, /\/api\/Journeys$/, how);
      // The owner has a group, so it asks where to track it.
      const track = async () => {
        await page.getByRole('button', { name: 'Track this train' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
      };
      await track();
      await expect(page.getByText("Couldn't track this train. Try again.")).toBeVisible();
      await track();
      await expect(page).toHaveURL(/\/journeys\/j_/);
      const id = new URL(page.url()).pathname.split('/').pop() ?? '';
      try {
        expect(saves.keys[1]).toBe(saves.keys[0]);
        expect(saves.answers.map((answer) => answer.journeyPublicId)).toEqual([id, id]);
      } finally {
        await deleteJourney(page.request, id);
        await page.unrouteAll({ behavior: 'wait' });
      }
    }
    await page.request.delete(`/api/Journeys/${theirId}`, { headers: asUser(FRIEND_SESSION_COOKIE) });
  });

  test('starts a journey by Tube, bus or walk once', async ({ page }) => {
    await page.goto('/plan?mode=untracked');
    const saves = await loseFirstAnswer(page, /\/api\/Journeys$/);
    await page.getByRole('radio', { name: 'Tube, bus or walk' }).check({ force: true });
    const leaves = page.getByRole('textbox', { name: 'Leaves', exact: true });
    // Retried: a time filled in before hydration is lost. The form has it once
    // it can be cleared.
    await expect(async () => {
      await leaves.fill('');
      await leaves.fill('09:00');
      await expect(page.getByRole('button', { name: 'Clear leaves' })).toBeVisible({ timeout: 1000 });
    }).toPass();
    await page.getByRole('textbox', { name: 'Arrives', exact: true }).fill('09:20');
    try {
      await saveTwice(page, 'Start journey', saves);
      await expect(page.getByText('First leg saved')).toBeVisible();
    } finally {
      for (const id of new Set(saves.answers.map((answer) => String(answer.journeyPublicId)))) {
        await deleteJourney(page.request, id);
      }
    }
  });

  test('makes a regular journey of it once, and adds a leg once', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    let templateId: string | null = null;
    try {
      await page.goto(`/journeys/${id}`);
      const templates = await loseFirstAnswer(page, /\/api\/JourneyTemplates$/);
      await chooseJourneyAction(page, 'Make this a regular journey');
      await saveTwice(page, 'Save regular journey', templates);
      templateId = String(templates.answers[0]?.templatePublicId);
      await expect(page).toHaveURL(new RegExp(`/journeys/regular/${templateId}`));

      // Last, as a leg by its train alone has no stations to repeat.
      await page.goto(`/journeys/${id}`);
      const legs = await loseFirstAnswer(page, /\/legs$/);
      await chooseJourneyAction(page, 'Add a leg');
      const add = page.getByRole('dialog', { name: 'Add a leg to this journey' });
      await add.getByText('I know the train').click();
      await add.getByLabel('Train UID').fill('E2EMJ3');
      await saveTwice(page, 'Add leg', legs);
      await expect(add).toBeHidden();
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`))).toEqual(['E2EMJ1', 'E2EMJ3']);
    } finally {
      if (templateId) await page.request.delete(`/api/JourneyTemplates/${templateId}`, { headers: ownerHeaders() });
      await deleteJourney(page.request, id);
    }
  });

  test('saves a regular journey with the leg added since the first try', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    const made = new Set<string>();
    try {
      await page.clock.install();
      await page.goto(`/journeys/${id}`);
      const saves = await loseFirstAnswer(page, /\/api\/JourneyTemplates$/);
      await chooseJourneyAction(page, 'Make this a regular journey');
      const dialog = page.getByRole('dialog', { name: 'Make this a regular journey' });
      await dialog.getByRole('button', { name: 'Save regular journey' }).click();
      await expect(dialog.getByText(/^Couldn't .* Try again\.$/)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await changeElsewhere(page, `/Journeys/${id}/legs`, { mode: 'knownTrain', ...fixtureLeg('E2EMJ3') });
      await page.clock.runFor(REFRESH_MS);
      await expect(page.getByRole('link', { name: 'Train E2EMJ3' })).toBeVisible();
      await chooseJourneyAction(page, 'Make this a regular journey');
      await dialog.getByRole('button', { name: 'Save regular journey' }).click();
      await expect(page).toHaveURL(/\/journeys\/regular\/r_/);
      const [first, second] = saves.answers.map((answer) => String(answer.templatePublicId));
      for (const template of [first, second]) if (template) made.add(template);
      expect(second).not.toBe(first);
      expect((await read<{ legs: unknown[] }>(page, `/JourneyTemplates/${second}`)).legs).toHaveLength(2);
    } finally {
      for (const template of made) {
        await page.request.delete(`/api/JourneyTemplates/${template}`, { headers: ownerHeaders() });
      }
      await deleteJourney(page.request, id);
    }
  });

  test('a move tried again says when the journey was moved elsewhere in between', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    try {
      await page.goto(`/journeys/${id}`);
      const moves = await loseFirstAnswer(page, /\/move$/);
      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      const option = move.getByRole('button', { name: /^Move to these trains, the 09:00 / });
      await option.click();
      await expect(move.getByText("Couldn't move this journey. Try again.")).toBeVisible();
      await changeElsewhere(page, `/Journeys/${id}/move`, { legs: [fixtureLeg('E2EMJ3')] });
      await option.click();
      await expect(move.getByText(CHANGED)).toBeVisible();
      await expect(option).toBeHidden();
      expect(moves.answers[1]).toEqual(moves.answers[0]);
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`))).toEqual(['E2EMJ3']);
    } finally {
      await deleteJourney(page.request, id);
    }
  });

  test('an open move keeps its place on a refresh, until the journey is changed elsewhere', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    try {
      await page.clock.install();
      await page.goto(`/journeys/${id}`);
      await loseFirstAnswer(page, /\/move$/);
      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      await move.getByLabel('Time').fill('09:30');
      await move.getByRole('button', { name: 'Find trains' }).click();
      const option = move.getByRole('button', { name: /^Move to these trains, the 09:30 / });
      await option.click();
      const failure = move.getByText("Couldn't move this journey. Try again.");
      await expect(failure).toBeVisible();
      // That move happened, and the page under the dialog now shows it.
      await page.clock.runFor(REFRESH_MS);
      await expect(page.locator('#main-content').getByText('Train E2EMJ2')).toBeAttached();
      await expect(failure).toBeVisible();
      await expect(option).toBeEnabled();

      await changeElsewhere(page, `/Journeys/${id}/legs`, { mode: 'knownTrain', ...fixtureLeg('E2EMJ3') });
      await page.clock.runFor(REFRESH_MS);
      await expect(move.getByText(CHANGED)).toBeVisible();
      await expect(option).toBeHidden();
      await move.getByRole('button', { name: 'Find trains' }).click();
      await expect(move.getByRole('button', { name: /^Move to these trains, the / }).first()).toBeVisible();
      await expect(move.getByText(CHANGED)).toBeHidden();
    } finally {
      await deleteJourney(page.request, id);
    }
  });

  test('two presses at once save once, and open what was saved', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    const made: string[] = [];
    const pressTwice = async (name: string | RegExp) => {
      const button = page.getByRole('button', { name }).first();
      await expect(button).toBeEnabled();
      // Both before the button can be disabled.
      await button.evaluate((element: HTMLElement) => {
        element.click();
        element.click();
      });
    };
    try {
      await page.goto(`/journeys/${id}`);
      await chooseJourneyAction(page, 'Move this journey');
      await pressTwice(/^Move to these trains, the 09:00 /);
      await expect(page.getByRole('dialog')).toBeHidden();
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`))).toEqual(['E2EMJ1']);

      const saved: unknown[] = [];
      page.on('response', async (response) => {
        if (response.request().method() === 'POST' && response.ok()) saved.push(await response.json());
      });
      await trackAgainTomorrow(page);
      await pressTwice(/^Track this journey, the 09:00 /);
      await expect(page).toHaveURL((url) => url.pathname.startsWith('/journeys/j_') && !url.pathname.endsWith(id));
      made.push(`/Journeys/${new URL(page.url()).pathname.split('/').pop()}`);
      await expect.poll(() => saved.length).toBe(2);
      expect(saved[1]).toEqual(saved[0]);

      // The page is still refreshing with the new leg when the next save starts.
      await chooseJourneyAction(page, 'Add a leg');
      const add = page.getByRole('dialog', { name: 'Add a leg to this journey' });
      await add.getByText('Tube, bus or walk').click();
      await add.getByRole('textbox', { name: 'Leaves', exact: true }).fill('10:00');
      await add.getByRole('textbox', { name: 'Arrives', exact: true }).fill('10:20');
      await pressTwice('Add leg');
      await expect(add).toBeHidden();
      await expect.poll(() => saved.length).toBe(4);
      expect(saved[3]).toEqual(saved[2]);

      await chooseJourneyAction(page, 'Make this a regular journey');
      await pressTwice('Save regular journey');
      await expect(page).toHaveURL(/\/journeys\/regular\/r_/);
      made.push(`/JourneyTemplates/${new URL(page.url()).pathname.split('/').pop()}`);
      await expect.poll(() => saved.length).toBe(6);
      expect(saved[5]).toEqual(saved[4]);
    } finally {
      for (const path of [`/Journeys/${id}`, ...made]) {
        await page.request.delete(`/api${path}`, { headers: ownerHeaders() });
      }
    }
  });

  test('makes a new regular journey once', async ({ page }) => {
    const date = londonTomorrow();
    const plan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'ZMA',
          destinationCrs: 'ZMB',
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              changeCount: 0,
              totalDurationMinutes: 40,
              legs: [
                plannedTrainLeg({
                  trainUid: 'E2EMJ1',
                  serviceDate: date,
                  originCrs: 'ZMA',
                  destinationCrs: 'ZMB',
                  scheduledDeparture: '09:00:00',
                  scheduledArrival: '09:40:00',
                }),
              ],
            },
          ],
        },
      ],
    };
    await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: plan }));
    await page.goto(`/plan?origin=ZMA&destination=ZMB&date=${date}&departAfter=08:55`);
    await page.getByRole('button', { name: 'Find routes' }).click();
    await page.getByRole('radio', { name: /^09:00 / }).check({ force: true });
    await page.getByRole('button', { name: 'Make this a regular journey' }).click();
    const saves = await loseFirstAnswer(page, /\/api\/JourneyTemplates$/);
    try {
      await saveTwice(page, 'Save regular journey', saves);
      await expect(page).toHaveURL(/\/journeys\/regular$/);
    } finally {
      for (const id of new Set(saves.answers.map((answer) => String(answer.templatePublicId)))) {
        await page.request.delete(`/api/JourneyTemplates/${id}`, { headers: ownerHeaders() });
      }
    }
  });

  test('moves a journey once, and tracks it again once', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    let repeated: string | null = null;
    try {
      await page.goto(`/journeys/${id}`);
      const moves = await loseFirstAnswer(page, /\/move$/);
      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      await expect(move.getByText('The same trains as before.')).toBeVisible();
      await move.getByLabel('Time').fill('09:30');
      await move.getByRole('button', { name: 'Find trains' }).click();
      await saveTwice(page, /^Move to these trains, the 09:30 /, moves);
      await expect(move).toBeHidden();
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`))).toEqual(['E2EMJ2']);

      const saves = await loseFirstAnswer(page, /\/Journeys\/itinerary$/);
      await trackAgainTomorrow(page);
      const again = page.getByRole('dialog', { name: 'Track this journey again' });
      await expect(again.getByText('The same trains as before.')).toBeVisible();
      await saveTwice(page, /^Track this journey, the 09:30 /, saves);
      repeated = String(saves.answers[0]?.journeyPublicId);
      await expect(page).toHaveURL(new RegExp(`/journeys/${repeated}`));
    } finally {
      await deleteJourney(page.request, id);
      if (repeated) await deleteJourney(page.request, repeated);
    }
  });

  test('saves a journey again when what it made has been deleted', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    const made = new Set<string>();
    try {
      await page.goto(`/journeys/${id}`);
      const saves = await loseFirstAnswer(page, /\/Journeys\/itinerary$/);
      await trackAgainTomorrow(page);
      const track = page.getByRole('button', { name: /^Track this journey, the 09:00 / });
      await track.click();
      await expect(page.getByText("Couldn't track this journey. Try again.")).toBeVisible();
      const first = String(saves.answers[0]?.journeyPublicId);
      await deleteJourney(page.request, first);
      await track.click();
      await expect.poll(() => saves.answers.length).toBe(2);
      const second = String(saves.answers[1]?.journeyPublicId);
      made.add(second);
      expect(saves.keys[1]).toBe(saves.keys[0]);
      expect(second).not.toBe(first);
      await expect(page).toHaveURL(new RegExp(`/journeys/${second}`));
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${second}`))).toEqual(['E2EMJ1']);
    } finally {
      for (const journey of [id, ...made]) await deleteJourney(page.request, journey);
    }
  });

  test('takes another train once, and undoes it once', async ({ page }) => {
    const id = await makeJourney(page, 'E2EMJ1');
    try {
      await page.goto(`/journeys/${id}`);
      const saves = await loseFirstAnswer(page, /\/replace$/);
      await page.locator('#main-content').getByRole('button', { name: 'I missed this train' }).click();
      const sheet = page.getByRole('dialog');
      await expect(sheet.getByRole('button', { name: 'Take this one' }).first()).toBeVisible();
      await saveTwice(page, /^Take this one/, saves);
      const trains = trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`));
      expect(trains).toHaveLength(1);
      expect(trains).not.toEqual(['E2EMJ1']);

      const undos = await loseFirstAnswer(page, /\/revert$/);
      await saveTwice(page, 'Undo', undos);
      await expect(sheet.getByText('Your earlier plan is back.')).toBeVisible();
      expect(trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`))).toEqual(['E2EMJ1']);
      expect((await read<RevisionsResponse>(page, `/Journeys/${id}/revisions`)).revisions).toHaveLength(3);
    } finally {
      await deleteJourney(page.request, id);
    }
  });

  for (const changed of [false, true]) {
    test(`goes back to an earlier plan once${changed ? ', and says when it was changed in between' : ''}`, async ({
      page,
    }) => {
      const id = await makeJourney(page, 'E2EMJ1');
      const addLeg = (uid: string) =>
        changeElsewhere(page, `/Journeys/${id}/legs`, { mode: 'knownTrain', ...fixtureLeg(uid) });
      try {
        // Plan 2 is the train taken after a missed one, and plan 3 that one and
        // one more. Going back to plan 2 takes a leg off the end and brings in none.
        await page.goto(`/journeys/${id}`);
        await page.locator('#main-content').getByRole('button', { name: 'I missed this train' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Take this one' }).first().click();
        await expect(page.getByText('Journey updated. Booked plan saved.')).toBeVisible();
        const taken = trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`));
        await addLeg('E2EMJ3');
        await page.goto(`/journeys/${id}`);
        await page.getByRole('button', { name: 'Earlier plans (2)' }).click();
        const card = page.locator('[data-revision="2"]');
        const back = card.getByRole('button', { name: 'Go back to this plan' });
        const saves = await loseFirstAnswer(page, /\/revert$/);
        await back.click();
        await expect(card.getByText("Couldn't go back to this plan. Try again.")).toBeVisible();
        if (changed) await addLeg('E2EMJ1');
        await back.click();
        await expect.poll(() => saves.answers.length).toBe(2);
        expect(saves.keys[1]).toBe(saves.keys[0]);
        expect(saves.answers[1]).toEqual(saves.answers[0]);
        expect(saves.answers[0]?.newLegPublicIds).toEqual([]);

        const done = page.getByRole('group', { name: 'Your earlier plan is back.' });
        const trains = trainsOf(await read<JourneyDetail>(page, `/Journeys/${id}`));
        if (changed) {
          await expect(card.getByText(/^This journey has changed since you first tried that\./)).toBeVisible();
          await expect(done).toBeHidden();
          await expect(back).toBeEnabled();
          expect(trains).toEqual([...taken, 'E2EMJ1']);
        } else {
          await expect(done).toBeFocused();
          await expect(back).toBeHidden();
          await expect(page.getByRole('button', { name: 'Earlier plans (3)' })).toBeVisible();
          // The page has the new plan: once its trains have loaded, it stays put.
          await expect(page.getByText('Searching for candidate trains')).toHaveCount(0);
          await expect(done).toBeInViewport({ ratio: 1 });
          // The plan just left can be gone back to.
          await expect(page.locator('[data-revision="3"]').getByRole('button')).toBeEnabled();
          expect(trains).toEqual(taken);
          expect((await scanPageBothSchemes(page)).violations).toEqual([]);
        }
      } finally {
        await deleteJourney(page.request, id);
      }
    });
  }
});
