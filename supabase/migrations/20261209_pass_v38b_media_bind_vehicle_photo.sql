-- v38b (MEDIA-X2): let vehicle owners bind their vehicle photos via bind_media_assets.
-- Vehicle cover/gallery/360 uploads were never bound, so the daily purge-media cron
-- deleted them. The client now calls bind_media_assets(..., 'vehicle_photo', <vehicle id>)
-- after saving a vehicle_listings row; this adds the matching ownership check.
-- Same definition as live (v21a) plus the 'vehicle_photo' branch. Idempotent.
BEGIN;

CREATE OR REPLACE FUNCTION public._v21a_can_manage_media_entity(p_uid uuid, p_entity_type text, p_entity_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_uid IS NULL OR p_entity_id IS NULL THEN
    RETURN false;
  END IF;

  CASE p_entity_type
    WHEN 'avatar' THEN
      RETURN p_entity_id = p_uid;
    WHEN 'listing_cover', 'listing_gallery' THEN
      RETURN EXISTS (SELECT 1 FROM public.listings l WHERE l.id = p_entity_id AND l.owner_id = p_uid)
        OR public.staff_has_listing_grant(p_entity_id, 'can_manage_media', NULL, p_uid)
        OR public.staff_has_listing_grant(p_entity_id, 'can_edit_details', NULL, p_uid);
    WHEN 'product_image' THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.marketplace_products mp
        WHERE mp.id = p_entity_id
          AND (
            mp.owner_id = p_uid
            OR public.staff_has_listing_grant(mp.listing_id, 'can_manage_catalogue', NULL, p_uid)
          )
      );
    WHEN 'menu_item_image' THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.restaurant_menu_items mi
        JOIN public.listings l ON l.id = mi.listing_id
        WHERE mi.id = p_entity_id
          AND (
            l.owner_id = p_uid
            OR public.staff_has_listing_grant(l.id, 'can_manage_catalogue', NULL, p_uid)
          )
      );
    WHEN 'resource_photo' THEN
      RETURN EXISTS (
        SELECT 1
        FROM public.listing_booking_resources r
        JOIN public.listings l ON l.id = r.listing_id
        WHERE r.id = p_entity_id
          AND l.owner_id = p_uid
      );
    WHEN 'vehicle_photo' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.vehicle_listings v
        WHERE v.id = p_entity_id AND v.owner_id = p_uid
      );
    WHEN 'bulletin_media' THEN
      RETURN EXISTS (SELECT 1 FROM public.bulletins b WHERE b.id = p_entity_id AND b.author_id = p_uid);
    WHEN 'banner_image' THEN
      RETURN public.is_pnd_admin(p_uid);
    ELSE
      -- kyc_document, payment_utr_proof, delivery_pod, print_document, civic_report_proof:
      -- bound exclusively by server routes (service_role).
      RETURN false;
  END CASE;
END;
$function$;

COMMIT;
