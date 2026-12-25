// @vitest-environment node
import { expect, it } from 'vitest';
import { sanitizeDescription, sanitizeRichText } from './sanitizeHtml';

// The exact output for hostile and malformed feed text, on the server's
// jsdom. A change here is a change to what reaches the page: read it before
// updating the snapshot.

const HOSTILE = [
  // Scripts, event attributes and embedded documents.
  '<script>alert(1)</script><p onclick="alert(1)">x</p><img src=x onerror=alert(1)>',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe><object data="javascript:x"></object><p>y</p>',
  // Link schemes.
  '<a href="javascript:alert(1)">a</a><a href="java&#9;script:alert(1)">b</a><a href="JaVaScRiPt&colon;alert(1)">c</a>',
  '<a href="data:text/html,<script>alert(1)</script>">a</a><a href="//evil.example/x">b</a><a href="/x">c</a>',
  '<a href="https://e.example/" target="_self" rel="opener" onclick="x()" style="x">x</a>',
  // SVG and MathML, with links inside them.
  '<svg onload=alert(1)><a href="javascript:alert(1)"><text>0345 077 4224</text></a></svg>',
  '<svg><foreignObject><a href="https://e.example">0345 077 4224</a><h2>x</h2></foreignObject></svg>',
  '<math><a href="https://e.example">https://e.example</a></math>',
  // Mutation XSS.
  '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
  '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
  '<svg></p><style><a id="</style><img src=1 onerror=alert(1)>">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
  '<select><template><style><!--</template><a href="https://e.example">--></style><img onerror=x src=x></a></select>',
  // Clobbered DOM properties.
  '<form><input name=attributes><input name=parentNode><a href="https://e.example">z</a></form>',
  // Nested and malformed tags around what the sanitizers rewrite.
  '<a href="https://a.example"><a href="https://b.example">nested</a></a>',
  '<a href="https://a.example"><h2>0345 077 4224</h2></a>',
  '<a href="javascript:x"><b>0345 077 4224</b></a> 0345 077 4224',
  '<h1><ul><li><h2>in<h3>x</h3></h2></li></ul></h1>',
  '<h2><a href="https://e.example">https://e.example</a> 020 7946 0958</h2>',
  '<p><strong><em>open</a></h2><b',
];

// A frameset replaces the page's body, so DOMPurify returns null.
it.each(['<frameset></frameset>', '<frameset><frame></frameset><p>x</p>'])('gives no text for %s', (html) => {
  expect(sanitizeDescription(html)).toBe('');
  expect(sanitizeRichText(html)).toBe('');
});

// Our own CSS acts on data attributes: `data-visually-hidden`
// hides text on screen.
it('drops data attributes', () => {
  const html = '<p data-visually-hidden data-x="1">x <a data-icon="x" href="https://e.example">y</a></p>';
  for (const out of [sanitizeDescription(html), sanitizeRichText(html)]) {
    expect(out).toMatch(/^<p>x <a href="https:\/\/e\.example" target="_blank" rel="noopener">y /);
  }
});

// Feed text can't hide itself from a screen reader or rename a link. The
// marker is added after DOMPurify, so it keeps its own attributes.
it('drops aria attributes from the text but not from the new-tab marker', () => {
  const html =
    '<p aria-hidden="true" role="none">x <a aria-label="Log in" aria-describedby="y" href="https://e.example">y</a></p>';
  for (const out of [sanitizeDescription(html), sanitizeRichText(html)]) {
    expect(out).toBe(`<p>x <a href="https://e.example" target="_blank" rel="noopener">y ${MARKER}</a></p>`);
  }
  expect(MARKER).toContain('aria-hidden="true"');
  expect(MARKER).toContain('data-visually-hidden=""');
});

/** The new-tab marker the sanitizers add to a link: long, and always the same. */
const MARKER =
  '<span data-external-link-marker="" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="0.9em" height="0.9em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon="external-link"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></span><span data-visually-hidden="">(opens in a new tab)</span>';

it.each(HOSTILE)('sanitizes %s', (html) => {
  const short = (out: string) => out.replaceAll(MARKER, '[marker]');
  expect({
    description: short(sanitizeDescription(html)),
    richText: short(sanitizeRichText(html)),
  }).toMatchSnapshot();
});
