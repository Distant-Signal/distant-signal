import { NotFoundPage } from '@/components/NotFoundPage';

export default function IncidentNotFound() {
  return (
    <NotFoundPage
      title="Incident not found"
      cause="No incident has that ID. Check the link, or search the incidents."
      wayOut={{ href: '/incidents', label: 'Search the incidents' }}
    />
  );
}
