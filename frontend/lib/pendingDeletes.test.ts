import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELETE_UNDO_WINDOW_MS,
  flushPendingDeletes,
  getPendingDeletes,
  pauseDeletes,
  resendStoredDeletes,
  resetPendingDeletes,
  resumeDeletes,
  scheduleDelete,
  setDeletesAccount,
  settlePendingDeletes,
  undoDelete,
  type ScheduleDeleteInput,
} from './pendingDeletes';
import { forgetStoredDelete, keepStoredDeletesOf, STORED_DELETE_MAX_AGE_MS, storedDeletes } from './storedDeletes';

const fetchMock = vi.fn();

function journey(id: number, extra: Partial<ScheduleDeleteInput> = {}): ScheduleDeleteInput {
  return {
    kind: 'journey',
    id: String(id),
    message: 'Journey deleted',
    ...extra,
  };
}

describe('pendingDeletes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    resetPendingDeletes();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hides the row at once and sends nothing before the window ends', async () => {
    scheduleDelete(journey(1));
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS - 1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('undo within the window cancels the DELETE and restores the row', async () => {
    const onRestored = vi.fn();
    scheduleDelete(journey(1, { onRestored }));
    await vi.advanceTimersByTimeAsync(5_000);
    undoDelete('journey:1');
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(false);
    expect(onRestored).toHaveBeenCalledOnce();
  });

  it('expiry sends the DELETE once and keeps the row hidden', async () => {
    const onDeleted = vi.fn();
    scheduleDelete(journey(1, { onDeleted }));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/Journeys/1', { method: 'DELETE', keepalive: false });
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(getPendingDeletes().pending).toEqual([]);
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
  });

  it('flush (pagehide) sends every pending DELETE now with keepalive, once', async () => {
    scheduleDelete(journey(1));
    scheduleDelete(journey(2));
    flushPendingDeletes();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/1', { method: 'DELETE', keepalive: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/2', { method: 'DELETE', keepalive: true });
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a failed DELETE restores the row and reports the failure', async () => {
    fetchMock.mockResolvedValue(new Response('x', { status: 500 }));
    const onRestored = vi.fn();
    scheduleDelete(journey(1, { onRestored }));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(false);
    expect(getPendingDeletes().failures).toEqual([
      { key: 'journey:1', message: "Couldn't delete the journey. Try again." },
    ]);
    expect(onRestored).toHaveBeenCalledOnce();
  });

  it('a network failure restores the row too', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(false);
    expect(getPendingDeletes().failures[0]?.message).toBe("Couldn't delete the journey. Try again.");
  });

  it('treats a 404 as already deleted', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(getPendingDeletes().failures).toEqual([]);
    expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
  });

  it('keeps an independent timer per pending delete', async () => {
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(4_000);
    scheduleDelete(journey(2));
    scheduleDelete({ ...journey(7), kind: 'train' });
    expect(getPendingDeletes().pending.map((p) => p.key)).toEqual(['journey:1', 'journey:2', 'train:7']);
    undoDelete('journey:2');
    await vi.advanceTimersByTimeAsync(6_000);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/Journeys/1', { method: 'DELETE', keepalive: false });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fetchMock).toHaveBeenCalledWith('/api/Train/7?journeys=', { method: 'DELETE', keepalive: false });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')).toHaveLength(2);
  });

  it('ignores a second delete of the same thing', async () => {
    scheduleDelete(journey(1));
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('refreshes a page that still offers what is already deleted', async () => {
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
    const onDeleted = vi.fn();
    scheduleDelete(journey(1, { onDeleted }));
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(getPendingDeletes().pending).toEqual([]);
  });

  it('holds the timers while paused and resumes with the time left', async () => {
    scheduleDelete(journey(1));
    await vi.advanceTimersByTimeAsync(6_000);
    pauseDeletes();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    resumeDeletes();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  describe('kept in the tab', () => {
    beforeEach(() => {
      sessionStorage.clear();
      setDeletesAccount('alex');
    });
    afterEach(() => sessionStorage.clear());

    it('from when it is sent until it is answered, never while it can be undone', async () => {
      let answer = (_: Response): void => {};
      fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
      scheduleDelete(journey(1));
      scheduleDelete(journey(2));
      expect(storedDeletes()).toEqual([]);
      undoDelete('journey:2');
      flushPendingDeletes();
      expect(storedDeletes()).toEqual([{ kind: 'journey', id: '1', account: 'alex', at: Date.now() }]);
      answer(new Response(null, { status: 204 }));
      await vi.advanceTimersByTimeAsync(0);
      expect(storedDeletes()).toEqual([]);
    });

    it("isn't stored when nobody is known to be logged in", () => {
      setDeletesAccount(null);
      scheduleDelete(journey(1));
      flushPendingDeletes();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(storedDeletes()).toEqual([]);
    });

    /** Each request's answer, by hand, in the order they were sent. */
    function answers() {
      const sent: { answer: (status: number) => Promise<void>; cut: () => Promise<void> }[] = [];
      fetchMock.mockImplementation(
        () =>
          new Promise<Response>((resolve, reject) => {
            const settled = () => vi.advanceTimersByTimeAsync(0).then(() => {});
            sent.push({
              answer: (status) => (resolve(new Response(null, { status })), settled()),
              cut: () => (reject(new TypeError('Failed to fetch')), settled()),
            });
          }),
      );
      return sent;
    }
    const stillTracked = [{ key: 'train:7', message: 'This train is still tracked, as one of your journeys uses it.' }];
    const failed = [{ key: 'journey:1', message: "Couldn't delete the journey. Try again." }];

    it('a request cut off by leaving is not a failure once a later page had the answer', async () => {
      const sent = answers();
      scheduleDelete(journey(1));
      flushPendingDeletes();
      forgetStoredDelete('journey:1', true);
      await sent[0]?.cut();
      expect(getPendingDeletes().failures).toEqual([]);
      expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
    });

    it.each([
      ['the note got too old', () => vi.setSystemTime(Date.now() + STORED_DELETE_MAX_AGE_MS + 60_000)],
      ['logging out dropped the note', () => keepStoredDeletesOf(null)],
      ['a later page was told it failed', () => forgetStoredDelete('journey:1', false)],
    ])('a request that fails after %s is a failure', async (_, lose) => {
      const sent = answers();
      scheduleDelete(journey(1));
      flushPendingDeletes();
      lose();
      await sent[0]?.cut();
      expect(getPendingDeletes().failures).toEqual(failed);
      expect(getPendingDeletes().hidden.has('journey:1')).toBe(false);
      expect(storedDeletes()).toEqual([]);
    });

    it('a failed delete is a failure beside one that a later page finished', async () => {
      const sent = answers();
      scheduleDelete(journey(1));
      scheduleDelete(journey(2));
      flushPendingDeletes();
      forgetStoredDelete('journey:1', false);
      forgetStoredDelete('journey:2', true);
      await sent[0]?.cut();
      await sent[1]?.cut();
      expect(getPendingDeletes().failures).toEqual(failed);
      expect([...getPendingDeletes().hidden]).toEqual(['journey:2']);
    });

    it('a clock put back is not an answer', async () => {
      const sent = answers();
      scheduleDelete(journey(1));
      flushPendingDeletes();
      vi.setSystemTime(Date.now() - 60_000);
      await sent[0]?.cut();
      expect(storedDeletes()).toHaveLength(1);
      await sent[1]?.cut();
      expect(getPendingDeletes().failures).toEqual(failed);
    });

    it('sends once more what failed with no answer, then gives up', async () => {
      const sent = answers();
      scheduleDelete(journey(1));
      flushPendingDeletes();
      await sent[0]?.cut();
      expect(sent).toHaveLength(2);
      expect(getPendingDeletes().failures).toEqual([]);
      expect(storedDeletes()).toHaveLength(1);
      await sent[1]?.cut();
      expect(sent).toHaveLength(2);
      expect(getPendingDeletes().failures).toEqual(failed);
      expect(storedDeletes()).toEqual([]);
    });

    it.each([
      ['fails first', ['cut old', 'answer new']],
      ['fails last', ['answer new', 'cut old']],
    ])('back on a page the browser kept, says nothing when the old request %s', async (_, order) => {
      const sent = answers();
      scheduleDelete(journey(1));
      flushPendingDeletes();
      resendStoredDeletes(() => {});
      for (const step of order) await (step === 'cut old' ? sent[0]?.cut() : sent[1]?.answer(204));
      expect(sent).toHaveLength(2);
      expect(getPendingDeletes().failures).toEqual([]);
      expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
      expect(storedDeletes()).toEqual([]);
    });

    it('names the journeys it means, so that a train tracked anew is safe from a second request', async () => {
      const sent = answers();
      const url = '/api/Train/7?journeys=j_1,j_2';
      scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1', 'j_2'] });
      flushPendingDeletes();
      resendStoredDeletes(() => {});
      expect(sent).toHaveLength(2);
      expect(fetchMock).toHaveBeenNthCalledWith(1, url, { method: 'DELETE', keepalive: true });
      expect(fetchMock).toHaveBeenNthCalledWith(2, url, { method: 'DELETE', keepalive: false });
    });

    it('names no more journeys than the api takes', () => {
      const journeys = Array.from({ length: 21 }, (_, n) => `j_${n}`);
      scheduleDelete({ ...journey(7), kind: 'train', journeys });
      flushPendingDeletes();
      expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/Train/7?journeys=${journeys.slice(0, 20).join(',')}`);
    });

    it('shows a train again that a journey keeps, so that it can be stopped again', async () => {
      const kept: ScheduleDeleteInput = { ...journey(7), kind: 'train', onDeleted: vi.fn() };
      const sent = answers();
      scheduleDelete(kept);
      flushPendingDeletes();
      await sent[0]?.answer(204);
      expect(fetchMock.mock.lastCall?.[0]).toBe('/api/Train/7');
      expect(getPendingDeletes().hidden.has('train:7')).toBe(true);
      await sent[1]?.answer(200);
      expect(getPendingDeletes().hidden.has('train:7')).toBe(false);
      expect(kept.onDeleted).toHaveBeenCalledOnce();
      expect(getPendingDeletes().notices).toEqual(stillTracked);
      scheduleDelete(kept);
      expect(getPendingDeletes().pending).toHaveLength(1);
      expect(getPendingDeletes().notices).toEqual([]);
    });

    it("doesn't ask about a train that a 404 said is gone, only its journeys", async () => {
      const sent = answers();
      scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'] });
      flushPendingDeletes();
      await sent[0]?.answer(404);
      expect(sent).toHaveLength(2);
      expect(fetchMock.mock.lastCall?.[0]).toBe('/api/Journeys/j_1');
    });

    it("hides a train's own journeys with it, on the next page too, and brings them back", async () => {
      const sent = answers();
      scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'] });
      expect([...getPendingDeletes().hidden]).toEqual(['train:7', 'journey:j_1']);
      flushPendingDeletes();
      expect(storedDeletes()[0]?.journeys).toEqual(['j_1']);
      expect([...getPendingDeletes().hidden]).toEqual(['train:7', 'journey:j_1']);
      await sent[0]?.answer(500);
      expect([...getPendingDeletes().hidden]).toEqual([]);
    });

    it('says nothing any more once an older request got through after all', async () => {
      const sent = answers();
      const onDeleted = vi.fn();
      scheduleDelete(journey(1, { onDeleted }));
      flushPendingDeletes();
      resendStoredDeletes(() => {});
      await sent[1]?.answer(500);
      expect(getPendingDeletes().failures).toEqual(failed);
      expect(getPendingDeletes().hidden.has('journey:1')).toBe(false);
      await sent[0]?.answer(204);
      expect(getPendingDeletes().failures).toEqual([]);
      expect(getPendingDeletes().hidden.has('journey:1')).toBe(true);
      expect(onDeleted).toHaveBeenCalledOnce();
    });

    it.each([
      ['shows again a journey the api kept, as it has another leg by now', 200, 200, []],
      ['shows only the train again when a journey made since keeps it', 200, 404, ['journey:j_1']],
      ['shows only the journey again when it has another train by now', 404, 200, ['train:7']],
      ['leaves both hidden when they are gone', 404, 404, ['train:7', 'journey:j_1']],
    ])('after stopping tracking, %s', async (_, train, own, hidden) => {
      const sent = answers();
      const onDeleted = vi.fn();
      scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'], onDeleted });
      flushPendingDeletes();
      await sent[0]?.answer(204);
      expect(fetchMock.mock.calls.slice(1).map(([url]) => url)).toEqual(['/api/Train/7', '/api/Journeys/j_1']);
      await sent[1]?.answer(train);
      expect(onDeleted).not.toHaveBeenCalled();
      await sent[2]?.answer(own);
      expect([...getPendingDeletes().hidden]).toEqual(hidden);
      expect(getPendingDeletes().failures).toEqual([]);
      expect(getPendingDeletes().notices).toEqual(train === 200 ? stillTracked : []);
      expect(onDeleted).toHaveBeenCalledOnce();
    });

    describe('on the next page', () => {
      /** Sends it again there, and answers with a 204. */
      async function next() {
        const onChanged = vi.fn();
        scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'] });
        answers();
        flushPendingDeletes();
        const sent = answers();
        resendStoredDeletes(onChanged);
        await sent[0]?.answer(204);
        return { sent, onChanged };
      }

      it.each([
        ["doesn't refresh when only the train is kept", 200, 404, 0],
        ['refreshes when a journey is kept too', 200, 200, 1],
        ['refreshes when both are gone, as they may only just be', 404, 404, 1],
      ])('%s', async (_, train, own, refreshes) => {
        const { sent, onChanged } = await next();
        await sent[1]?.answer(train);
        await sent[2]?.answer(own);
        expect(onChanged).toHaveBeenCalledTimes(refreshes);
      });

      it("refreshes when it can't be told what is kept", async () => {
        const { sent, onChanged } = await next();
        await sent[1]?.answer(503);
        await sent[2]?.answer(404);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(onChanged).not.toHaveBeenCalled();
        await sent[3]?.answer(503);
        expect(onChanged).toHaveBeenCalledOnce();
        expect(getPendingDeletes().notices).toEqual([]);
      });

      it('waits for a slow answer before it decides', async () => {
        const { sent, onChanged } = await next();
        await sent[2]?.answer(404);
        await vi.advanceTimersByTimeAsync(4_000);
        await sent[1]?.answer(200);
        expect(getPendingDeletes().notices).toEqual(stillTracked);
        expect(onChanged).not.toHaveBeenCalled();
      });
    });

    describe('when the api is slow to say whether a train and its journey are gone', () => {
      const onDeleted = vi.fn();
      const hidden = () => [...getPendingDeletes().hidden];
      /** Stops tracking, and answers that but not the question. */
      async function stop() {
        onDeleted.mockClear();
        const sent = answers();
        scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'], onDeleted });
        flushPendingDeletes();
        await sent[0]?.answer(204);
        return sent;
      }

      it.each([
        ['shows them again if they are there after all', 200, [], 2],
        ['leaves them hidden if they are gone', 404, ['train:7', 'journey:j_1'], 1],
      ])('refreshes after two seconds, and %s', async (_, status, rows, refreshes) => {
        const sent = await stop();
        const loggedOut = vi.fn();
        void settlePendingDeletes().then(loggedOut);
        await vi.advanceTimersByTimeAsync(1_999);
        expect(onDeleted).not.toHaveBeenCalled();
        expect(loggedOut).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(onDeleted).toHaveBeenCalledOnce();
        expect(loggedOut).toHaveBeenCalledOnce();
        expect(hidden()).toEqual(['train:7', 'journey:j_1']);
        await sent[1]?.answer(status);
        await sent[2]?.answer(status);
        expect(hidden()).toEqual(rows);
        expect(onDeleted).toHaveBeenCalledTimes(refreshes);
      });

      it.each([
        ['shows the journey again if it is there', 200, ['train:7']],
        ['leaves it hidden if it is gone', 404, ['train:7', 'journey:j_1']],
        ['leaves it to the refresh if that fails too', 503, ['train:7']],
      ])('asks once more after a failure, and %s', async (_, status, rows) => {
        const sent = await stop();
        await sent[1]?.answer(404);
        await sent[2]?.cut();
        expect(hidden()).toEqual(['train:7', 'journey:j_1']);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(fetchMock).toHaveBeenCalledTimes(4);
        await sent[3]?.answer(status);
        expect(hidden()).toEqual(rows);
        expect(onDeleted).toHaveBeenCalledTimes(rows.length === 1 ? 2 : 1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(fetchMock).toHaveBeenCalledTimes(4);
      });

      it('gives up on an answer after five seconds, and asks once more', async () => {
        const asked: RequestInit[] = [];
        onDeleted.mockClear();
        fetchMock.mockImplementation((_: string, init: RequestInit) => {
          if (init.method === 'DELETE') return Promise.resolve(new Response(null, { status: 204 }));
          asked.push(init);
          return new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        });
        scheduleDelete({ ...journey(7), kind: 'train', onDeleted });
        flushPendingDeletes();
        await vi.advanceTimersByTimeAsync(4_999);
        expect(asked[0]?.signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(asked[0]?.signal?.aborted).toBe(true);
        await vi.advanceTimersByTimeAsync(2_000 + 5_000);
        expect(asked).toHaveLength(2);
        expect(hidden()).toEqual([]);
        expect(getPendingDeletes().notices).toEqual([]);
        expect(onDeleted).toHaveBeenCalledTimes(2);
      });
    });

    it('logging out waits for a delete already sent', async () => {
      const sent = answers();
      scheduleDelete(journey(1));
      await vi.advanceTimersByTimeAsync(DELETE_UNDO_WINDOW_MS);
      const done = vi.fn();
      void settlePendingDeletes().then(done);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(done).not.toHaveBeenCalled();
      await sent[0]?.answer(204);
      expect(done).toHaveBeenCalledOnce();
    });

    it('logging out waits for the answer, but not for ever', async () => {
      fetchMock.mockReturnValue(new Promise(() => {}));
      scheduleDelete(journey(1));
      const done = vi.fn();
      void settlePendingDeletes().then(done);
      expect(fetchMock).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toHaveBeenCalledOnce();
    });
  });
});
