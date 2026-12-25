import { NotFoundPage } from '@/components/NotFoundPage';

/** An unknown Irish network, line or station, or every one of them while
 * the Irish feeds are off. */
export default function IrelandNotFound() {
  return (
    <NotFoundPage
      title="Not found"
      cause="We don't have an Irish network, line or station at this address."
      wayOut={{ href: '/lines', label: 'Browse all lines' }}
    />
  );
}
