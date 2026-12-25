import { NotFoundPage } from '@/components/NotFoundPage';

/** A UID and date with no train: a mistyped UID on the Trains section's
 * headcode-or-UID lookup lands here, so the first way out is back to it. */
export default function TrainByUidNotFound() {
  return (
    <NotFoundPage
      title="Train not found"
      cause="We have no train with that UID on that date."
      wayOut={{ href: '/trains', label: 'Look up a train' }}
    />
  );
}
