/** One property of an element's own `style`, as written.
 *
 * Mantine sets its colours and sizes there as `var(...)`. `toHaveStyle`
 * reads the computed style, which has the variables replaced, and a unit
 * test does not load the stylesheet that defines them. */
export function inlineStyle(element: Element | null, property: string): string {
  if (!(element instanceof HTMLElement)) throw new Error('inlineStyle: no element');
  return element.style.getPropertyValue(property);
}
