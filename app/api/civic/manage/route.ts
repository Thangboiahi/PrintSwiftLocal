import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServerSessionContext } from '@/lib/auth-server';
import { isVerifiedSuperAdmin } from '@/lib/auth/super-admin';
import {
  createServerSupabaseAdminClient,
  extractSupabaseAccessToken,
} from '@/lib/pick-n-drop/fare';
import {
  DEFAULT_CIVIC_QUICK_DIALS,
  normalizeCivicQuickDials,
  type CivicQuickDialItem,
} from '@/lib/config/types';
import {
  CANONICAL_CIVIC_DEPARTMENT_META,
  type CanonicalCivicDepartmentKey,
  type CivicDocumentChecklist,
  type CivicHelpline,
  normalizeCivicDepartmentKey,
  toDbCivicDepartmentType,
} from '@/lib/verticals/types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEPARTMENT_TO_CATEGORY_SLUGS: Record<CanonicalCivicDepartmentKey, string[]> = {
  emergency_medical: ['hospitals_emergency', 'emergency_hospitals'],
  government_office: ['government_offices', 'govt_civic_offices'],
  police_fire: ['police_fire', 'police_fire_rescue'],
  education_public: ['schools_colleges', 'govt_civic_offices'],
  utility_power_water: ['power_water_utilities', 'utilities_power_water'],
  public_transport_hub: ['public_transport_stands', 'community_public_places'],
  bank_post: ['banks_post_offices', 'government_offices', 'govt_civic_offices'],
  religious_worship: ['churches_places_of_worship', 'community_institutions', 'community_public_places'],
  community_hall: ['community_halls_grounds', 'community_institutions', 'community_public_places'],
};

interface CivicActor {
  userId: string;
  email: string | null;
  actualRole: string;
  isSuperAdmin: boolean;
  isVerifiedSuper: boolean;
  fullName: string | null;
}

async function authenticateCivicManager(
  req: NextRequest,
  supabaseAdmin: SupabaseClient
): Promise<CivicActor | null> {
  let userId: string | null = null;
  let authEmail: string | null = null;
  const token = extractSupabaseAccessToken(req);

  if (token) {
    const {
      data: { user },
      error,
    } = await supabaseAdmin.auth.getUser(token);
    if (!error && user?.id) {
      userId = user.id;
      authEmail = user.email ?? null;
    }
  }

  if (!userId) {
    const ctx = await getServerSessionContext().catch(() => null);
    if (ctx?.profile?.id) {
      userId = String(ctx.profile.id);
      authEmail =
        typeof ctx.profile.email === 'string' ? ctx.profile.email : null;
    }
  }

  if (!userId) return null;

  const { data: profile, error: profErr } = await supabaseAdmin
    .from('profiles')
    .select('id, role, is_super_admin, email, full_name, name')
    .eq('id', userId)
    .maybeSingle();

  if (profErr || !profile) return null;

  const actualRole = String(profile.role || 'visitor')
    .trim()
    .toLowerCase();
  const resolvedEmail =
    (typeof profile.email === 'string' && profile.email) || authEmail;
  const isSuperAdminFlag = Boolean(profile.is_super_admin);

  return {
    userId: String(profile.id),
    email: resolvedEmail,
    actualRole,
    isSuperAdmin: isSuperAdminFlag,
    isVerifiedSuper: isVerifiedSuperAdmin(
      resolvedEmail,
      actualRole,
      isSuperAdminFlag
    ),
    fullName:
      (typeof profile.full_name === 'string' && profile.full_name) ||
      (typeof profile.name === 'string' && profile.name) ||
      null,
  };
}

/**
 * Strictly authorizes `super_admin` OR an active `hub_managers` row
 * (`profile_id = actor.userId` + matching `hub_id`, `is_active = true`).
 */
async function canActorManageCivicHub(
  supabaseAdmin: SupabaseClient,
  actor: CivicActor,
  hubId: string
): Promise<boolean> {
  if (!hubId || !UUID_REGEX.test(hubId)) return false;
  if (actor.isVerifiedSuper) {
    return true;
  }

  const { data: hmRow } = await supabaseAdmin
    .from('hub_managers')
    .select('id')
    .eq('profile_id', actor.userId)
    .eq('hub_id', hubId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();

  return Boolean(hmRow?.id);
}

async function canActorManageAnyCivicHub(
  supabaseAdmin: SupabaseClient,
  actor: CivicActor
): Promise<boolean> {
  if (actor.isVerifiedSuper) return true;
  const { data: hmRow } = await supabaseAdmin
    .from('hub_managers')
    .select('id')
    .eq('profile_id', actor.userId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return Boolean(hmRow?.id);
}

interface HydratedPublisherUser {
  id: string;
  full_name: string | null;
  username: string | null;
  phone: string | null;
  avatar_url: string | null;
}

async function hydratePublishersByIds(
  supabaseAdmin: SupabaseClient,
  ids: string[]
): Promise<Map<string, HydratedPublisherUser>> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id) => typeof id === 'string' && UUID_REGEX.test(id)))
  );
  const map = new Map<string, HydratedPublisherUser>();
  if (uniqueIds.length === 0) return map;

  const { data } = await supabaseAdmin
    .from('profiles')
    .select('id, full_name, username, phone, avatar_url')
    .in('id', uniqueIds);

  for (const row of (data || []) as Array<Record<string, unknown>>) {
    const id = String(row.id || '');
    if (!id) continue;
    map.set(id, {
      id,
      full_name: typeof row.full_name === 'string' ? row.full_name : null,
      username: typeof row.username === 'string' ? row.username : null,
      phone: typeof row.phone === 'string' ? row.phone : null,
      avatar_url: typeof row.avatar_url === 'string' ? row.avatar_url : null,
    });
  }
  return map;
}

function sanitizeHelplines(raw: unknown): CivicHelpline[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: CivicHelpline[] = [];
  for (const item of raw.slice(0, 15)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 80);
    const phone = String(obj.phone || '').trim().slice(0, 32);
    if (!label || !phone) continue;
    cleaned.push({
      label,
      phone,
      is_emergency: Boolean(obj.is_emergency),
      whatsapp: Boolean(obj.whatsapp),
    });
  }
  return cleaned;
}

function sanitizeDocumentChecklists(raw: unknown): CivicDocumentChecklist[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: CivicDocumentChecklist[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const serviceTitle = String(obj.service_title || '').trim().slice(0, 140);
    if (!serviceTitle) continue;
    const docs = Array.isArray(obj.required_docs)
      ? obj.required_docs
          .map((d) => String(d || '').trim().slice(0, 180))
          .filter(Boolean)
          .slice(0, 20)
      : [];
    cleaned.push({
      service_title: serviceTitle,
      required_docs: docs,
      fee_note:
        typeof obj.fee_note === 'string' && obj.fee_note.trim()
          ? obj.fee_note.trim().slice(0, 160)
          : null,
      processing_time:
        typeof obj.processing_time === 'string' && obj.processing_time.trim()
          ? obj.processing_time.trim().slice(0, 120)
          : null,
    });
  }
  return cleaned;
}

export async function GET(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    const actor = await authenticateCivicManager(req, supabaseAdmin);
    if (!actor) {
      return NextResponse.json(
        { error: 'Unauthorized: Sign in required.' },
        { status: 401 }
      );
    }

    let hubId = (req.nextUrl.searchParams.get('hubId') || '').trim();
    const isAdminGlobal = actor.isVerifiedSuper;
    const isAllHubsRequest =
      hubId.toLowerCase() === 'all' || (!hubId && isAdminGlobal);

    if (isAllHubsRequest) {
      if (!isAdminGlobal) {
        return NextResponse.json(
          {
            error:
              'Forbidden: Only Super-Admins may query civic records across all hubs.',
          },
          { status: 403 }
        );
      }
      hubId = 'all';
    } else {
      if (!UUID_REGEX.test(hubId)) {
        return NextResponse.json(
          { error: 'Valid hubId query parameter is required.' },
          { status: 400 }
        );
      }

      const allowed = await canActorManageCivicHub(supabaseAdmin, actor, hubId);
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              'Forbidden: Only authorized Hub Managers or Super-Admins may manage civic records.',
          },
          { status: 403 }
        );
      }
    }

    let listingsQuery = supabaseAdmin
      .from('listings')
      .select(
        'id, hub_id, title, category, subcategory, category_id, status, lifecycle_status, locality, locality_id, address, short_description, description, contact_phone, phone, lat, lng, coordinates, cover_image, listing_vertical, is_civic_record, is_unclaimed, claim_status, vertical_summary, created_at, updated_at'
      )
      .or('is_civic_record.eq.true,listing_vertical.eq.public_civic')
      .order('title', { ascending: true })
      .limit(500);

    let profilesQuery = supabaseAdmin
      .from('listing_civic_profiles')
      .select('*')
      .limit(300);

    let reportsQuery = supabaseAdmin
      .from('civic_correction_reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (hubId !== 'all') {
      listingsQuery = listingsQuery.eq('hub_id', hubId);
      profilesQuery = profilesQuery.eq('hub_id', hubId);
      reportsQuery = reportsQuery.eq('hub_id', hubId);
    }

    const hubQuickDialQuery =
      hubId !== 'all'
        ? supabaseAdmin
            .from('service_hubs')
            .select('id, name, office_contact')
            .eq('id', hubId)
            .maybeSingle()
        : supabaseAdmin
            .from('service_hubs')
            .select('id, name, office_contact')
            .order('is_default', { ascending: false })
            .limit(1)
            .maybeSingle();

    const [listingsRes, profilesRes, reportsRes, hubRes] = await Promise.all([
      listingsQuery,
      profilesQuery,
      reportsQuery,
      hubQuickDialQuery,
    ]);

    if (listingsRes.error) {
      return NextResponse.json(
        { error: `Failed to fetch civic listings: ${listingsRes.error.message}` },
        { status: 500 }
      );
    }
    if (profilesRes.error) {
      return NextResponse.json(
        { error: `Failed to fetch civic profiles: ${profilesRes.error.message}` },
        { status: 500 }
      );
    }
    if (reportsRes.error) {
      return NextResponse.json(
        {
          error: `Failed to fetch civic correction reports: ${reportsRes.error.message}`,
        },
        { status: 500 }
      );
    }

    const rawOffice =
      hubRes.data?.office_contact &&
      typeof hubRes.data.office_contact === 'object' &&
      !Array.isArray(hubRes.data.office_contact)
        ? (hubRes.data.office_contact as Record<string, unknown>)
        : {};
    const rawDials = rawOffice.civic_quick_dials;
    const isCustomized = Array.isArray(rawDials);
    const resolvedQuickDials: CivicQuickDialItem[] = isCustomized
      ? normalizeCivicQuickDials(rawDials)
      : [...DEFAULT_CIVIC_QUICK_DIALS];

    const allPublisherIds: string[] = [];
    for (const p of profilesRes.data || []) {
      const rawIds = (p as Record<string, unknown>).authorized_publisher_ids;
      if (Array.isArray(rawIds)) {
        for (const id of rawIds) {
          if (typeof id === 'string' && UUID_REGEX.test(id)) {
            allPublisherIds.push(id);
          }
        }
      }
    }
    const publisherMap = await hydratePublishersByIds(
      supabaseAdmin,
      allPublisherIds
    );

    const profileMap = new Map<string, Record<string, unknown>>();
    for (const p of profilesRes.data || []) {
      const rec = p as Record<string, unknown>;
      const rawIds = Array.isArray(rec.authorized_publisher_ids)
        ? (rec.authorized_publisher_ids as unknown[]).filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        : [];
      const authorizedPublishers = rawIds
        .map((id) => publisherMap.get(id))
        .filter((u): u is HydratedPublisherUser => Boolean(u));
      profileMap.set(String(rec.listing_id), {
        ...rec,
        authorized_publisher_ids: rawIds,
        authorized_publishers: authorizedPublishers,
      });
    }

    const listingTitleMap = new Map<string, string>();
    const civicListings = (listingsRes.data || []).map((l) => {
      const id = String(l.id);
      listingTitleMap.set(id, String(l.title || ''));
      return {
        ...l,
        civic_profile: profileMap.get(id) || null,
      };
    });

    const correctionReports = (reportsRes.data || [])
      .map((r) => ({
        ...r,
        listing_title:
          listingTitleMap.get(String(r.listing_id)) ||
          `Civic Listing ${String(r.listing_id).slice(0, 8)}`,
      }))
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return (
          new Date(String(b.created_at || 0)).getTime() -
          new Date(String(a.created_at || 0)).getTime()
        );
      });

    return NextResponse.json({
      ok: true,
      hub_id: hubId,
      civic_listings: civicListings,
      correction_reports: correctionReports,
      quick_dials: resolvedQuickDials,
      quick_dials_hub_id: hubRes.data?.id || null,
      quick_dials_is_customized: isCustomized,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unexpected error loading civic governance data.',
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = createServerSupabaseAdminClient();
    const actor = await authenticateCivicManager(req, supabaseAdmin);
    if (!actor) {
      return NextResponse.json(
        { error: 'Unauthorized: Sign in required.' },
        { status: 401 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const action = String(body.action || '').trim();
    const nowIso = new Date().toISOString();

    // -------------------------------------------------------------------------
    // ACTION 1: upsert_civic_listing
    // -------------------------------------------------------------------------
    if (action === 'upsert_civic_listing') {
      const listingId =
        typeof body.listingId === 'string' && body.listingId.trim()
          ? body.listingId.trim()
          : typeof body.listing_id === 'string' && body.listing_id.trim()
            ? body.listing_id.trim()
            : null;

      if (listingId && !UUID_REGEX.test(listingId)) {
        return NextResponse.json(
          { error: 'Invalid listingId format.' },
          { status: 400 }
        );
      }

      let hubId = String(body.hubId || body.hub_id || '').trim();
      if (listingId && !hubId) {
        const { data: existingListing } = await supabaseAdmin
          .from('listings')
          .select('hub_id')
          .eq('id', listingId)
          .maybeSingle();
        if (existingListing?.hub_id) {
          hubId = String(existingListing.hub_id);
        }
      }

      if (!UUID_REGEX.test(hubId)) {
        return NextResponse.json(
          { error: 'Valid hubId is required.' },
          { status: 400 }
        );
      }

      const allowed = await canActorManageCivicHub(supabaseAdmin, actor, hubId);
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              'Forbidden: You do not have civic management privileges for this hub.',
          },
          { status: 403 }
        );
      }

      const title = String(body.title || '').trim().slice(0, 160);
      if (title.length < 3) {
        return NextResponse.json(
          { error: 'Title must be at least 3 characters.' },
          { status: 400 }
        );
      }

      const rawDept = String(
        body.departmentType || body.department_type || 'government_office'
      ).trim();
      const canonicalDept = normalizeCivicDepartmentKey(rawDept);
      const departmentType = toDbCivicDepartmentType(canonicalDept);
      const deptMeta = CANONICAL_CIVIC_DEPARTMENT_META[canonicalDept];

      const locality = String(body.locality || '').trim().slice(0, 120) || null;
      const rawLocalityId = String(body.localityId || body.locality_id || '').trim();
      const localityId = UUID_REGEX.test(rawLocalityId) ? rawLocalityId : null;
      const address = String(body.address || '').trim().slice(0, 320) || null;
      const shortDescription =
        String(body.shortDescription || body.short_description || '')
          .trim()
          .slice(0, 300) || null;
      const description =
        String(body.description || shortDescription || title)
          .trim()
          .slice(0, 2000) || null;

      const helplines = sanitizeHelplines(body.helplines);
      const documentChecklists = sanitizeDocumentChecklists(
        body.documentChecklists ?? body.document_checklists
      );

      const primaryPhoneFromHelplines =
        helplines.find((h) => h.is_emergency)?.phone ||
        helplines[0]?.phone ||
        null;
      const contactPhone =
        String(body.contactPhone || body.contact_phone || '').trim().slice(0, 32) ||
        primaryPhoneFromHelplines;

      const latNum = Number(body.lat);
      const lngNum = Number(body.lng);
      const hasValidCoords =
        Number.isFinite(latNum) &&
        Number.isFinite(lngNum) &&
        latNum >= -90 &&
        latNum <= 90 &&
        lngNum >= -180 &&
        lngNum <= 180;

      let resolvedLat = hasValidCoords ? latNum : null;
      let resolvedLng = hasValidCoords ? lngNum : null;
      if (resolvedLat === null || resolvedLng === null) {
        const { data: hubCoords } = await supabaseAdmin
          .from('service_hubs')
          .select('center_lat, center_lng')
          .eq('id', hubId)
          .maybeSingle();
        resolvedLat = Number(hubCoords?.center_lat || 24.3333);
        resolvedLng = Number(hubCoords?.center_lng || 93.6833);
      }

      // Resolve category_id for the civic department (explicit Platform Builder categoryId preferred)
      const explicitCategoryId = String(
        body.categoryId || body.category_id || ''
      ).trim();
      let resolvedCategoryId: string | null = null;
      let resolvedCategoryDisplayName: string | null = null;

      if (UUID_REGEX.test(explicitCategoryId)) {
        const { data: explicitCat } = await supabaseAdmin
          .from('categories')
          .select('id, display_name')
          .eq('id', explicitCategoryId)
          .eq('entity_type', 'listing')
          .maybeSingle();
        if (explicitCat?.id) {
          resolvedCategoryId = String(explicitCat.id);
          resolvedCategoryDisplayName =
            typeof explicitCat.display_name === 'string' &&
            explicitCat.display_name.trim()
              ? explicitCat.display_name.trim()
              : null;
        }
      }

      if (!resolvedCategoryId) {
        const slugCandidates = [
          ...DEPARTMENT_TO_CATEGORY_SLUGS[canonicalDept],
          'public_govt_services',
          'public_civic',
        ];
        const { data: catRows } = await supabaseAdmin
          .from('categories')
          .select('id, slug, display_name, depth')
          .eq('entity_type', 'listing')
          .in('slug', slugCandidates)
          .order('depth', { ascending: false });

        if (Array.isArray(catRows) && catRows.length > 0) {
          const orderedMatch =
            slugCandidates
              .map((slug) => catRows.find((r) => r.slug === slug))
              .find(Boolean) || catRows[0];
          if (orderedMatch?.id) {
            resolvedCategoryId = String(orderedMatch.id);
            resolvedCategoryDisplayName =
              typeof orderedMatch.display_name === 'string' &&
              orderedMatch.display_name.trim()
                ? orderedMatch.display_name.trim()
                : null;
          }
        }
      }

      const explicitSubcategory = String(body.subcategory || '').trim().slice(0, 120);
      const subcategoryLabel =
        explicitSubcategory ||
        resolvedCategoryDisplayName ||
        deptMeta.subcategoryLabel;

      const statusRaw = String(body.status || 'published').trim().toLowerCase();
      const status = ['published', 'draft', 'archived'].includes(statusRaw)
        ? statusRaw
        : 'published';
      const lifecycleStatus = status === 'archived' ? 'paused' : 'active';

      const coverImage =
        typeof body.coverImage === 'string' && body.coverImage.trim()
          ? body.coverImage.trim().slice(0, 500)
          : typeof body.cover_image === 'string' && body.cover_image.trim()
            ? body.cover_image.trim().slice(0, 500)
            : null;

      let savedListing: Record<string, unknown> | null = null;
      let previousVerticalSummary: Record<string, unknown> = {};

      if (listingId) {
        // Ensure existing listing belongs to the same hub before updating
        const { data: existing } = await supabaseAdmin
          .from('listings')
          .select('id, hub_id, vertical_summary')
          .eq('id', listingId)
          .maybeSingle();

        if (!existing) {
          return NextResponse.json(
            { error: 'Civic listing not found.' },
            { status: 404 }
          );
        }
        if (existing.hub_id && String(existing.hub_id) !== hubId) {
          const canManageOldHub = await canActorManageCivicHub(
            supabaseAdmin,
            actor,
            String(existing.hub_id)
          );
          if (!canManageOldHub) {
            return NextResponse.json(
              { error: 'Forbidden: Cross-hub modification denied.' },
              { status: 403 }
            );
          }
        }
        if (
          existing.vertical_summary &&
          typeof existing.vertical_summary === 'object'
        ) {
          previousVerticalSummary = existing.vertical_summary as Record<
            string,
            unknown
          >;
        }

        const updatePayload: Record<string, unknown> = {
          hub_id: hubId,
          title,
          category: 'public_interest',
          subcategory: subcategoryLabel,
          status,
          lifecycle_status: lifecycleStatus,
          locality,
          locality_id: localityId,
          address,
          short_description: shortDescription,
          description,
          contact_phone: contactPhone,
          phone: contactPhone,
          lat: resolvedLat,
          lng: resolvedLng,
          coordinates: { lat: resolvedLat, lng: resolvedLng },
          listing_vertical: 'public_civic',
          is_civic_record: true,
          is_unclaimed: false,
          claim_status: 'claimed',
          updated_at: nowIso,
        };
        if (resolvedCategoryId) updatePayload.category_id = resolvedCategoryId;
        if (coverImage !== null) updatePayload.cover_image = coverImage;

        const { data: updated, error: updErr } = await supabaseAdmin
          .from('listings')
          .update(updatePayload)
          .eq('id', listingId)
          .select('*')
          .single();

        if (updErr) {
          return NextResponse.json(
            { error: `Failed to update civic listing: ${updErr.message}` },
            { status: 500 }
          );
        }
        savedListing = updated as Record<string, unknown>;
      } else {
        const insertPayload: Record<string, unknown> = {
          owner_id: actor.userId,
          owner_name: 'DD oodle Civic Directory',
          hub_id: hubId,
          title,
          category: 'public_interest',
          subcategory: subcategoryLabel,
          category_id: resolvedCategoryId,
          status,
          lifecycle_status: lifecycleStatus,
          locality,
          locality_id: localityId,
          address,
          short_description: shortDescription,
          description,
          price: 0,
          contact_phone: contactPhone,
          phone: contactPhone,
          cover_image: coverImage,
          gallery_images: [],
          lat: resolvedLat,
          lng: resolvedLng,
          coordinates: { lat: resolvedLat, lng: resolvedLng },
          rating: 0,
          review_count: 0,
          listing_vertical: 'public_civic',
          is_civic_record: true,
          is_unclaimed: false,
          claim_status: 'claimed',
        };

        const { data: inserted, error: insErr } = await supabaseAdmin
          .from('listings')
          .insert(insertPayload)
          .select('*')
          .single();

        if (insErr) {
          return NextResponse.json(
            { error: `Failed to create civic listing: ${insErr.message}` },
            { status: 500 }
          );
        }
        savedListing = inserted as Record<string, unknown>;
      }

      const targetListingId = String(savedListing.id);
      const officeHoursText =
        typeof (body.officeHoursText ?? body.office_hours_text) === 'string' &&
        String(body.officeHoursText ?? body.office_hours_text).trim()
          ? String(body.officeHoursText ?? body.office_hours_text)
              .trim()
              .slice(0, 300)
          : null;
      const importantNotes =
        typeof (body.importantNotes ?? body.important_notes) === 'string' &&
        String(body.importantNotes ?? body.important_notes).trim()
          ? String(body.importantNotes ?? body.important_notes)
              .trim()
              .slice(0, 1200)
          : null;
      const liveCivicAlert =
        typeof (body.liveCivicAlert ?? body.live_civic_alert) === 'string' &&
        String(body.liveCivicAlert ?? body.live_civic_alert).trim()
          ? String(body.liveCivicAlert ?? body.live_civic_alert)
              .trim()
              .slice(0, 500)
          : null;
      const rawExpiry =
        body.liveCivicAlertExpiresAt ?? body.live_civic_alert_expires_at;
      const liveCivicAlertExpiresAt =
        liveCivicAlert && typeof rawExpiry === 'string' && rawExpiry.trim()
          ? new Date(rawExpiry).toISOString()
          : null;
      const officialWebsite =
        typeof (body.officialWebsite ?? body.official_website) === 'string' &&
        String(body.officialWebsite ?? body.official_website).trim()
          ? String(body.officialWebsite ?? body.official_website)
              .trim()
              .slice(0, 300)
          : null;

      const { data: savedProfile, error: profErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .upsert(
          {
            listing_id: targetListingId,
            hub_id: hubId,
            department_type: departmentType,
            is_24x7: Boolean(body.is24x7 ?? body.is_24x7),
            office_hours_text: officeHoursText,
            helplines,
            document_checklists: documentChecklists,
            important_notes: importantNotes,
            live_civic_alert: liveCivicAlert,
            live_civic_alert_expires_at: liveCivicAlertExpiresAt,
            official_website: officialWebsite,
            show_nearby_print_helper:
              body.showNearbyPrintHelper !== undefined
                ? Boolean(body.showNearbyPrintHelper)
                : body.show_nearby_print_helper !== undefined
                  ? Boolean(body.show_nearby_print_helper)
                  : true,
            last_verified_at: nowIso,
            last_verified_by: actor.userId,
            updated_at: nowIso,
          },
          { onConflict: 'listing_id' }
        )
        .select('*')
        .single();

      if (profErr) {
        return NextResponse.json(
          { error: `Failed to save civic profile: ${profErr.message}` },
          { status: 500 }
        );
      }

      // Re-read refreshed listing & stamp canonical civic_department_key into vertical_summary
      const { data: triggerListing } = await supabaseAdmin
        .from('listings')
        .select('*')
        .eq('id', targetListingId)
        .maybeSingle();

      const mergedSummary = {
        ...previousVerticalSummary,
        ...((triggerListing?.vertical_summary as Record<string, unknown> | null) || {}),
        department_type: departmentType,
        civic_department_key: canonicalDept,
        is_24x7: Boolean(body.is24x7 ?? body.is_24x7),
        primary_phone: contactPhone,
        helpline_count: helplines.length,
        checklist_count: documentChecklists.length,
        has_active_alert: Boolean(liveCivicAlert),
      };

      const { data: refreshedListing } = await supabaseAdmin
        .from('listings')
        .update({ vertical_summary: mergedSummary })
        .eq('id', targetListingId)
        .select('*')
        .maybeSingle();

      return NextResponse.json({
        ok: true,
        listing: refreshedListing || triggerListing || savedListing,
        civic_profile: savedProfile,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 2: update_live_alert
    // -------------------------------------------------------------------------
    if (action === 'update_live_alert') {
      const listingId = String(body.listingId || body.listing_id || '').trim();
      if (!UUID_REGEX.test(listingId)) {
        return NextResponse.json(
          { error: 'Valid listingId is required.' },
          { status: 400 }
        );
      }

      const { data: existingProfile, error: fetchErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .select('listing_id, hub_id')
        .eq('listing_id', listingId)
        .maybeSingle();

      if (fetchErr) {
        return NextResponse.json(
          { error: `Failed to load civic profile: ${fetchErr.message}` },
          { status: 500 }
        );
      }
      if (!existingProfile) {
        return NextResponse.json(
          { error: 'Civic profile not found for this listing.' },
          { status: 404 }
        );
      }

      const allowed = await canActorManageCivicHub(
        supabaseAdmin,
        actor,
        String(existingProfile.hub_id)
      );
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              'Forbidden: You do not have civic management privileges for this hub.',
          },
          { status: 403 }
        );
      }

      const rawAlert = body.liveCivicAlert ?? body.live_civic_alert;
      const liveCivicAlert =
        typeof rawAlert === 'string' && rawAlert.trim()
          ? rawAlert.trim().slice(0, 500)
          : null;

      const rawExpiry =
        body.liveCivicAlertExpiresAt ?? body.live_civic_alert_expires_at;
      let expiresAtIso: string | null = null;
      if (liveCivicAlert && typeof rawExpiry === 'string' && rawExpiry.trim()) {
        const parsed = new Date(rawExpiry);
        if (Number.isNaN(parsed.getTime())) {
          return NextResponse.json(
            { error: 'Invalid liveCivicAlertExpiresAt timestamp.' },
            { status: 400 }
          );
        }
        expiresAtIso = parsed.toISOString();
      }

      const { data: updatedProfile, error: updErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .update({
          live_civic_alert: liveCivicAlert,
          live_civic_alert_expires_at: expiresAtIso,
          last_verified_at: nowIso,
          last_verified_by: actor.userId,
          updated_at: nowIso,
        })
        .eq('listing_id', listingId)
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json(
          { error: `Failed to update live civic alert: ${updErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        civic_profile: updatedProfile,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 3: review_correction
    // -------------------------------------------------------------------------
    if (action === 'review_correction') {
      const reportId = String(body.reportId || body.report_id || '').trim();
      const decision = String(body.decision || body.status || '')
        .trim()
        .toLowerCase();
      const reviewerNoteRaw = body.reviewerNote ?? body.reviewer_note;
      const reviewerNote =
        typeof reviewerNoteRaw === 'string' && reviewerNoteRaw.trim()
          ? reviewerNoteRaw.trim().slice(0, 500)
          : null;

      if (!UUID_REGEX.test(reportId)) {
        return NextResponse.json(
          { error: 'Valid reportId is required.' },
          { status: 400 }
        );
      }

      if (decision !== 'approved' && decision !== 'rejected') {
        return NextResponse.json(
          { error: 'decision must be "approved" or "rejected".' },
          { status: 400 }
        );
      }

      const { data: reportRow, error: reportErr } = await supabaseAdmin
        .from('civic_correction_reports')
        .select('id, hub_id, listing_id, status')
        .eq('id', reportId)
        .maybeSingle();

      if (reportErr) {
        return NextResponse.json(
          { error: `Failed to load correction report: ${reportErr.message}` },
          { status: 500 }
        );
      }
      if (!reportRow) {
        return NextResponse.json(
          { error: 'Correction report not found.' },
          { status: 404 }
        );
      }

      const allowed = await canActorManageCivicHub(
        supabaseAdmin,
        actor,
        String(reportRow.hub_id)
      );
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              'Forbidden: You do not have civic management privileges for this hub.',
          },
          { status: 403 }
        );
      }

      const { data: updatedReport, error: updErr } = await supabaseAdmin
        .from('civic_correction_reports')
        .update({
          status: decision,
          reviewed_by: actor.userId,
          reviewed_at: nowIso,
          reviewer_note: reviewerNote,
        })
        .eq('id', reportId)
        .select('*')
        .single();

      if (updErr) {
        return NextResponse.json(
          { error: `Failed to update correction report: ${updErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        report: updatedReport,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 4: archive_civic_listing (soft-archive or restore)
    // -------------------------------------------------------------------------
    if (action === 'archive_civic_listing') {
      const listingId = String(body.listingId || body.listing_id || '').trim();
      if (!UUID_REGEX.test(listingId)) {
        return NextResponse.json(
          { error: 'Valid listingId is required.' },
          { status: 400 }
        );
      }

      const { data: existing, error: fetchErr } = await supabaseAdmin
        .from('listings')
        .select('id, hub_id, title, is_civic_record, listing_vertical')
        .eq('id', listingId)
        .maybeSingle();

      if (fetchErr) {
        return NextResponse.json(
          { error: `Failed to look up civic record: ${fetchErr.message}` },
          { status: 500 }
        );
      }
      if (!existing) {
        return NextResponse.json(
          { error: 'Civic listing not found.' },
          { status: 404 }
        );
      }
      if (!existing.is_civic_record && existing.listing_vertical !== 'public_civic') {
        return NextResponse.json(
          { error: 'Only public civic records can be archived from this desk.' },
          { status: 400 }
        );
      }

      const hubId = String(existing.hub_id || '');
      const allowed = await canActorManageCivicHub(supabaseAdmin, actor, hubId);
      if (!allowed) {
        return NextResponse.json(
          {
            error:
              'Forbidden: You do not have civic management privileges for this hub.',
          },
          { status: 403 }
        );
      }

      const restore = Boolean(body.restore);
      const nextStatus = restore ? 'published' : 'archived';
      const nextLifecycle = restore ? 'active' : 'paused';

      const { data: updatedListing, error: archErr } = await supabaseAdmin
        .from('listings')
        .update({
          status: nextStatus,
          lifecycle_status: nextLifecycle,
          updated_at: nowIso,
        })
        .eq('id', listingId)
        .select('id, status, lifecycle_status, title')
        .single();

      if (archErr) {
        return NextResponse.json(
          { error: `Failed to archive civic record: ${archErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        listing: updatedListing,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 5: lookup_publisher_user (Search registered users by @username or phone)
    // -------------------------------------------------------------------------
    if (action === 'lookup_publisher_user') {
      const hubId = String(body.hubId || body.hub_id || '').trim();
      const allowed = hubId && UUID_REGEX.test(hubId)
        ? await canActorManageCivicHub(supabaseAdmin, actor, hubId)
        : await canActorManageAnyCivicHub(supabaseAdmin, actor);

      if (!allowed) {
        return NextResponse.json(
          { error: 'Forbidden: Hub Manager or Super-Admin privileges required.' },
          { status: 403 }
        );
      }

      const rawQuery = String(body.query || '').trim().slice(0, 80);
      const stripped = rawQuery.replace(/^@+/, '').trim();
      const digits = stripped.replace(/\D/g, '');
      if (stripped.length < 2) {
        return NextResponse.json(
          { error: 'Enter at least 2 characters of a @username, name, or phone number.' },
          { status: 400 }
        );
      }

      const safeTerm = stripped.replace(/[%_,()]/g, '');
      const orFilters = [
        `username.ilike.%${safeTerm}%`,
        `full_name.ilike.%${safeTerm}%`,
      ];
      if (digits.length >= 4) {
        orFilters.push(`phone.ilike.%${digits}%`);
      } else {
        orFilters.push(`phone.ilike.%${safeTerm}%`);
      }

      const { data: matchedUsers, error: searchErr } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, username, phone, avatar_url')
        .or(orFilters.join(','))
        .limit(8);

      if (searchErr) {
        return NextResponse.json(
          { error: `Failed to search users: ${searchErr.message}` },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        users: (matchedUsers || []).map((u) => ({
          id: String(u.id),
          full_name: typeof u.full_name === 'string' ? u.full_name : null,
          username: typeof u.username === 'string' ? u.username : null,
          phone: typeof u.phone === 'string' ? u.phone : null,
          avatar_url: typeof u.avatar_url === 'string' ? u.avatar_url : null,
        })),
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 6: link_civic_publisher (Authorize representative to post free notices)
    // -------------------------------------------------------------------------
    if (action === 'link_civic_publisher') {
      const listingId = String(body.listingId || body.listing_id || '').trim();
      const targetUserId = String(body.userId || body.user_id || '').trim();
      if (!UUID_REGEX.test(listingId) || !UUID_REGEX.test(targetUserId)) {
        return NextResponse.json(
          { error: 'Valid listingId and userId are required.' },
          { status: 400 }
        );
      }

      const { data: listingRow, error: listErr } = await supabaseAdmin
        .from('listings')
        .select('id, hub_id, title, is_civic_record, listing_vertical')
        .eq('id', listingId)
        .maybeSingle();

      if (listErr) {
        return NextResponse.json(
          { error: `Failed to load civic listing: ${listErr.message}` },
          { status: 500 }
        );
      }
      if (
        !listingRow ||
        (!listingRow.is_civic_record && listingRow.listing_vertical !== 'public_civic')
      ) {
        return NextResponse.json(
          { error: 'Target civic institution record not found.' },
          { status: 404 }
        );
      }

      const { data: profileRow, error: profFetchErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .select('listing_id, hub_id, authorized_publisher_ids')
        .eq('listing_id', listingId)
        .maybeSingle();

      if (profFetchErr) {
        return NextResponse.json(
          { error: `Failed to read institutional reps: ${profFetchErr.message}` },
          { status: 500 }
        );
      }

      const targetHubId = String(profileRow?.hub_id || listingRow.hub_id || '');
      const allowed = await canActorManageCivicHub(supabaseAdmin, actor, targetHubId);
      if (!allowed) {
        return NextResponse.json(
          { error: 'Forbidden: You do not have civic management privileges for this hub.' },
          { status: 403 }
        );
      }

      const { data: targetUser, error: userErr } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, username, phone, avatar_url')
        .eq('id', targetUserId)
        .maybeSingle();

      if (userErr || !targetUser) {
        return NextResponse.json(
          { error: 'Selected user profile does not exist.' },
          { status: 404 }
        );
      }

      const existingIds = Array.isArray(profileRow?.authorized_publisher_ids)
        ? (profileRow.authorized_publisher_ids as unknown[]).filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        : [];
      const nextIds = Array.from(new Set([...existingIds, targetUserId]));

      if (profileRow) {
        const { error: updErr } = await supabaseAdmin
          .from('listing_civic_profiles')
          .update({
            authorized_publisher_ids: nextIds,
            updated_at: nowIso,
          })
          .eq('listing_id', listingId);

        if (updErr) {
          return NextResponse.json(
            { error: `Failed to link representative: ${updErr.message}` },
            { status: 500 }
          );
        }
      } else {
        const { error: insErr } = await supabaseAdmin
          .from('listing_civic_profiles')
          .insert({
            listing_id: listingId,
            hub_id: targetHubId,
            department_type: 'government_office',
            authorized_publisher_ids: nextIds,
            updated_at: nowIso,
          });
        if (insErr) {
          return NextResponse.json(
            { error: `Failed to link representative: ${insErr.message}` },
            { status: 500 }
          );
        }
      }

      // Grant complimentary civic_institution_free subscription only if user holds no active paid/trial plan
      try {
        const [{ data: freePlan }, { data: existingSubs }] = await Promise.all([
          supabaseAdmin
            .from('subscription_plans')
            .select('id, slug')
            .eq('slug', 'civic_institution_free')
            .maybeSingle(),
          supabaseAdmin
            .from('user_subscriptions')
            .select('id, plan_id, status, subscription_plans(slug, is_default_free)')
            .eq('user_id', targetUserId)
            .in('status', ['active', 'trialing']),
        ]);

        if (freePlan?.id) {
          const activeSubs = (existingSubs || []) as Array<{
            plan_id?: string | null;
            subscription_plans?:
              | { slug?: string | null; is_default_free?: boolean | null }
              | Array<{ slug?: string | null; is_default_free?: boolean | null }>
              | null;
          }>;
          const hasPaidOrExistingFree = activeSubs.some((sub) => {
            const p = Array.isArray(sub.subscription_plans)
              ? sub.subscription_plans[0]
              : sub.subscription_plans;
            return (
              sub.plan_id === freePlan.id ||
              p?.slug === 'civic_institution_free' ||
              p?.is_default_free === false
            );
          });

          if (!hasPaidOrExistingFree) {
            // user_subscriptions.expires_at is NOT NULL: a complimentary institutional grant runs
            // for 12 months and is re-granted whenever the representative is re-linked.
            const compExpiryIso = new Date(
              Date.now() + 365 * 24 * 60 * 60 * 1000
            ).toISOString();
            const { error: compErr } = await supabaseAdmin
              .from('user_subscriptions')
              .insert({
                user_id: targetUserId,
                plan_id: freePlan.id,
                status: 'active',
                starts_at: nowIso,
                ends_at: compExpiryIso,
                expires_at: compExpiryIso,
              });
            if (compErr) {
              console.error(
                '[civic/manage] civic_institution_free grant failed:',
                compErr.message
              );
            }
          }
        }
      } catch {
        // Non-fatal: authorized_publisher_ids grants institutional desk access even without subscription row
      }

      // Notify user so they can jump straight to Advertiser Desk
      try {
        await supabaseAdmin.from('notifications').insert({
          user_id: targetUserId,
          title: 'Official Institutional Publisher Access Granted',
          message: `You have been authorized to post official notices for ${String(listingRow.title || 'this institution')} for free (₹0). Open your Advertiser Desk to compose.`,
          type: 'system',
          action_url: '/workspace/advertiser',
          is_read: false,
        });
      } catch {
        // Non-fatal
      }

      const pubMap = await hydratePublishersByIds(supabaseAdmin, nextIds);
      const authorizedPublishers = nextIds
        .map((id) => pubMap.get(id))
        .filter((u): u is HydratedPublisherUser => Boolean(u));

      return NextResponse.json({
        ok: true,
        authorized_publisher_ids: nextIds,
        authorized_publishers: authorizedPublishers,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 7: revoke_civic_publisher (Remove representative authorization)
    // -------------------------------------------------------------------------
    if (action === 'revoke_civic_publisher') {
      const listingId = String(body.listingId || body.listing_id || '').trim();
      const targetUserId = String(body.userId || body.user_id || '').trim();
      if (!UUID_REGEX.test(listingId) || !UUID_REGEX.test(targetUserId)) {
        return NextResponse.json(
          { error: 'Valid listingId and userId are required.' },
          { status: 400 }
        );
      }

      const { data: profileRow, error: profErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .select('listing_id, hub_id, authorized_publisher_ids')
        .eq('listing_id', listingId)
        .maybeSingle();

      if (profErr) {
        return NextResponse.json(
          { error: `Failed to load institutional reps: ${profErr.message}` },
          { status: 500 }
        );
      }
      if (!profileRow) {
        return NextResponse.json(
          { error: 'Civic profile not found.' },
          { status: 404 }
        );
      }

      const allowed = await canActorManageCivicHub(
        supabaseAdmin,
        actor,
        String(profileRow.hub_id || '')
      );
      if (!allowed) {
        return NextResponse.json(
          { error: 'Forbidden: You do not have civic management privileges for this hub.' },
          { status: 403 }
        );
      }

      const existingIds = Array.isArray(profileRow.authorized_publisher_ids)
        ? (profileRow.authorized_publisher_ids as unknown[]).filter(
            (id): id is string => typeof id === 'string' && UUID_REGEX.test(id)
          )
        : [];
      const nextIds = existingIds.filter((id) => id !== targetUserId);

      const { error: updErr } = await supabaseAdmin
        .from('listing_civic_profiles')
        .update({
          authorized_publisher_ids: nextIds,
          updated_at: nowIso,
        })
        .eq('listing_id', listingId);

      if (updErr) {
        return NextResponse.json(
          { error: `Failed to revoke representative: ${updErr.message}` },
          { status: 500 }
        );
      }

      // Cancel complimentary civic_institution_free subscription if no linked institutions remain
      try {
        const [{ count: remainingLinks }, { data: freePlan }] = await Promise.all([
          supabaseAdmin
            .from('listing_civic_profiles')
            .select('listing_id', { count: 'exact', head: true })
            .contains('authorized_publisher_ids', [targetUserId]),
          supabaseAdmin
            .from('subscription_plans')
            .select('id')
            .eq('slug', 'civic_institution_free')
            .maybeSingle(),
        ]);

        if ((remainingLinks ?? 0) === 0 && freePlan?.id) {
          await supabaseAdmin
            .from('user_subscriptions')
            .update({ status: 'cancelled' })
            .eq('user_id', targetUserId)
            .eq('plan_id', freePlan.id)
            .eq('status', 'active');
        }
      } catch {
        // Non-fatal
      }

      const pubMap = await hydratePublishersByIds(supabaseAdmin, nextIds);
      const authorizedPublishers = nextIds
        .map((id) => pubMap.get(id))
        .filter((u): u is HydratedPublisherUser => Boolean(u));

      return NextResponse.json({
        ok: true,
        authorized_publisher_ids: nextIds,
        authorized_publishers: authorizedPublishers,
      });
    }

    // -------------------------------------------------------------------------
    // ACTION 8: save_civic_quick_dials (Configure hub emergency quick-dial strip)
    // -------------------------------------------------------------------------
    if (action === 'save_civic_quick_dials') {
      const targetHubId = String(body.hubId || body.hub_id || '').trim();
      if (!UUID_REGEX.test(targetHubId)) {
        return NextResponse.json(
          { error: 'Valid hubId is required to configure quick-dials.' },
          { status: 400 }
        );
      }

      const allowed = await canActorManageCivicHub(supabaseAdmin, actor, targetHubId);
      if (!allowed) {
        return NextResponse.json(
          { error: 'Forbidden: You do not have civic management privileges for this hub.' },
          { status: 403 }
        );
      }

      const rawDials = body.quickDials ?? body.quick_dials;
      if (!Array.isArray(rawDials)) {
        return NextResponse.json(
          { error: 'Invalid quickDials payload: array expected.' },
          { status: 400 }
        );
      }

      const cleanedDials = normalizeCivicQuickDials(rawDials);

      const { data: hubRow, error: fetchHubErr } = await supabaseAdmin
        .from('service_hubs')
        .select('id, name, office_contact')
        .eq('id', targetHubId)
        .maybeSingle();

      if (fetchHubErr || !hubRow) {
        return NextResponse.json(
          { error: 'Target service hub not found.' },
          { status: 404 }
        );
      }

      const existingOffice =
        hubRow.office_contact &&
        typeof hubRow.office_contact === 'object' &&
        !Array.isArray(hubRow.office_contact)
          ? (hubRow.office_contact as Record<string, unknown>)
          : {};

      const nextOffice = {
        ...existingOffice,
        civic_quick_dials: cleanedDials,
      };

      const { error: updHubErr } = await supabaseAdmin
        .from('service_hubs')
        .update({
          office_contact: nextOffice,
          updated_at: nowIso,
        })
        .eq('id', targetHubId);

      if (updHubErr) {
        return NextResponse.json(
          { error: `Failed to save civic quick-dials: ${updHubErr.message}` },
          { status: 500 }
        );
      }

      // 13-column immutable audit log (AGENTS.md law)
      try {
        await supabaseAdmin.from('audit_logs').insert({
          timestamp: nowIso,
          actor_id: actor.userId,
          actor_name: actor.fullName || actor.email || 'Hub Manager',
          actor_role: actor.isVerifiedSuper ? 'super_admin' : 'hub_manager',
          workspace: 'civic',
          action: 'save_civic_quick_dials',
          target_id: String(targetHubId),
          target_name: String(hubRow.name || 'Service Hub'),
          details: `Updated civic emergency quick-dial strip (${cleanedDials.length} dials configured).`,
          target_table: 'service_hubs',
          metadata: {
            hub_id: targetHubId,
            dial_count: cleanedDials.length,
            dials: cleanedDials.map((d) => ({
              id: d.id,
              label: d.label,
              phone: d.phone,
              variant: d.variant,
            })),
          },
          created_at: nowIso,
        });
      } catch {
        // Non-blocking audit failure
      }

      return NextResponse.json({
        ok: true,
        hub_id: targetHubId,
        quick_dials: cleanedDials,
      });
    }

    return NextResponse.json(
      {
        error:
          'Unsupported action. Expected "upsert_civic_listing", "update_live_alert", "review_correction", "archive_civic_listing", "lookup_publisher_user", "link_civic_publisher", "revoke_civic_publisher", or "save_civic_quick_dials".',
      },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Unexpected error while managing civic records.',
      },
      { status: 500 }
    );
  }
}
