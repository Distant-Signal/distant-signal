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
    expect(fetchMock).toHaveBeenCalledWith('/api/Train/7', { method: 'DELETE', keepalive: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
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

    it("doesn't send a train again that a bigger journey keeps: its id could be tracked anew", async () => {
      const sent = answers();
      scheduleDelete({ ...journey(7), kind: 'train', keepsId: true });
      flushPendingDeletes();
      expect(storedDeletes()).toEqual([]);
      await sent[0]?.cut();
      resendStoredDeletes(() => {});
      expect(sent).toHaveLength(1);
      expect(getPendingDeletes().failures[0]?.key).toBe('train:7');
    });

    it('lets a train that a bigger journey keeps be stopped again', async () => {
      const kept: ScheduleDeleteInput = { ...journey(7), kind: 'train', keepsId: true };
      const sent = answers();
      scheduleDelete(kept);
      flushPendingDeletes();
      expect(getPendingDeletes().hidden.has('train:7')).toBe(true);
      await sent[0]?.answer(204);
      expect(getPendingDeletes().hidden.has('train:7')).toBe(false);
      scheduleDelete(kept);
      expect(getPendingDeletes().pending).toHaveLength(1);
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
      ['shows again a journey the api kept, as it has another leg by now', 200, ['train:8']],
      ['leaves the journey hidden when it is gone', 404, ['train:7', 'journey:j_1', 'train:8']],
    ])('after stopping tracking, %s', async (_, status, hidden) => {
      const sent = answers();
      const onDeleted = vi.fn();
      scheduleDelete({ ...journey(7), kind: 'train', journeys: ['j_1'], onDeleted });
      scheduleDelete({ ...journey(8), kind: 'train' });
      flushPendingDeletes();
      await sent[1]?.answer(204);
      await sent[0]?.answer(204);
      expect(fetchMock).toHaveBeenLastCalledWith('/api/Journeys/j_1');
      await sent[2]?.answer(status);
      expect([...getPendingDeletes().hidden]).toEqual(hidden);
      expect(getPendingDeletes().failures).toEqual([]);
      expect(onDeleted).toHaveBeenCalledOnce();
    });

    describe("a train's own journey, when the api is slow to say whether it is gone", () => {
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
        ['shows it and the train again if it is there after all', 200, [], 2],
        ['leaves it hidden if it is gone', 404, ['train:7', 'journey:j_1'], 1],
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
        expect(hidden()).toEqual(rows);
        expect(onDeleted).toHaveBeenCalledTimes(refreshes);
      });

      it.each([
        ['shows it again if it is there', 200, []],
        ['leaves it hidden if it is gone', 404, ['train:7', 'journey:j_1']],
        ['leaves it to the refresh if that fails too', 503, []],
      ])('asks once more after a failure, and %s', async (_, status, rows) => {
        const sent = await stop();
        await sent[1]?.cut();
        expect(hidden()).toEqual(['train:7', 'journey:j_1']);
        await vi.advanceTimersByTimeAsync(2_000);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        await sent[2]?.answer(status);
        expect(hidden()).toEqual(rows);
        expect(onDeleted).toHaveBeenCalledTimes(rows.length === 0 ? 2 : 1);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(fetchMock).toHaveBeenCalledTimes(3);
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
