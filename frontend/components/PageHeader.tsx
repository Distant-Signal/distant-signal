import type { ReactNode } from 'react';
import { Stack, Title } from '@mantine/core';
import classes from './PageHeader.module.css';

/** The top of a detail page (a station, line, stop or journey): its name, the pin
 * and share buttons level with the name's first line, then whatever says
 * more about it (`children`: status first, then links). A long name wraps
 * beside the buttons instead of pushing them to a row of their own. */
export function PageHeader({
  title,
  mark,
  actions,
  children,
}: {
  title: ReactNode;
  /** A line's colour, before the name. */
  mark?: ReactNode;
  /** `PinToggle` where there is one, then `ShareButton`. */
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Stack gap="xs">
      <div className={classes.header}>
        <div className={classes.title}>
          {mark}
          <Title order={1}>{title}</Title>
        </div>
        {actions}
      </div>
      {children}
    </Stack>
  );
}
