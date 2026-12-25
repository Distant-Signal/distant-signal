import type { ReactNode } from 'react';
import classes from './InlineList.module.css';

/** Short items in a row with a dot between them, wrapping as they need to.
 * The dots are drawn in CSS: never at the start or end of a line, and never
 * read out. */
export function InlineList({ items }: { items: readonly { key: string; content: ReactNode }[] }) {
  return (
    <ul className={classes.list}>
      {items.map((item) => (
        <li key={item.key}>{item.content}</li>
      ))}
    </ul>
  );
}
