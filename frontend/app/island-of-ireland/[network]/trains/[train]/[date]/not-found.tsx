import { NotFoundPage } from '@/components/NotFoundPage';
import { IRELAND_PATH } from '@/lib/ireland';

/** A train no departure board has shown on that date (or an address that
 * can't be one): we don't make up a page for a train we haven't seen. */
export default function IrelandTrainNotFound() {
  return (
    <NotFoundPage
      title="We haven't seen this train"
      cause="No departure board has shown this train on that date. A train appears once it's due at a station in the next 90 minutes."
      wayOut={{ href: IRELAND_PATH, label: 'See Ireland and Northern Ireland' }}
    />
  );
}
