import { NotFoundPage } from '@/components/NotFoundPage';

/** An unknown tram or metro network, line or stop, or a network we don't show yet. */
export default function TransitNotFound() {
  return (
    <NotFoundPage
      title="Not found"
      cause="We don't have a tram or metro network, line or stop at this address."
      wayOut={{ href: '/lines', label: 'Browse all lines' }}
    />
  );
}
