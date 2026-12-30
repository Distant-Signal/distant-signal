import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  forgetStoredDelete,
  hideDeletedRows,
  keepStoredDeletesOf,
  STORED_DELETE_MAX_AGE_MS,
  STORED_DELETES_KEY,
  STORED_DELETES_SCRIPT,
  storeDelete,
  storedDeleteAnswered,
  storedDeletes,
  type StoredDelete,
} from './storedDeletes';

const entry = (over: Partial<StoredDelete> = {}): StoredDelete => ({
  kind: 'journey',
  id: 'j_1',
  account: 'alex',
  at: Date.now(),
  ...over,
});

const row = (key: string) => {
  const li = document.createElement('li');
  li.dataset.deletable = key;
  document.body.append(li);
  return li;
};
const shown = (el: HTMLElement) => getComputedStyle(el).display !== 'none';
// eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the page's inline script as the browser would
const runScript = () => new Function(STORED_DELETES_SCRIPT)();

describe('storedDeletes', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    hideDeletedRows([]);
    document.body.replaceChildren();
    sessionStorage.clear();
  });

  it('keeps only which one, whose and when, in this tab', () => {
    expect(storeDelete(entry({ at: 5 }))).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(STORED_DELETES_KEY) ?? '')).toEqual([
      { kind: 'journey', id: 'j_1', account: 'alex', at: 5 },
    ]);
    expect(localStorage.getItem(STORED_DELETES_KEY)).toBeNull();
  });

  it('forgets one, and remembers which ones were answered', () => {
    const at = Date.now();
    for (const id of ['j_1', 'j_2', 'j_3']) storeDelete(entry({ id, at }));
    forgetStoredDelete('journey:j_1', true);
    forgetStoredDelete('journey:j_2', false);
    expect(storedDeletes().map((e) => e.id)).toEqual(['j_3']);
    const answered = () => ['j_1', 'j_2', 'j_3'].map((id) => storedDeleteAnswered(`journey:${id}`, at));
    expect(answered()).toEqual([true, false, false]);
    // Another time it was sent.
    expect(storedDeleteAnswered('journey:j_1', at - 1)).toBe(false);
    // An answered one is not sent or hidden again.
    const li = row('journey:j_1');
    runScript();
    expect(shown(li)).toBe(true);
    expect(keepStoredDeletesOf('alex').map((e) => e.id)).toEqual(['j_3']);
    expect(answered()).toEqual([true, false, false]);
    keepStoredDeletesOf(null);
    expect(answered()).toEqual([false, false, false]);
  });

  it('leaves no key behind for none', () => {
    storeDelete(entry());
    forgetStoredDelete('journey:j_1', false);
    expect(sessionStorage.getItem(STORED_DELETES_KEY)).toBeNull();
  });

  it("drops another account's, and all of them for nobody", () => {
    storeDelete(entry());
    storeDelete(entry({ id: 'j_2', account: 'sam' }));
    expect(keepStoredDeletesOf('sam').map((e) => e.id)).toEqual(['j_2']);
    expect(storedDeletes()).toHaveLength(1);
    keepStoredDeletesOf(null);
    expect(sessionStorage.getItem(STORED_DELETES_KEY)).toBeNull();
  });

  it.each([
    ['too old', [entry({ at: Date.now() - STORED_DELETE_MAX_AGE_MS })]],
    [
      'from too far in the future (the clock was changed)',
      [entry({ at: Date.now() + STORED_DELETE_MAX_AGE_MS + 60_000 })],
    ],
    ['with an id that could be another address or selector', [entry({ id: '../account' }), entry({ id: 'a"],*[b="' })]],
    ['with such an id for a journey', [entry({ kind: 'train', id: 't_1', journeys: ['a"],*[b="'] })]],
    ['of a kind we do not know', [{ ...entry(), kind: 'account' }]],
    ['not entries at all', { kind: 'journey' }],
  ])('ignores what is %s, in the script too', (_, value) => {
    sessionStorage.setItem(STORED_DELETES_KEY, JSON.stringify(value));
    const li = row('journey:j_1');
    expect(storedDeletes()).toEqual([]);
    runScript();
    expect(shown(li)).toBe(true);
    expect(document.querySelector('style#ds-unfinished-deletes-style')).toBeNull();
  });

  it('hides the rows before React runs, and hands them over', () => {
    storeDelete(entry());
    storeDelete(entry({ kind: 'train', id: 't_1', journeys: ['j_3'] }));
    const own = row('journey:j_3');
    const [journey, train, other] = [row('journey:j_1'), row('train:t_1'), row('journey:j_2')];
    runScript();
    expect([journey, train, own, other].map(shown)).toEqual([false, false, false, true]);
    hideDeletedRows(['train:t_1']);
    expect([journey, train, other].map(shown)).toEqual([true, false, true]);
    hideDeletedRows([]);
    expect([journey, train, other].map(shown)).toEqual([true, true, true]);
  });

  it('is empty, and throws nothing, when storage is blocked or has rubbish in it', () => {
    sessionStorage.setItem(STORED_DELETES_KEY, '{');
    expect(storedDeletes()).toEqual([]);
    runScript();
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(storedDeletes()).toEqual([]);
    expect(storeDelete(entry())).toBe(false);
    expect(storedDeleteAnswered('journey:j_1', Date.now())).toBe(false);
    forgetStoredDelete('journey:j_1', true);
    runScript();
  });
});
