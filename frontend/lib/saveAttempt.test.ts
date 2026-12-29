import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postSave, type LastSave } from './saveAttempt';

const LOST = new TypeError('Failed to fetch');
const fetchMock = vi.fn<typeof fetch>();
const keys = () => fetchMock.mock.calls.map(([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']);

describe('postSave', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Sends each of `saves`, answered by a status, or lost. */
  async function send(...saves: [answer: number | 'lost', path: string, request: object][]) {
    const last: LastSave = { current: null };
    for (const [answer, path, request] of saves) {
      if (answer === 'lost') fetchMock.mockRejectedValueOnce(LOST);
      else fetchMock.mockResolvedValueOnce(new Response(null, { status: answer }));
      await postSave(last, path, request).catch(() => undefined);
    }
    return keys();
  }

  it('posts the request as JSON with a key', async () => {
    await send([200, '/a', { leg: 1 }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect([url, init?.method, init?.body]).toEqual(['/a', 'POST', '{"leg":1}']);
    expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(keys()[0]).toMatch(/^\S{8,}$/);
  });

  it.each([['lost' as const], [503], [500], [408], [409]])('keeps the key after %s', async (answer) => {
    const [first, second] = await send([answer, '/a', { leg: 1 }], [200, '/a', { leg: 1 }]);
    expect(second).toBe(first);
  });

  it.each([[400], [401], [404], [422], [429]])('has a new key after a %i', async (answer) => {
    const [first, second] = await send([answer, '/a', { leg: 1 }], [200, '/a', { leg: 1 }]);
    expect(second).not.toBe(first);
  });

  it('keeps the key of a save that may have been made, though its retry is refused', async () => {
    const sent = await send(['lost', '/a', { leg: 1 }], [429, '/a', { leg: 1 }], [200, '/a', { leg: 1 }]);
    expect(new Set(sent).size).toBe(1);
  });

  it('has a new key once anything changes, and for good', async () => {
    const [first, other, back, elsewhere] = await send(
      ['lost', '/a', { leg: 1 }],
      ['lost', '/a', { leg: 2 }],
      ['lost', '/a', { leg: 1 }],
      ['lost', '/b', { leg: 1 }],
    );
    expect(new Set([first, other, back, elsewhere]).size).toBe(4);
  });

  it('has a new key once the caller has read an answer, and not before', async () => {
    const last: LastSave = { current: null };
    fetchMock.mockImplementation(async () => new Response('{}'));
    await postSave(last, '/a', {});
    await postSave(last, '/a', {});
    last.current = null;
    await postSave(last, '/a', {});
    expect(keys()[1]).toBe(keys()[0]);
    expect(keys()[2]).not.toBe(keys()[0]);
  });
});
