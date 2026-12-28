import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forMetadata, METADATA_PREVIEW_MS } from './metadataPreview';

describe('forMetadata', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('gives the answer, or the failure, of a read that is in time', async () => {
    await expect(forMetadata(Promise.resolve('card'))).resolves.toBe('card');
    await expect(forMetadata(Promise.reject(new Error('api down')))).rejects.toThrow('api down');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives up on a read that hangs, so the fallback applies', async () => {
    const card = forMetadata(new Promise<string>(() => {})).catch(() => null);
    const settled = vi.fn();
    void card.then(settled);
    await vi.advanceTimersByTimeAsync(METADATA_PREVIEW_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(null);
  });

  it('leaves a slow read to finish, whichever way it ends', async () => {
    let fail: (error: Error) => void = () => {};
    const read = new Promise<string>((_resolve, reject) => (fail = reject));
    const card = forMetadata(read).catch(() => null);
    await vi.advanceTimersByTimeAsync(METADATA_PREVIEW_MS);
    await expect(card).resolves.toBeNull();
    // Not an unhandled rejection, which would fail this run.
    fail(new Error('timed out'));
    await vi.advanceTimersByTimeAsync(0);
  });
});
