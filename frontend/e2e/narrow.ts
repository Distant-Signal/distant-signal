import { expect, type Locator, type Page } from '@playwright/test';

// Checks for small phones, shared by the specs that sweep narrow widths.

/** The small phones the layout must hold at. */
export const PHONE_WIDTHS = [320, 360, 390] as const;

/** The most a visually hidden box measures: 1px, which is set in rem, so 2px
 * with 200% text. */
const HIDDEN_BOX_PX = 2;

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
  return root.evaluateAll((roots, hiddenBox) => {
    const out: string[] = [];
    for (const el of roots.flatMap((r) => [r, ...Array.from(r.querySelectorAll('*'))])) {
      const box = el.getBoundingClientRect();
      // Zero-size or visually hidden.
      if (box.width <= hiddenBox || box.height <= hiddenBox) continue;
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
  }, HIDDEN_BOX_PX);
}

/** Buttons whose label they hide part of, in width or in height. */
export async function cutButtons(buttons: Locator): Promise<string[]> {
  const cut = await cutText(buttons);
  const short = await buttons.evaluateAll((els) =>
    els
      .filter((el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1)
      .map((el) => `${el.textContent.trim().slice(0, 80)}: ${el.scrollHeight}px in ${el.clientHeight}px`),
  );
  return [...cut, ...short];
}

/** What large text breaks: sideways scrolling, and cut labels of buttons and
 * segmented controls, in a dialog too. */
export async function largeTextProblems(page: Page): Promise<string[]> {
  return [
    ...(await clippedOrOverflowing(page)),
    ...(await cutButtons(page.locator('.mantine-Button-root'))),
    ...(await cutText(page.locator('.mantine-SegmentedControl-root'))),
  ];
}

/** Sets the page's text size on `<html>`: every rem grows, and so do the
 * breakpoints of container queries. Media queries stay as they were; they
 * would grow too with the browser's own default font size, which a test can't
 * set. */
export async function setTextSize(page: Page, percent: number): Promise<void> {
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = `${size}%`;
  }, percent);
}

/** Visible text that sticks out of its own row, so that the row's list cuts
 * it off or the next column covers it. */
export async function outsideRow(rows: Locator): Promise<string[]> {
  return rows.evaluateAll((items, hiddenBox) => {
    const out: string[] = [];
    for (const item of items) {
      const box = item.getBoundingClientRect();
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if ((node.textContent ?? '').trim() === '') continue;
        const parent = node.parentElement?.getBoundingClientRect();
        if (!parent || parent.width <= hiddenBox) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        if (text.width === 0) continue;
        if (text.left < box.left - 1 || text.right > box.right + 1) out.push((node.textContent ?? '').trim());
      }
    }
    return out;
  }, HIDDEN_BOX_PX);
}

/** Runs `check` with `text` in place of what `target` says, on a page that
 * may render again at any moment: the edit is made afresh for each try, and
 * a try only counts if the edit was still there at the end of it. */
export async function withText(target: Locator, text: string, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    const edited = await target.evaluateAll((els, value) => {
      for (const el of els) {
        const nodes = Array.from(el.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE);
        nodes.sort((a, b) => (b.textContent ?? '').length - (a.textContent ?? '').length);
        if (nodes[0]) nodes[0].textContent = value;
      }
      return els.length;
    }, text);
    expect(edited).toBeGreaterThan(0);
    await check();
    expect((await target.allTextContents()).filter((now) => !now.includes(text))).toEqual([]);
  }).toPass({ timeout: 15_000 });
}

/** Words inside `root` split over two lines. A hyphen or a slash is a fair
 * place to break, so the parts either side count as words. */
export async function brokenWords(root: Locator): Promise<string[]> {
  return root.evaluateAll((roots, hiddenBox) => {
    const out: string[] = [];
    for (const r of roots) {
      const walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = node.parentElement;
        if (!parent || parent.getBoundingClientRect().width <= hiddenBox) continue;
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
  }, HIDDEN_BOX_PX);
}
