import { NotFoundPage } from '@/components/NotFoundPage';

export default function StationNotFound() {
  return (
    <NotFoundPage
      title="Station not found"
      cause="No National Rail station matches that code. Station codes are three letters, like WOK or EUS."
      wayOut={{ href: '/stations', label: 'Look up a station' }}
    />
  );
}
