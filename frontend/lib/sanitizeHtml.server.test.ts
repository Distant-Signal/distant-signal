// @vitest-environment node
import { createRequire } from 'node:module';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// On the server every sanitize call shares isomorphic-dompurify's one jsdom
// window, for the life of the process. Anything a call leaves on that window
// is never freed (issue #462), so no call may add a listener to it.

// jsdom ships no types; this is the part used here.
interface JsdomInstance {
  window: Window;
}
// The copy isomorphic-dompurify loads, which need not be the one the tests
// run on.
const sanitizerRequire = createRequire(createRequire(import.meta.url).resolve('isomorphic-dompurify'));
const { JSDOM } = sanitizerRequire('jsdom') as {
  JSDOM: { new (html: string): JsdomInstance; prototype: JsdomInstance };
};

const windowGetter = Object.getOwnPropertyDescriptor(JSDOM.prototype, 'window');
const listenersAdded: string[] = [];
const watched = new Set<object>();

beforeAll(() => {
  vi.spyOn(JSDOM.prototype, 'window', 'get').mockImplementation(function (this: JsdomInstance) {
    const window = windowGetter?.get?.call(this) as Window;
    if (!watched.has(window)) {
      watched.add(window);
      const add = window.addEventListener.bind(window) as (...args: unknown[]) => void;
      window.addEventListener = (...args: unknown[]) => {
        listenersAdded.push(String(args[0]));
        add(...args);
      };
    }
    return window;
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

const HTML =
  '<h2>Lifts</h2><p>Call 0345 077 4224 or see <a href="https://www.example.com/help">https://www.example.com/help</a></p>';

it('leaves no listener on the shared jsdom window', async () => {
  // Imported here so that the module's window is created under the spy.
  const { sanitizeDescription, sanitizeRichText } = await import('./sanitizeHtml');

  // The sanitizer's own window is watched, and the spy sees its listeners.
  expect(watched.size).toBe(1);
  for (const window of watched) (window as Window).addEventListener('click', () => undefined);
  expect(listenersAdded).toEqual(['click']);
  listenersAdded.length = 0;

  for (let i = 0; i < 3; i++) {
    expect(sanitizeDescription(HTML)).toContain('target="_blank"');
    const rich = sanitizeRichText(HTML);
    expect(rich).toContain('<strong>Lifts</strong>');
    expect(rich).toContain('href="tel:03450774224"');
    expect(rich).toContain('title="https://www.example.com/help"');
  }
  expect(listenersAdded).toEqual([]);
});
