import type { Locator, Page } from '@playwright/test';

// Checks for small phones, shared by the specs that sweep narrow widths.

/** The small phones the layout must hold at. */
export const PHONE_WIDTHS = [320, 360, 390] as const;

/** Elements wider than the viewport that nothing scrolls: content a reader
 * at 400% zoom can't reach without scrolling the page sideways, or that is
 * cut off outright. An element inside its own horizontally scrolling or
 * clipping container (a table, a code block, a carousel) is that
 * container's business and is not reported. */
export async function clippedOrOverflowing(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > vw + 1) {
      out.push(`page scrolls horizontally: scrollWidth ${document.documentElement.scrollWidth} > ${vw}`);
    }
    const scrolls = (el: Element) => {
      const s = getComputedStyle(el);
      return ['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX);
    };
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1 || r.right <= vw + 1) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || s.position === 'fixed') continue;
      let contained = false;
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        if (scrolls(p) && p.getBoundingClientRect().right <= vw + 1) {
          contained = true;
          break;
        }
      }
      if (contained) continue;
      const label = `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(' ')[0]}`;
      out.push(`${label} right=${Math.round(r.right)} > ${vw}: ${el.textContent.trim().slice(0, 40)}`);
      if (out.length >= 10) break;
    }
    return out;
  });
}

/** Text inside `root` that its own box hides: an ellipsis, a line clamp or a
 * plain clip, and a field whose value is wider than the field. */
export async function cutText(root: Locator): Promise<string[]> {
  return root.evaluateAll((roots) => {
    const out: string[] = [];
    for (const el of roots.flatMap((r) => [r, ...Array.from(r.querySelectorAll('*'))])) {
      const box = el.getBoundingClientRect();
      // Zero-size or a visually hidden 1px box.
      if (box.width <= 1 || box.height <= 1) continue;
      const s = getComputedStyle(el);
      const hides = (overflow: string) => overflow === 'hidden' || overflow === 'clip';
      const wide = el.scrollWidth > el.clientWidth + 1;
      const tall = el.scrollHeight > el.clientHeight + 1;
      if (el instanceof HTMLInputElement) {
        if (wide) out.push(`field: ${el.value}`);
        continue;
      }
      if (el.textContent.trim() === '') continue;
      const clamped = s.webkitLineClamp !== '' && s.webkitLineClamp !== 'none';
      if ((wide && hides(s.overflowX)) || (tall && clamped)) out.push(el.textContent.trim().slice(0, 80));
    }
    return out;
  });
}

/** Words inside `root` split over two lines. A hyphen or a slash is a fair
 * place to break, so the parts either side count as words. */
export async function brokenWords(root: Locator): Promise<string[]> {
  return root.evaluateAll((roots) => {
    const out: string[] = [];
    for (const r of roots) {
      const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = node.parentElement;
        if (!parent || parent.getBoundingClientRect().width <= 1) continue;
        for (const match of (node.textContent ?? '').matchAll(/[^\s/-]+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const lines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top)));
          if (lines.size > 1) out.push(match[0]);
        }
      }
    }
    return out;
  });
}
