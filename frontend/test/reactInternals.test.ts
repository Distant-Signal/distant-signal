import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The browser tests' `waitUntilHydrated` (e2e/a11y-helpers.ts) makes the check
// React makes in `getNearestMountedFiber`. Read from Next's own copy of
// React, the one the app runs, not `node_modules/react-dom`.
it('React still tells by these flags whether an element is on the page', () => {
  const react = readFileSync('node_modules/next/dist/compiled/react-dom/cjs/react-dom-client.production.js', 'utf8');
  const check = /function getNearestMountedFiber\(fiber\) \{[\s\S]*?\n\}/.exec(react)?.[0];
  expect(check).toContain('flags & 4098');
  expect(check).toContain('.alternate');
  expect(check).toContain('.return');
});
