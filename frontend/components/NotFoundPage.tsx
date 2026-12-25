import type { ReactNode } from 'react';
import { Group, Stack, Text, Title } from '@mantine/core';
import { TextLink } from './TextLink';

const WAYS_OUT = [
  { href: '/', label: 'Go to the home page' },
  { href: '/lines', label: 'Browse all lines' },
  { href: '/stations', label: 'Look up a station' },
];

/** A page for an address with nothing at it: what's missing, why, and three
 * ways out, always. `wayOut` is the closest to what the reader was after and
 * comes first; the shared ones fill the rest. */
export function NotFoundPage({
  title,
  cause,
  wayOut,
  children,
}: {
  title: string;
  cause: ReactNode;
  wayOut?: { href: string; label: string };
  /** One more link ("Log in"). */
  children?: ReactNode;
}) {
  const links = [...(wayOut ? [wayOut] : []), ...WAYS_OUT.filter((link) => link.href !== wayOut?.href)].slice(0, 3);
  return (
    <Stack p="lg" gap="md">
      {/* order={1}, size="h2": see app/error.tsx. */}
      <Title order={1} size="h2">
        {title}
      </Title>
      <Text c="dimmed">{cause}</Text>
      <Group gap="lg">
        {links.map((link) => (
          <TextLink key={link.href} href={link.href} underline="always">
            {link.label}
          </TextLink>
        ))}
        {children}
      </Group>
    </Stack>
  );
}
