import type { SupabaseClient } from "@supabase/supabase-js";

// Where pros work (their business address and map pin), for Explore and for
// offers on a request. Addresses are private on `profiles` (a client's home
// address lives in the same columns), so pros' come from pro_locations(),
// which only returns professionals and shops.
export type ProLocation = {
  formatted_address: string | null;
  location_lat: number | null;
  location_lng: number | null;
  location_place_id: string | null;
};

export async function withProLocations<T extends { id: string }>(
  supabase: SupabaseClient,
  rows: T[]
): Promise<(T & ProLocation)[]> {
  if (!rows.length) return [];
  const { data } = await supabase.rpc("pro_locations", { ids: rows.map((r) => r.id) });
  const byId = new Map(((data || []) as (ProLocation & { id: string })[]).map((l) => [l.id, l]));
  return rows.map((r) => {
    const l = byId.get(r.id);
    return {
      ...r,
      formatted_address: l?.formatted_address ?? null,
      location_lat: l?.location_lat ?? null,
      location_lng: l?.location_lng ?? null,
      location_place_id: l?.location_place_id ?? null,
    };
  });
}
