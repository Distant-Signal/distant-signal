/** How long a page's metadata waits for a preview read. The page waits for
 * its metadata (next.config.mjs, `htmlLimitedBots`), and what these reads
 * give it, a version in the preview image's URL or operators' names in a
 * description, is not worth more. */
export const METADATA_PREVIEW_MS = 500;

/** `read`, a preview read (`getPreview...` in lib/api.ts) made only for a
 * page's metadata, or a rejection once [`METADATA_PREVIEW_MS`] are up: the
 * caller's fallback for a failed read then applies. A slow read is left
 * running, so its answer is cached for the next view. */
export async function forMetadata<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`preview read took over ${METADATA_PREVIEW_MS} ms`));
    }, METADATA_PREVIEW_MS);
  });
  try {
    return await Promise.race([read, tooSlow]);
  } finally {
    clearTimeout(timer);
  }
}
