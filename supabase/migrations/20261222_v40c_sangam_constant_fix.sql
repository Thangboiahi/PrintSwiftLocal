-- =============================================================================
-- v40c: Unify Manipur Sangam conversion factor to 27,225 sq.ft
-- (1 Sangam = 0.25 Pari = 0.625 Acre = 62.5 Points = 27,225 sq.ft = 2,529.285264 m²)
--
-- Fixes `public.normalize_real_estate_geometry_v21b()`, which previously used
-- `10890.0` for `area_unit = 'sangam'` instead of `27225.0`.
-- Idempotent (CREATE OR REPLACE FUNCTION); touches only our own function.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.normalize_real_estate_geometry_v21b()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.boundary_geojson IS NOT NULL THEN
    NEW.boundary_geojson := public._normalize_geojson_polygon_v21b(NEW.boundary_geojson);
  END IF;

  IF NEW.area_value IS NOT NULL AND NEW.area_value > 0 AND (NEW.area_sqft IS NULL OR NEW.area_sqft <= 0) THEN
    NEW.area_sqft := round(
      CASE NEW.area_unit
        WHEN 'sangam' THEN NEW.area_value * 27225.0
        WHEN 'acre' THEN NEW.area_value * 43560.0
        WHEN 'sqm' THEN NEW.area_value * 10.7639104
        ELSE NEW.area_value
      END
    )::integer;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
