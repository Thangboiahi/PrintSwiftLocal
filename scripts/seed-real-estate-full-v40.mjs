#!/usr/bin/env node
/**
 * DD oodle — v40r Real-Estate Full Demo Seeder (idempotent).
 *
 * Seeds 7 Lamka property archetypes under the demo RE owner
 * (owner.realestate@sim.ddoodle.in), including a 6-plot colony in
 * `property_layouts` with snapped shared edges and multi-scene 360° tours that
 * use the local sample panoramas in /public/samples/panoramas/.
 *
 * Usage:
 *   node scripts/generate-sample-panoramas.mjs   # once, if the WebPs are missing
 *   node scripts/seed-real-estate-full-v40.mjs
 *
 * Env: NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)
 * Re-running updates rows in place (matched by hub + title / layout name); never duplicates.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HUB_SLUG = 'churachandpur';
const OWNER_EMAIL = 'owner.realestate@sim.ddoodle.in';
const PANO = '/samples/panoramas';
const SEED_TAG = 'v40r-re-demo';

const M_LAT = 1 / 111320;
const mLng = (lat) => 1 / (111320 * Math.cos((lat * Math.PI) / 180));

/** Axis-aligned rectangle polygon (GeoJSON, closed ring) from SW corner + size in metres. */
function rectPolygon(swLat, swLng, widthM, depthM) {
  const dLng = widthM * mLng(swLat);
  const dLat = depthM * M_LAT;
  const r = (n) => Math.round(n * 1e7) / 1e7;
  const ring = [
    [r(swLng), r(swLat)],
    [r(swLng + dLng), r(swLat)],
    [r(swLng + dLng), r(swLat + dLat)],
    [r(swLng), r(swLat + dLat)],
    [r(swLng), r(swLat)],
  ];
  return { type: 'Polygon', coordinates: [ring] };
}

function ringCenter(poly) {
  const ring = poly.coordinates[0].slice(0, -1);
  const lng = ring.reduce((a, p) => a + p[0], 0) / ring.length;
  const lat = ring.reduce((a, p) => a + p[1], 0) / ring.length;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 };
}

const addDaysIso = (d) => new Date(Date.now() + d * 86400000).toISOString();
const SQFT_PER_SQM = 10.7639;

/* ───────────────────────── 360° tours ───────────────────────── */

function scene(id, title, file, sort, hotspots, extra = {}) {
  return {
    id,
    title,
    image_url: `${PANO}/${file}`,
    is_primary: sort === 0,
    sort_order: sort,
    is_sample: true,
    default_yaw: 0,
    default_pitch: 0,
    hotspots,
    ...extra,
  };
}
const link = (id, label, target, yaw, pitch = -8, targetYaw = 180) => ({
  id,
  type: 'scene_link',
  yaw,
  pitch,
  label,
  target_scene_id: target,
  target_yaw: targetYaw,
  target_pitch: 0,
});
const info = (id, label, description, yaw, pitch = 0) => ({ id, type: 'info', yaw, pitch, label, description });

const TOURS = {
  standalonePlot: [
    scene('plot-front', 'Plot Frontage', 'lamka-hill-plot.webp', 0, [
      link('hs-to-view', 'Walk to Hilltop View', 'plot-view', 40),
      info('hs-pillar', 'Survey Pillar', 'SE corner survey pillar with Patta reference stone.', -60, -12),
    ]),
    scene('plot-view', 'Hilltop View', 'lamka-colony-site.webp', 1, [
      link('hs-back-front', 'Back to Frontage', 'plot-front', -140),
      info('hs-road', '20 ft Approach Road', 'Blacktop approach road joining Rengkai Road in 140 m.', 90, -10),
    ]),
  ],
  colonySite: [
    scene('site-entry', 'Enclave Entry Gate', 'lamka-colony-site.webp', 0, [
      link('hs-to-ridge', 'Walk the Internal Lane', 'site-ridge', 10),
      info('hs-lane', '16 ft Internal Lane', 'Shared PCC lane serving all 6 plots.', -30, -15),
    ]),
    scene('site-ridge', 'Ridge Overlook', 'lamka-hill-plot.webp', 1, [
      link('hs-back-entry', 'Back to Entry Gate', 'site-entry', -170),
    ]),
  ],
  housePlot: [
    scene('front-yard', 'Front Yard', 'lamka-front-yard.webp', 0, [
      link('hs-yard-living', 'Enter Living Room', 'living-room', 0, -5),
      info('hs-yard-gate', 'Car Gate', '10 ft steel gate, room for 2 cars.', 120, -12),
    ]),
    scene('living-room', 'Living Room', 'lamka-living-room.webp', 1, [
      link('hs-living-yard', 'Back to Front Yard', 'front-yard', 120, -5, 0),
      link('hs-living-kitchen', 'Go to Kitchen', 'kitchen', -60, -5),
      info('hs-living-window', 'East Windows', 'Morning sun; double-glazed teak frames.', -150, 6),
    ]),
    scene('kitchen', 'Kitchen', 'lamka-kitchen.webp', 2, [
      link('hs-kitchen-living', 'Back to Living Room', 'living-room', 120, -5, -60),
      info('hs-kitchen-slab', 'Granite Slab', 'L-shaped granite counter with PHED + tank supply.', 20, -14),
    ]),
  ],
  dorcasRent: [
    scene('d-living', 'Hall', 'lamka-living-room.webp', 0, [link('hs-d-bed', 'Bedroom', 'd-bed', -60)]),
    scene('d-bed', 'Master Bedroom', 'lamka-bedroom.webp', 1, [link('hs-d-back', 'Back to Hall', 'd-living', 120)]),
  ],
  hiangtamFlat: [
    scene('h-living', 'Living + Dining', 'lamka-living-room.webp', 0, [
      link('hs-h-kitchen', 'Kitchen', 'h-kitchen', 70),
      info('hs-h-balcony', 'Balcony', 'Street-facing balcony on 2nd floor.', -120, 4),
    ]),
    scene('h-kitchen', 'Kitchen', 'lamka-kitchen.webp', 1, [link('hs-h-back', 'Back to Living', 'h-living', -110)]),
  ],
  shop: [
    scene('shop-interior', 'Shop Interior', 'lamka-living-room.webp', 0, [
      info('hs-shop-shutter', 'Rolling Shutter', '12 ft shutter opening directly onto Tedim Road.', 0, -4),
    ]),
  ],
  pg: [
    scene('pg-room', 'Shared Room', 'lamka-bedroom.webp', 0, [
      info('hs-pg-bath', 'Attached Bath', 'Geyser + 24×7 tank water.', 90, -6),
    ]),
  ],
};

/* ───────────────────────── Archetypes ───────────────────────── */

const COLONY = {
  name: 'New Lamka Sunrise Enclave',
  locality: 'New Lamka',
  swLat: 24.3402,
  swLng: 93.7031,
  plotW: 15,
  plotD: 22,
  laneFt: 16,
};
// 2 rows × 3 columns; shared edges are exact (snapped) because they come from the same grid.
const COLONY_PLOTS = [
  { n: '1', col: 0, row: 0, status: 'available', price: 1850000, corner: true },
  { n: '2', col: 1, row: 0, status: 'available', price: 1650000 },
  { n: '3', col: 2, row: 0, status: 'under_offer', price: 1750000, corner: true },
  { n: '4', col: 0, row: 1, status: 'available', price: 1700000, corner: true },
  { n: '5', col: 1, row: 1, status: 'sold_rented', price: 1600000 },
  { n: '6', col: 2, row: 1, status: 'available', price: 1800000, corner: true },
];

function colonyPlotPolygon(p) {
  const swLat = COLONY.swLat + p.row * COLONY.plotD * M_LAT;
  const swLng = COLONY.swLng + p.col * COLONY.plotW * mLng(COLONY.swLat);
  return rectPolygon(swLat, swLng, COLONY.plotW, COLONY.plotD);
}

const standalonePoly = rectPolygon(24.3259, 93.6907, 28, 36);
const housePoly = rectPolygon(24.3437, 93.6926, 20, 26);

function archetypes() {
  const list = [];
  const sP = ringCenter(standalonePoly);
  list.push({
    key: 'standalonePlot',
    title: 'Rengkai Bible Hill Corner Patta Plot (10,850 sq.ft)',
    subcategory: 'Residential Land / Plot',
    locality: 'Rengkai',
    address: 'Upper Bible Hill Corner, Rengkai Road, Lamka',
    ...sP,
    short: 'Clear Patta corner plot · 20 ft blacktop approach · 2-scene 360° site tour.',
    description:
      'East-facing elevated residential Patta plot on Bible Hill with survey pillars, electricity pole frontage and a verified GPS boundary.',
    profile: {
      deal_type: 'sale', property_type: 'plot_land', price_inr: 3950000, price_period: 'total',
      area_sqft: Math.round(28 * 36 * SQFT_PER_SQM), area_unit: 'sqft', land_area_text: '≈ 6.0 sangam',
      furnishing: 'not_applicable', patta_status: 'verified_patta', patta_verified: true, site_verified: true,
      water_supply: 'municipal', road_access: 'car_accessible', show_exact_pin: true,
      contact_reveal_policy: 'direct_call', boundary_geojson: standalonePoly,
      main_road_name: 'Rengkai Road', main_road_distance_m: 140, approach_road_width_ft: 20,
      approach_road_surface: 'pucca_blacktop', road_frontage_ft: 92, is_corner_plot: true,
      terrain_type: 'gentle_slope', has_retaining_wall: true, boundary_demarcation: 'pillars',
      facing_direction: 'east', village_authority_noc: 'obtained', possession_status: 'immediate',
      land_use_zone: 'residential', water_source: 'phed_pipeline', electricity_connected: true,
      panorama_scenes: TOURS.standalonePlot,
    },
  });

  for (const p of COLONY_PLOTS) {
    const poly = colonyPlotPolygon(p);
    list.push({
      key: `colonyPlot${p.n}`,
      title: `${COLONY.name} — Plot #${p.n}`,
      subcategory: 'Residential Land / Plot',
      locality: COLONY.locality,
      address: `Plot ${p.n}, ${COLONY.name}, New Lamka, Churachandpur`,
      ...ringCenter(poly),
      short: `Plot #${p.n} in a 6-plot gated colony · shared 16 ft PCC lane · common Patta.`,
      description: `Demarcated ${COLONY.plotW} m × ${COLONY.plotD} m residential plot in ${COLONY.name}, with shared internal lane, PHED line and Village Authority NOC for the whole layout.`,
      layoutPlot: true,
      profile: {
        deal_type: 'sale', property_type: 'plot_land', price_inr: p.price, price_period: 'total',
        area_sqft: Math.round(COLONY.plotW * COLONY.plotD * SQFT_PER_SQM), area_unit: 'sqft',
        furnishing: 'not_applicable', patta_status: 'verified_patta', patta_verified: true, site_verified: true,
        water_supply: 'municipal', road_access: 'car_accessible', show_exact_pin: true,
        contact_reveal_policy: 'direct_call', availability_status: p.status, boundary_geojson: poly,
        plot_number: p.n, main_road_name: 'Tedim Road', main_road_distance_m: 260 + p.row * 22,
        approach_road_width_ft: COLONY.laneFt, approach_road_surface: 'concrete',
        road_frontage_ft: Math.round(COLONY.plotW * 3.281), is_corner_plot: Boolean(p.corner),
        terrain_type: 'terraced', boundary_demarcation: 'pillars', facing_direction: p.row === 0 ? 'south' : 'north',
        village_authority_noc: 'obtained', possession_status: 'immediate', land_use_zone: 'residential',
        water_source: 'phed_pipeline', electricity_connected: true,
        panorama_scenes: TOURS.colonySite,
      },
    });
  }

  list.push({
    key: 'housePlot',
    title: 'Tuibong 3BHK House with Garden Plot for Sale',
    subcategory: 'House for Sale',
    locality: 'Tuibong',
    address: 'Peace Ground Lane, Tuibong, Churachandpur',
    ...ringCenter(housePoly),
    short: 'Independent 3BHK on a 5,600 sq.ft Patta plot · 3-scene walk-through tour.',
    description:
      'RCC 3BHK house on a fenced Patta plot with front yard parking, teak-framed windows and a granite kitchen. Walk the Front Yard → Living Room → Kitchen in 360°.',
    profile: {
      deal_type: 'sale', property_type: 'house', price_inr: 8500000, price_period: 'total',
      bedrooms: 3, bathrooms: 2, area_sqft: Math.round(20 * 26 * SQFT_PER_SQM), area_unit: 'sqft',
      furnishing: 'semi_furnished', patta_status: 'verified_patta', patta_verified: true, site_verified: true,
      water_supply: '24x7', road_access: 'car_accessible', parking_available: true, power_backup: true,
      show_exact_pin: true, contact_reveal_policy: 'direct_call', boundary_geojson: housePoly,
      main_road_name: 'Tuibong Main Road', main_road_distance_m: 85, approach_road_width_ft: 14,
      approach_road_surface: 'concrete', road_frontage_ft: 65, terrain_type: 'flat',
      boundary_demarcation: 'walled', facing_direction: 'south_east', village_authority_noc: 'obtained',
      possession_status: 'immediate', land_use_zone: 'residential', water_source: 'phed_pipeline',
      electricity_connected: true, total_floors: 1,
      panorama_scenes: TOURS.housePlot,
    },
  });

  list.push({
    key: 'dorcasRent',
    title: 'Dorcas Veng 2BHK Family Home for Rent',
    subcategory: 'House for Rent',
    locality: 'Dorcas Veng',
    address: 'Dorcas Veng, near Lamka Bazar, Churachandpur',
    lat: 24.3318,
    lng: 93.6962,
    short: '2BHK ground-floor home · visit-first contact · approximate pin for privacy.',
    description:
      'Quiet 2BHK with attached bath and independent meter. Exact location and phone are shared after your visit request is accepted.',
    profile: {
      deal_type: 'rent', property_type: 'house', price_inr: 9500, price_period: 'monthly', deposit_inr: 19000,
      bedrooms: 2, bathrooms: 1, area_sqft: 850, furnishing: 'semi_furnished', patta_status: 'not_applicable',
      water_supply: 'municipal', road_access: 'two_wheeler_only', show_exact_pin: false,
      contact_reveal_policy: 'after_visit_accept', main_road_name: 'Lamka Bazar Road', main_road_distance_m: 210,
      approach_road_width_ft: 8, approach_road_surface: 'concrete', floor_number: 0, total_floors: 1,
      preferred_tenants: 'family', has_independent_meter: true, has_attached_bath: true,
      available_from_date: addDaysIso(10).slice(0, 10), water_source: 'phed_pipeline',
      panorama_scenes: TOURS.dorcasRent,
    },
  });

  list.push({
    key: 'hiangtamFlat',
    title: 'Hiangtam Lamka 2BHK Flat for Rent (2nd Floor)',
    subcategory: 'Apartment for Rent',
    locality: 'Hiangtam Lamka',
    address: 'Hiangtam Lamka, Churachandpur',
    lat: 24.3366,
    lng: 93.6889,
    short: '2BHK flat on floor 2 of 3 · balcony · 360° living & kitchen.',
    description: 'Bright 2nd-floor flat with balcony, attached bath and shared rooftop tank.',
    profile: {
      deal_type: 'rent', property_type: 'apartment', price_inr: 8000, price_period: 'monthly', deposit_inr: 16000,
      bedrooms: 2, bathrooms: 1, area_sqft: 720, furnishing: 'unfurnished', patta_status: 'not_applicable',
      water_supply: 'tanker', road_access: 'car_accessible', show_exact_pin: true, contact_reveal_policy: 'direct_call',
      main_road_name: 'Hiangtam Road', main_road_distance_m: 40, approach_road_width_ft: 12,
      approach_road_surface: 'pucca_blacktop', floor_number: 2, total_floors: 3, preferred_tenants: 'working_professionals',
      has_balcony: true, has_attached_bath: true, water_source: 'shared_tank',
      panorama_scenes: TOURS.hiangtamFlat,
    },
  });

  list.push({
    key: 'shopLease',
    title: 'Tedim Road Shop Space for Lease, Lamka Bazar',
    subcategory: 'Commercial Shop',
    locality: 'Lamka Bazar',
    address: 'Tedim Road, Lamka Bazar, Churachandpur',
    lat: 24.3329,
    lng: 93.6985,
    short: 'Road-facing 260 sq.ft shop · 0 m to Tedim Road · 360° interior.',
    description: 'Ground-floor shop with a 12 ft rolling shutter opening directly onto Tedim Road.',
    profile: {
      deal_type: 'lease', property_type: 'commercial_shop', price_inr: 216000, price_period: 'yearly', deposit_inr: 50000,
      area_sqft: 260, furnishing: 'not_applicable', patta_status: 'not_applicable', water_supply: 'municipal',
      road_access: 'car_accessible', show_exact_pin: true, contact_reveal_policy: 'direct_call',
      main_road_name: 'Tedim Road', main_road_distance_m: 0, approach_road_width_ft: 30,
      approach_road_surface: 'pucca_blacktop', road_frontage_ft: 12, land_use_zone: 'commercial',
      floor_number: 0, total_floors: 2, has_independent_meter: true,
      panorama_scenes: TOURS.shop,
    },
  });

  list.push({
    key: 'studentPg',
    title: 'College Veng Student PG — Shared Room',
    subcategory: 'PG / Hostel',
    locality: 'College Veng',
    address: 'College Veng, near Churachandpur College',
    lat: 24.3297,
    lng: 93.6851,
    short: 'Shared PG room for students · footpath access · listing refresh due soon.',
    description: 'Twin-sharing room with attached bath, study desks and Wi-Fi. 3 minutes walk to the college gate.',
    expiringSoon: true,
    profile: {
      deal_type: 'pg_hostel', property_type: 'room_pg', price_inr: 3500, price_period: 'monthly', deposit_inr: 3500,
      bedrooms: 1, bathrooms: 1, area_sqft: 160, furnishing: 'furnished', patta_status: 'not_applicable',
      water_supply: '24x7', road_access: 'footpath', show_exact_pin: true, contact_reveal_policy: 'direct_call',
      main_road_name: 'College Road', main_road_distance_m: 120, approach_road_surface: 'footpath_steps',
      preferred_tenants: 'students', has_attached_bath: true, floor_number: 1, total_floors: 2,
      panorama_scenes: TOURS.pg,
    },
  });
  return list;
}

/* ───────────────────────── Seeding ───────────────────────── */

async function must(promise, label) {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

export async function runRealEstateFullSeed(supabaseAdmin, { log = console.log } = {}) {
  const hub = await must(
    supabaseAdmin.from('service_hubs').select('id, slug').eq('slug', HUB_SLUG).maybeSingle(),
    'hub lookup'
  );
  if (!hub?.id) throw new Error(`Hub "${HUB_SLUG}" not found`);
  const owner = await must(
    supabaseAdmin.from('profiles').select('*').eq('email', OWNER_EMAIL).maybeSingle(),
    'owner lookup'
  );
  if (!owner?.id) throw new Error(`Demo RE owner ${OWNER_EMAIL} not found — run reseed-v40-complete-demo first`);
  const ownerName = owner.full_name || owner.display_name || 'Lamka Realty Demo';
  const ownerPhone = owner.phone || owner.phone_number || '+919800000000';
  const paidUntil = addDaysIso(360);

  // Layout (matched by owner + name)
  const parent = rectPolygon(COLONY.swLat, COLONY.swLng, COLONY.plotW * 3, COLONY.plotD * 2);
  const layoutPayload = {
    hub_id: hub.id,
    owner_id: owner.id,
    locality: COLONY.locality,
    name: COLONY.name,
    description: '6-plot gated residential colony with a shared 16 ft PCC lane, common Patta and Village Authority NOC.',
    parent_boundary_geojson: parent,
    total_area_sqft: Math.round(COLONY.plotW * 3 * COLONY.plotD * 2 * SQFT_PER_SQM),
    total_plots: COLONY_PLOTS.length,
    internal_lane_width_ft: COLONY.laneFt,
    shared_road_specs: { main_road_name: 'Tedim Road', approach_road_surface: 'concrete', approach_road_width_ft: COLONY.laneFt },
    shared_patta_status: 'verified_patta',
    shared_village_noc: 'obtained',
    is_active: true,
    updated_at: new Date().toISOString(),
  };
  const existingLayout = await must(
    supabaseAdmin.from('property_layouts').select('id').eq('owner_id', owner.id).eq('name', COLONY.name).maybeSingle(),
    'layout lookup'
  );
  let layoutId = existingLayout?.id;
  if (layoutId) {
    await must(supabaseAdmin.from('property_layouts').update(layoutPayload).eq('id', layoutId), 'layout update');
  } else {
    const created = await must(
      supabaseAdmin.from('property_layouts').insert(layoutPayload).select('id').single(),
      'layout insert'
    );
    layoutId = created.id;
  }

  const out = { hubId: hub.id, ownerId: owner.id, layoutId, listings: {}, counts: {} };
  for (const a of archetypes()) {
    const nowIso = new Date().toISOString();
    const listingPayload = {
      owner_id: owner.id,
      owner_name: ownerName,
      contact_email: OWNER_EMAIL,
      contact_phone: ownerPhone,
      phone: ownerPhone,
      whatsapp: ownerPhone,
      hub_id: hub.id,
      title: a.title,
      category: 'real_estate',
      subcategory: a.subcategory,
      listing_vertical: 'real_estate',
      root_key: 'real_estate',
      locality: a.locality,
      address: a.address,
      location: `SRID=4326;POINT(${a.lng} ${a.lat})`,
      lat: a.lat,
      lng: a.lng,
      coordinates: { lat: a.lat, lng: a.lng },
      short_description: a.short,
      description: a.description,
      cover_image: a.profile.panorama_scenes?.[0]?.image_url || `${PANO}/lamka-hill-plot.webp`,
      gallery_images: (a.profile.panorama_scenes || []).map((s) => s.image_url),
      status: 'published',
      lifecycle_status: 'active',
      verification_status: 'approved',
      is_verified: true,
      is_featured_demo: true,
      paid_until: paidUntil,
      custom_tags: [SEED_TAG, a.profile.deal_type, a.profile.property_type],
      updated_at: nowIso,
    };
    const existing = await must(
      supabaseAdmin
        .from('listings')
        .select('id')
        .eq('hub_id', hub.id)
        .eq('title', a.title)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
      `listing lookup (${a.title})`
    );
    let listingId = existing?.id;
    if (listingId) {
      await must(supabaseAdmin.from('listings').update(listingPayload).eq('id', listingId), `listing update (${a.title})`);
    } else {
      const created = await must(
        supabaseAdmin.from('listings').insert(listingPayload).select('id').single(),
        `listing insert (${a.title})`
      );
      listingId = created.id;
    }

    const profile = {
      listing_id: listingId,
      hub_id: hub.id,
      listed_by_role: 'owner',
      availability_status: 'available',
      last_confirmed_available_at: nowIso,
      freshness_expires_at: a.expiringSoon ? addDaysIso(3) : addDaysIso(30),
      layout_id: a.layoutPlot ? layoutId : null,
      ...a.profile,
      updated_at: nowIso,
    };
    await must(
      supabaseAdmin.from('listing_real_estate_profiles').upsert(profile, { onConflict: 'listing_id' }),
      `profile upsert (${a.title})`
    );
    out.listings[a.key] = { id: listingId, title: a.title };
  }

  const scenes = archetypes().reduce((acc, a) => acc + (a.profile.panorama_scenes?.length || 0), 0);
  out.counts = {
    listings: Object.keys(out.listings).length,
    layoutPlots: COLONY_PLOTS.length,
    panoramaScenes: scenes,
  };
  log(`Real-estate v40r seed: ${out.counts.listings} listings (${out.counts.layoutPlots} colony plots), ${scenes} 360° scenes, layout ${layoutId}`);
  return out;
}

/* ───────────────────────── CLI ───────────────────────── */

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const raw of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i === -1) continue;
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    if (k && !process.env[k]) process.env[k] = v;
  }
}

const isDirect = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirect) {
  loadEnvFile(path.join(ROOT_DIR, '.env.local'));
  loadEnvFile(path.join(ROOT_DIR, '.env'));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    console.error('ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
    process.exit(1);
  }
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  runRealEstateFullSeed(admin)
    .then((r) => {
      const reportsDir = path.join(ROOT_DIR, 'docs', 'reports');
      fs.mkdirSync(reportsDir, { recursive: true });
      fs.writeFileSync(
        path.join(reportsDir, 'v40r_real_estate_seed.json'),
        `${JSON.stringify({ seededAt: new Date().toISOString(), ...r }, null, 2)}\n`
      );
    })
    .catch((err) => {
      console.error('Real-estate seed failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
