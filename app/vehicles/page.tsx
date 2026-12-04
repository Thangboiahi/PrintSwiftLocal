import { redirect } from 'next/navigation';

/**
 * Pass 1 route consolidation: `/vehicles` is now the Vehicles tab of the unified
 * Bookings hub. `q` / `type` deep-link params are preserved.
 * (`/vehicles/[id]` detail pages are unchanged.)
 */
interface VehiclesPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function readSingleParam(
  raw: string | string[] | undefined
): string | undefined {
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

export default async function VehiclesIndexPage({
  searchParams,
}: VehiclesPageProps) {
  const params = await searchParams;
  const next = new URLSearchParams({ tab: 'vehicles' });
  const q = readSingleParam(params?.q)?.trim();
  const type = readSingleParam(params?.type)?.trim().toLowerCase();
  if (q) next.set('q', q);
  if (type && type !== 'all') next.set('type', type);
  redirect(`/bookings?${next.toString()}`);
}
