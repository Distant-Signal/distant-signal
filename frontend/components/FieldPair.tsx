import type { ReactNode } from 'react';
import { SimpleGrid } from '@mantine/core';

/** Two form fields side by side (From and To, earliest and latest), one
 * above the other below `xs`: half a phone's width, less a field's clear and
 * picker buttons, shows only "London Kin" or "08:5". */
export function FieldPair({ children }: { children: ReactNode }) {
  return <SimpleGrid cols={{ base: 1, xs: 2 }}>{children}</SimpleGrid>;
}
