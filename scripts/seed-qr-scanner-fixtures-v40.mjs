#!/usr/bin/env node
/**
 * DD oodle — v40-S1 QR & Scanner fixtures (idempotent).
 *
 *  - "QR Demo · Lamka Daily Needs" shop (owner.shop) with 8 EAN-13 SKUs
 *    8901234560011 … 8901234560080 and stock.
 *  - "QR Demo · Tedim Road Café" restaurant (owner.restaurant) with a menu and
 *    table QR labels 1–6 (feature_config.qr_tables).
 *  - "Lamka Gospel Night 2026" ticketed event (owner.booking): an `event_ticket`
 *    resource plus one confirmed demo ticket for visitor.lamka.
 *  - Real-estate site signboard QR links for every owner.realestate listing.
 *
 * Usage: node scripts/seed-qr-scanner-fixtures-v40.mjs
 * Env:   NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)
 * Rows are matched by owner + custom tag, so re-running updates in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HUB_SLUG = 'churachandpur';
const SEED_TAG = 'v40s1-qr-demo';
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://ddoodle.in').replace(/\/+$/, '');

const addDaysIso = (d) => new Date(Date.now() + d * 86400000).toISOString();

function gs1Check(body) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const n = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return (10 - (sum % 10)) % 10;
}
export const QR_DEMO_SKUS = Array.from({ length: 8 }, (_, i) => {
  const body = `89012345600${i + 1}`;
  return `${body}${gs1Check(body)}`;
});

const PRODUCTS = [
  ['Tata Salt 1 kg', 28, 'Staples', 40],
  ['Aashirvaad Atta 5 kg', 289, 'Staples', 18],
  ['Amul Butter 100 g', 58, 'Dairy', 25],
  ['Parle-G 250 g', 30, 'Snacks', 60],
  ['Maggi Noodles 4-pack', 56, 'Snacks', 32],
  ['Surf Excel 1 kg', 145, 'Household', 12],
  ['Colgate 150 g', 99, 'Personal care', 20],
  ['Fortune Soyabean Oil 1 L', 165, 'Staples', 0],
];

const MENU = [
  ['Starters', 'Chicken Momo (8 pc)', 'non_veg', 120],
  ['Mains', 'Pork with Bamboo Shoot', 'non_veg', 220],
  ['Mains', 'Veg Thukpa', 'veg', 110],
  ['Drinks', 'Lemon Ginger Tea', 'veg', 30],
];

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

async function must(promise, label) {
  const { data, error } = await promise;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

async function profileByEmail(admin, email) {
  const row = await must(admin.from('profiles').select('id, full_name, phone').eq('email', email).maybeSingle(), `profile ${email}`);
  if (!row?.id) throw new Error(`Demo persona ${email} not found — run reseed-v40-complete-demo first`);
  return row;
}

async function upsertListing(admin, { hubId, owner, email, title, vertical, category, subcategory, locality, lat, lng, extra = {} }) {
  const existing = await must(
    admin.from('listings').select('id').eq('owner_id', owner.id).contains('custom_tags', [SEED_TAG]).eq('listing_vertical', vertical).maybeSingle(),
    `find ${title}`
  );
  const payload = {
    title,
    owner_id: owner.id,
    owner_name: owner.full_name || 'DD oodle Demo',
    contact_email: email,
    contact_phone: owner.phone || '+919862100099',
    phone: owner.phone || '+919862100099',
    hub_id: hubId,
    status: 'published',
    verification_status: 'approved',
    is_verified: true,
    lifecycle_status: 'active',
    listing_vertical: vertical,
    root_key: vertical,
    category,
    subcategory,
    locality,
    address: `${locality}, Churachandpur, Manipur`,
    short_description: `${title} — v40-S1 QR & scanner demo.`,
    description: 'Seeded for the Universal POS & QR Scanner suite. Safe to delete.',
    lat,
    lng,
    coordinates: { lat, lng },
    location: `SRID=4326;POINT(${lng} ${lat})`,
    custom_tags: [SEED_TAG],
    paid_until: addDaysIso(360),
    claim_status: 'claimed',
    ...extra,
  };
  if (existing?.id) {
    await must(admin.from('listings').update(payload).eq('id', existing.id), `update ${title}`);
    return existing.id;
  }
  const created = await must(admin.from('listings').insert(payload).select('id').single(), `insert ${title}`);
  return created.id;
}

export async function runQrScannerFixturesSeed(admin, { log = console.log } = {}) {
  const hub = await must(admin.from('service_hubs').select('id').eq('slug', HUB_SLUG).maybeSingle(), 'hub');
  if (!hub?.id) throw new Error(`Hub ${HUB_SLUG} not found`);
  const hubId = hub.id;
  const out = { seedTag: SEED_TAG, listings: {}, skus: QR_DEMO_SKUS, qr: {} };

  // 1. Shop + EAN-13 SKUs
  const shopOwner = await profileByEmail(admin, 'owner.shop@sim.ddoodle.in');
  const shopId = await upsertListing(admin, {
    hubId,
    owner: shopOwner,
    email: 'owner.shop@sim.ddoodle.in',
    title: 'QR Demo · Lamka Daily Needs',
    vertical: 'shop_catalogue',
    category: 'shop',
    subcategory: 'Grocery & Kirana',
    locality: 'Lamka Bazar',
    lat: 24.33361,
    lng: 93.69641,
  });
  for (let i = 0; i < PRODUCTS.length; i++) {
    const [title, price, cat, stock] = PRODUCTS[i];
    const sku = QR_DEMO_SKUS[i];
    const row = {
      listing_id: shopId,
      owner_id: shopOwner.id,
      hub_id: hubId,
      title,
      price,
      unit: 'pc',
      category: cat,
      sku,
      track_inventory: true,
      stock_quantity: stock,
      stock_count: stock,
      in_stock: stock > 0,
      is_active: true,
      is_published: true,
      sort_order: i,
      paid_until: addDaysIso(360),
    };
    const found = await must(admin.from('marketplace_products').select('id').eq('listing_id', shopId).eq('sku', sku).maybeSingle(), `sku ${sku}`);
    if (found?.id) await must(admin.from('marketplace_products').update(row).eq('id', found.id), `update sku ${sku}`);
    else await must(admin.from('marketplace_products').insert(row), `insert sku ${sku}`);
  }
  out.listings.shop = { id: shopId, ownerEmail: 'owner.shop@sim.ddoodle.in' };
  out.qr.shopStorefront = `${SITE}/q/l/${shopId}`;
  out.qr.shopReview = `${SITE}/q/rv/${shopId}`;
  log(`  ✓ shop ${shopId} with ${QR_DEMO_SKUS.length} EAN-13 SKUs`);

  // 2. Restaurant + menu + table QRs 1–6
  const restOwner = await profileByEmail(admin, 'owner.restaurant@sim.ddoodle.in');
  const tables = ['1', '2', '3', '4', '5', '6'];
  const restId = await upsertListing(admin, {
    hubId,
    owner: restOwner,
    email: 'owner.restaurant@sim.ddoodle.in',
    title: 'QR Demo · Tedim Road Café',
    vertical: 'restaurant_food',
    category: 'restaurant',
    subcategory: 'Café',
    locality: 'Tedim Road',
    lat: 24.33102,
    lng: 93.69388,
    extra: { feature_config: { qr_tables: tables } },
  });
  await must(
    admin.from('listing_restaurant_profiles').upsert(
      {
        listing_id: restId,
        hub_id: hubId,
        cuisines: ['Zomi', 'Café'],
        is_kitchen_open: true,
        allow_takeaway: true,
        allow_table_booking: true,
        allow_pick_n_drop: false,
        max_table_party_size: 8,
        prep_time_mins: 15,
      },
      { onConflict: 'listing_id' }
    ),
    'restaurant profile'
  );
  for (let i = 0; i < MENU.length; i++) {
    const [cat, name, diet, price] = MENU[i];
    const found = await must(admin.from('restaurant_menu_items').select('id').eq('listing_id', restId).eq('name', name).maybeSingle(), `menu ${name}`);
    const row = { listing_id: restId, hub_id: hubId, category_name: cat, name, diet_type: diet, base_price_inr: price, in_stock: true, sort_order: i };
    if (found?.id) await must(admin.from('restaurant_menu_items').update(row).eq('id', found.id), `update ${name}`);
    else await must(admin.from('restaurant_menu_items').insert(row), `insert ${name}`);
  }
  out.listings.restaurant = { id: restId, ownerEmail: 'owner.restaurant@sim.ddoodle.in', tables };
  out.qr.restaurantTables = tables.map((t) => `${SITE}/q/t/${restId}/${t}`);
  log(`  ✓ restaurant ${restId} with ${MENU.length} menu items and tables 1–6`);

  // 3. Ticketed Lamka event
  const evOwner = await profileByEmail(admin, 'owner.booking@sim.ddoodle.in');
  const evId = await upsertListing(admin, {
    hubId,
    owner: evOwner,
    email: 'owner.booking@sim.ddoodle.in',
    title: 'Lamka Gospel Night 2026 (Ticketed)',
    vertical: 'booking_venue',
    category: 'events',
    subcategory: 'Concert / Event',
    locality: 'Public Ground, Lamka',
    lat: 24.33571,
    lng: 93.69902,
    extra: { booking_enabled: true, booking_mode: 'per_person' },
  });
  let resource = await must(
    admin.from('listing_booking_resources').select('id').eq('listing_id', evId).eq('resource_vertical', 'event_ticket').maybeSingle(),
    'event resource'
  );
  const resRow = {
    listing_id: evId,
    hub_id: hubId,
    resource_vertical: 'event_ticket',
    resource_type: 'event_entry',
    name: 'General Entry',
    description: 'One ticket admits one guest. Gate opens 5 PM.',
    booking_unit: 'slot',
    slot_duration_mins: 240,
    open_hour: 17,
    close_hour: 22,
    total_units: 300,
    max_guests: 1,
    base_rate_inr: 100,
    advance_percent: 100,
    is_active: true,
  };
  if (resource?.id) await must(admin.from('listing_booking_resources').update(resRow).eq('id', resource.id), 'update resource');
  else resource = await must(admin.from('listing_booking_resources').insert(resRow).select('id').single(), 'insert resource');

  const visitor = await profileByEmail(admin, 'visitor.lamka@sim.ddoodle.in');
  const ticketCode = 'TKT-QRDEMO1';
  const start = new Date(Date.now() + 7 * 86400000);
  start.setUTCHours(11, 30, 0, 0);
  const existingTicket = await must(admin.from('resource_bookings').select('id').eq('booking_code', ticketCode).maybeSingle(), 'ticket');
  if (!existingTicket?.id) {
    await must(
      admin.from('resource_bookings').insert({
        booking_code: ticketCode,
        hub_id: hubId,
        listing_id: evId,
        resource_id: resource.id,
        customer_id: visitor.id,
        booking_source: 'online',
        guest_name: visitor.full_name || 'Lamka Visitor',
        start_at: start.toISOString(),
        end_at: new Date(start.getTime() + 4 * 3600000).toISOString(),
        units_booked: 1,
        guests_count: 1,
        total_amount_inr: 100,
        advance_amount_inr: 100,
        balance_due_inr: 0,
        balance_at_venue_inr: 0,
        payment_rail: 'platform_escrow',
        booking_status: 'confirmed',
        payment_status: 'fully_prepaid_escrow',
        checkin_otp: '4826',
        notes: SEED_TAG,
      }),
      'insert demo ticket'
    );
  }
  out.listings.event = { id: evId, resourceId: resource.id, ownerEmail: 'owner.booking@sim.ddoodle.in', demoTicket: ticketCode };
  out.qr.eventTicketDemo = `${SITE}/q/e/${ticketCode}`;
  log(`  ✓ event ${evId} with event_ticket resource and demo ticket ${ticketCode}`);

  // 4. Real-estate signboards (links only; QR Kit Studio renders them)
  const reOwner = await profileByEmail(admin, 'owner.realestate@sim.ddoodle.in');
  const reRows = await must(admin.from('listings').select('id, title').eq('owner_id', reOwner.id).eq('status', 'published'), 're listings');
  out.qr.realEstateSignboards = (reRows || []).map((r) => ({ id: r.id, title: r.title, url: `${SITE}/q/l/${r.id}` }));
  log(`  ✓ ${out.qr.realEstateSignboards.length} real-estate signboard QR links`);

  return out;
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
  runQrScannerFixturesSeed(admin)
    .then((r) => {
      const reportsDir = path.join(ROOT_DIR, 'docs', 'reports');
      fs.mkdirSync(reportsDir, { recursive: true });
      fs.writeFileSync(path.join(reportsDir, 'v40s1_qr_fixtures.json'), `${JSON.stringify({ seededAt: new Date().toISOString(), ...r }, null, 2)}\n`);
      console.log('QR scanner fixtures seeded.');
    })
    .catch((err) => {
      console.error('QR fixtures seed failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
