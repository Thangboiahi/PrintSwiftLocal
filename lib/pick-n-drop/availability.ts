import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * v28a — server-side Pick N Drop availability gate.
 *
 * Mirrors the client `PickNDropPanel` rules so a disabled mode or vehicle class can
 * never be booked through a crafted request:
 *   1. global `pnd_service_modes.is_enabled`
 *   2. hub `service_hubs.pnd_enabled_modes`
 *   3. class `vehicle_types.is_active` + `supported_modes`
 *   4. hub rate `hub_vehicle_rates.is_enabled_in_hub` + `enabled_modes`
 *
 * Every lookup is tolerant of a database that has not run the v28a migration yet
 * (missing table / column ⇒ that rule is skipped). Returns an error message, or
 * `null` when the booking is allowed.
 */
const MODE_LABELS: Record<string, string> = {
  parcel: 'Parcel',
  passenger: 'Ride (Taxi)',
  gas: 'LPG Gas',
};

function modeList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((m) => {
    const v = String(m || '').trim().toLowerCase();
    return v === 'ride' || v === 'taxi' ? 'passenger' : v === 'lpg' ? 'gas' : v;
  });
}

export async function checkPndAvailability(
  supabase: SupabaseClient,
  params: { hubId: string | null; vehicleTypeId: string | null; serviceMode: string }
): Promise<string | null> {
  const { hubId, vehicleTypeId, serviceMode } = params;
  const label = MODE_LABELS[serviceMode] || serviceMode;
  const isUuid = (v: string | null) =>
    Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v));

  const [modeRes, hubRes, vtRes, rateRes] = await Promise.all([
    supabase.from('pnd_service_modes').select('mode, is_enabled').eq('mode', serviceMode).maybeSingle(),
    isUuid(hubId)
      ? supabase.from('service_hubs').select('*').eq('id', hubId as string).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isUuid(vehicleTypeId)
      ? supabase
          .from('vehicle_types')
          .select('id, name, is_active, supported_modes')
          .eq('id', vehicleTypeId as string)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    isUuid(hubId) && isUuid(vehicleTypeId)
      ? supabase
          .from('hub_vehicle_rates')
          .select('*')
          .eq('hub_id', hubId as string)
          .eq('vehicle_type_id', vehicleTypeId as string)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const modeRow = !modeRes.error ? (modeRes.data as { is_enabled?: boolean } | null) : null;
  if (modeRow && modeRow.is_enabled === false) {
    return `${label} is temporarily unavailable. Please choose another mode.`;
  }

  const hubRow = !hubRes.error ? (hubRes.data as Record<string, unknown> | null) : null;
  const hubModes = hubRow ? modeList(hubRow.pnd_enabled_modes) : null;
  if (hubModes && !hubModes.includes(serviceMode)) {
    return `${label} is not available in ${String(hubRow?.name || 'this hub')} right now.`;
  }

  const vtRow = !vtRes.error
    ? (vtRes.data as { name?: string; is_active?: boolean; supported_modes?: unknown } | null)
    : null;
  if (vtRow) {
    if (vtRow.is_active === false) {
      return `${vtRow.name || 'This vehicle class'} is not available right now.`;
    }
    const classModes = modeList(vtRow.supported_modes);
    if (classModes && !classModes.includes(serviceMode)) {
      return `${vtRow.name || 'This vehicle class'} does not serve ${label}.`;
    }
  }

  const rateRow = !rateRes.error ? (rateRes.data as Record<string, unknown> | null) : null;
  if (rateRow) {
    if (rateRow.is_enabled_in_hub === false) {
      return `${vtRow?.name || 'This vehicle class'} is not available in this hub right now.`;
    }
    const rateModes = modeList(rateRow.enabled_modes);
    if (rateModes && !rateModes.includes(serviceMode)) {
      return `${vtRow?.name || 'This vehicle class'} does not serve ${label} in this hub.`;
    }
  }

  return null;
}
