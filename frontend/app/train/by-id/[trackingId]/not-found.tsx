import { NotFoundPage } from '@/components/NotFoundPage';

export default function TrackedTrainByIdNotFound() {
  return (
    <NotFoundPage
      title="Tracked train not found"
      cause="This tracked train doesn't exist, or it's been removed."
      wayOut={{ href: '/track', label: 'Track a train' }}
    />
  );
}
