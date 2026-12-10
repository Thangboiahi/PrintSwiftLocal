-- =============================================================================
-- v40r: Real Estate 360° tours, colony layouts, road/terrain/rental specs,
--       nearby essentials RPC and extended map summary.
-- Idempotent: safe to replay on the live project (objects already exist there)
-- and on a fresh database.
-- =============================================================================
BEGIN;

-- 1. Colony / layout parent table ------------------------------------------------
CREATE TABLE IF NOT EXISTS public.property_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id uuid NOT NULL REFERENCES public.service_hubs(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  locality_id uuid REFERENCES public.hub_localities(id) ON DELETE SET NULL,
  locality text,
  name text NOT NULL,
  description text,
  parent_boundary_geojson jsonb,
  total_area_sqft numeric,
  total_plots integer NOT NULL DEFAULT 0,
  internal_lane_width_ft numeric,
  shared_road_specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  shared_patta_status text,
  shared_village_noc text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_property_layouts_hub_owner
  ON public.property_layouts (hub_id, owner_id);

ALTER TABLE public.property_layouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners manage own property layouts" ON public.property_layouts;
CREATE POLICY "Owners manage own property layouts" ON public.property_layouts
  FOR ALL
  USING ((owner_id = (SELECT auth.uid())) OR public.is_super_admin())
  WITH CHECK ((owner_id = (SELECT auth.uid())) OR public.is_super_admin());

DROP POLICY IF EXISTS "Public read active property layouts" ON public.property_layouts;
CREATE POLICY "Public read active property layouts" ON public.property_layouts
  FOR SELECT
  USING ((is_active = true) OR (owner_id = (SELECT auth.uid())) OR public.is_super_admin());

GRANT SELECT ON public.property_layouts TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.property_layouts TO authenticated;

-- 2. Extended real-estate profile columns ----------------------------------------
ALTER TABLE public.listing_real_estate_profiles
  ADD COLUMN IF NOT EXISTS boundary_geojson jsonb,
  ADD COLUMN IF NOT EXISTS area_unit text NOT NULL DEFAULT 'sqft',
  ADD COLUMN IF NOT EXISTS area_value numeric,
  ADD COLUMN IF NOT EXISTS layout_id uuid,
  ADD COLUMN IF NOT EXISTS plot_number text,
  ADD COLUMN IF NOT EXISTS main_road_name text,
  ADD COLUMN IF NOT EXISTS main_road_distance_m integer,
  ADD COLUMN IF NOT EXISTS approach_road_width_ft numeric,
  ADD COLUMN IF NOT EXISTS approach_road_surface text,
  ADD COLUMN IF NOT EXISTS road_frontage_ft numeric,
  ADD COLUMN IF NOT EXISTS is_corner_plot boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS terrain_type text,
  ADD COLUMN IF NOT EXISTS has_retaining_wall boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS boundary_demarcation text,
  ADD COLUMN IF NOT EXISTS facing_direction text,
  ADD COLUMN IF NOT EXISTS village_authority_noc text,
  ADD COLUMN IF NOT EXISTS possession_status text,
  ADD COLUMN IF NOT EXISTS land_use_zone text,
  ADD COLUMN IF NOT EXISTS water_source text,
  ADD COLUMN IF NOT EXISTS electricity_connected boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS floor_number integer,
  ADD COLUMN IF NOT EXISTS total_floors integer,
  ADD COLUMN IF NOT EXISTS preferred_tenants text,
  ADD COLUMN IF NOT EXISTS has_independent_meter boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_attached_bath boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_balcony boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS pets_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS available_from_date date,
  ADD COLUMN IF NOT EXISTS panorama_scenes jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_real_estate_profiles_area_unit_check'
      AND conrelid = 'public.listing_real_estate_profiles'::regclass
  ) THEN
    ALTER TABLE public.listing_real_estate_profiles
      ADD CONSTRAINT listing_real_estate_profiles_area_unit_check
      CHECK (area_unit = ANY (ARRAY['sqft','sqm','sangam','acre']));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'listing_real_estate_profiles_layout_id_fkey'
      AND conrelid = 'public.listing_real_estate_profiles'::regclass
  ) THEN
    ALTER TABLE public.listing_real_estate_profiles
      ADD CONSTRAINT listing_real_estate_profiles_layout_id_fkey
      FOREIGN KEY (layout_id) REFERENCES public.property_layouts(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_listing_re_profiles_layout_id
  ON public.listing_real_estate_profiles (layout_id)
  WHERE layout_id IS NOT NULL;

-- 3. Extended vertical_summary sync (map cards / polygons / 360° badge) ----------
CREATE OR REPLACE FUNCTION public.sync_real_estate_vertical_summary()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.listings
  SET
    listing_vertical = 'real_estate',
    vertical_summary = COALESCE(vertical_summary, '{}'::jsonb) || jsonb_build_object(
      'deal_type', NEW.deal_type,
      'property_type', NEW.property_type,
      'price_inr', NEW.price_inr,
      'price_period', NEW.price_period,
      'bedrooms', NEW.bedrooms,
      'area_sqft', NEW.area_sqft,
      'land_area_text', NEW.land_area_text,
      'patta_status', NEW.patta_status,
      'patta_verified', NEW.patta_verified,
      'site_verified', NEW.site_verified,
      'water_supply', NEW.water_supply,
      'road_access', NEW.road_access,
      'availability_status', NEW.availability_status,
      'listed_by_role', NEW.listed_by_role,
      'verified_boost_expires_at', NEW.verified_boost_expires_at,
      'freshness_expires_at', NEW.freshness_expires_at
    ) || jsonb_build_object(
      'show_exact_pin', COALESCE(NEW.show_exact_pin, true),
      'layout_id', NEW.layout_id,
      'layout_name', (SELECT pl.name FROM public.property_layouts pl WHERE pl.id = NEW.layout_id),
      -- Public map polygons (RealEstateZoomPolygonsLayer); withheld when the exact pin is hidden
      'boundary_geojson', CASE WHEN COALESCE(NEW.show_exact_pin, true) THEN NEW.boundary_geojson ELSE NULL END,
      'plot_number', NEW.plot_number,
      'main_road_name', NEW.main_road_name,
      'main_road_distance_m', NEW.main_road_distance_m,
      'approach_road_width_ft', NEW.approach_road_width_ft,
      'approach_road_surface', NEW.approach_road_surface,
      'road_frontage_ft', NEW.road_frontage_ft,
      'is_corner_plot', COALESCE(NEW.is_corner_plot, false),
      'village_authority_noc', NEW.village_authority_noc,
      'floor_number', NEW.floor_number,
      'total_floors', NEW.total_floors,
      'area_unit', NEW.area_unit,
      'area_value', NEW.area_value,
      'panorama_count', CASE
        WHEN jsonb_typeof(NEW.panorama_scenes) = 'array'
          THEN jsonb_array_length(NEW.panorama_scenes)
        ELSE 0
      END,
      'has_360_tour', CASE
        WHEN jsonb_typeof(NEW.panorama_scenes) = 'array'
          THEN jsonb_array_length(NEW.panorama_scenes) > 0
        ELSE false
      END
    ),
    updated_at = now()
  WHERE id = NEW.listing_id;

  RETURN NEW;
END;
$function$;

-- 4. Nearby essentials RPC (top-2 per group, privacy-rounded) -------------------
CREATE OR REPLACE FUNCTION public.get_property_nearby_essentials(
  p_listing_id uuid,
  p_radius_m integer DEFAULT 5000
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_lat double precision;
  v_lng double precision;
  v_hub_id uuid;
  v_show_exact boolean := true;
  v_result jsonb;
BEGIN
  SELECT
    COALESCE(l.lat, (l.coordinates->>'lat')::double precision),
    COALESCE(l.lng, (l.coordinates->>'lng')::double precision),
    l.hub_id,
    COALESCE(rp.show_exact_pin, true)
  INTO v_lat, v_lng, v_hub_id, v_show_exact
  FROM public.listings l
  LEFT JOIN public.listing_real_estate_profiles rp ON rp.listing_id = l.id
  WHERE l.id = p_listing_id
  LIMIT 1;

  IF v_lat IS NULL OR v_lng IS NULL THEN
    RETURN jsonb_build_object('is_approximate', NOT v_show_exact, 'items', '[]'::jsonb);
  END IF;

  WITH candidates AS (
    SELECT
      l.id,
      l.title,
      l.locality,
      l.listing_vertical,
      COALESCE(l.is_civic_record, false) AS is_civic_record,
      COALESCE(cp.department_type, '') AS department_type,
      COALESCE(c.display_name, l.subcategory, l.category, '') AS category_label,
      COALESCE(l.lat, (l.coordinates->>'lat')::double precision) AS t_lat,
      COALESCE(l.lng, (l.coordinates->>'lng')::double precision) AS t_lng,
      CASE
        WHEN cp.department_type IN ('public_education', 'education', 'school')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(school|college|academy|institute|university)'
          THEN 'schools'
        WHEN cp.department_type IN ('emergency_medical', 'medical', 'hospital')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(hospital|clinic|pharmacy|medical|health|dental|eye)'
          THEN 'healthcare'
        WHEN cp.department_type IN ('police_fire', 'govt_office', 'utilities')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(police|fire|government|dc office|municipal|power|water)'
          THEN 'civic_govt'
        WHEN cp.department_type IN ('banks_post', 'bank')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(bank|atm|post office)'
          THEN 'banks_post'
        WHEN cp.department_type IN ('religious_worship', 'community_hall', 'community_religious')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(church|worship|hall|ground|community)'
          THEN 'worship_community'
        WHEN cp.department_type IN ('public_transport', 'transport')
          OR lower(COALESCE(c.display_name, l.subcategory, '')) ~ '(bus|stand|taxi|transport)'
          THEN 'transport'
        WHEN l.listing_vertical IN ('shop_catalogue', 'restaurant_food')
          THEN 'daily_needs'
        ELSE NULL
      END AS essential_group
    FROM public.listings l
    LEFT JOIN public.listing_civic_profiles cp ON cp.listing_id = l.id
    LEFT JOIN public.categories c ON c.id = l.category_id
    WHERE l.id <> p_listing_id
      AND l.hub_id = v_hub_id
      AND l.status = 'published'
      AND COALESCE(l.lifecycle_status, 'active') = 'active'
      AND COALESCE(l.lat, (l.coordinates->>'lat')::double precision) IS NOT NULL
      AND COALESCE(l.lng, (l.coordinates->>'lng')::double precision) IS NOT NULL
  ),
  measured AS (
    SELECT
      id, title, locality, listing_vertical, is_civic_record, category_label, essential_group,
      t_lat, t_lng,
      round(
        6371000 * 2 * asin(sqrt(
          power(sin(radians((t_lat - v_lat) / 2)), 2) +
          cos(radians(v_lat)) * cos(radians(t_lat)) *
          power(sin(radians((t_lng - v_lng) / 2)), 2)
        ))
      )::integer AS raw_distance_m
    FROM candidates
    WHERE essential_group IS NOT NULL
  ),
  ranked AS (
    SELECT
      *,
      row_number() OVER (PARTITION BY essential_group ORDER BY raw_distance_m ASC) AS rn
    FROM measured
    WHERE raw_distance_m <= GREATEST(500, COALESCE(p_radius_m, 5000))
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', id,
        'title', title,
        'locality', locality,
        'group', essential_group,
        'category_label', category_label,
        'is_civic_record', is_civic_record,
        'lat', CASE WHEN v_show_exact THEN t_lat ELSE NULL END,
        'lng', CASE WHEN v_show_exact THEN t_lng ELSE NULL END,
        'distance_m', CASE
          WHEN v_show_exact THEN raw_distance_m
          WHEN raw_distance_m < 250 THEN 250
          WHEN raw_distance_m < 1000 THEN (round(raw_distance_m / 100.0) * 100)::integer
          ELSE (round(raw_distance_m / 250.0) * 250)::integer
        END,
        'is_approximate', NOT v_show_exact
      )
      ORDER BY raw_distance_m ASC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM ranked
  WHERE rn <= 2;

  RETURN jsonb_build_object(
    'is_approximate', NOT v_show_exact,
    'items', v_result
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_property_nearby_essentials(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_property_nearby_essentials(uuid, integer) TO anon, authenticated, service_role;

-- 5. Backfill extended summary keys for existing real-estate listings ------------
UPDATE public.listing_real_estate_profiles SET updated_at = updated_at;

COMMIT;
