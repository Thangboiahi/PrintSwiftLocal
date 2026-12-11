#!/usr/bin/env node
/**
 * DD oodle — Sprint v40-I3 Standalone 21-Persona Demo Reseeder CLI
 *
 * Usage:
 *   node scripts/reseed-v40-complete-demo.mjs
 *
 * Env:
 *   NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL)
 *   SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY)
 *   SIM_PASSWORD (optional; defaults to 'LamkaSim#2026!')
 *
 * Writes:
 *   - docs/reports/v40_sim_manifest.json
 *   - Updates docs/reports/v37_sim_manifest.json personas/listings cleanly
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifySupabaseAdminKey,
  createSupabaseAdminClientForSeed,
  decodeJwtRole,
  normalizeEnvString,
  resolveSimPassword,
  runV40CompleteDemoSeed,
} from '../lib/dev/demo-seed-engine.ts';
import { runRealEstateFullSeed } from './seed-real-estate-full-v40.mjs';
import { runQrScannerFixturesSeed } from './seed-qr-scanner-fixtures-v40.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = normalizeEnvString(trimmed.slice(eqIdx + 1));
    if (key && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env.local'));
loadEnvFile(path.join(ROOT_DIR, '.env'));

async function main() {
  const supabaseUrl = normalizeEnvString(
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  );
  const serviceRoleKey = normalizeEnvString(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
  );

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      'ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) are required.'
    );
    process.exit(1);
  }

  const keyKind = classifySupabaseAdminKey(serviceRoleKey);
  if (keyKind === 'placeholder' || keyKind === 'sb_publishable' || keyKind === 'unknown') {
    console.error(
      `ERROR: SUPABASE_SERVICE_ROLE_KEY is misconfigured (kind=${keyKind}). Provide a service_role JWT or sb_secret_ key.`
    );
    process.exit(1);
  }
  if (keyKind === 'jwt') {
    const role = decodeJwtRole(serviceRoleKey);
    if (role && role !== 'service_role') {
      console.error(`ERROR: SUPABASE_SERVICE_ROLE_KEY JWT role is "${role}", expected "service_role".`);
      process.exit(1);
    }
  }

  const simPassword = resolveSimPassword();
  const supabaseAdmin = createSupabaseAdminClientForSeed(supabaseUrl, serviceRoleKey);

  console.log('Seeding DD oodle v40-I3 Complete 21-Persona Demo Dataset...');
  const result = await runV40CompleteDemoSeed(supabaseAdmin, { simPassword });

  // v40r: 7 real-estate archetypes (6-plot colony layout + multi-scene 360° tours)
  try {
    const reSeed = await runRealEstateFullSeed(supabaseAdmin);
    result.realEstateV40r = reSeed;
    for (const [key, value] of Object.entries(reSeed.listings)) {
      result.listings[`re_${key}`] = { ...value, vertical: 'real_estate', ownerEmail: 'owner.realestate@sim.ddoodle.in' };
    }
  } catch (err) {
    result.warnings.push(`Real-estate v40r seed skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  // v40-S1: QR & scanner fixtures (EAN-13 SKUs, café tables 1–6, ticketed event, RE signboards)
  try {
    result.qrScannerV40s1 = await runQrScannerFixturesSeed(supabaseAdmin);
  } catch (err) {
    result.warnings.push(`QR scanner v40-S1 seed skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Write docs/reports/v40_sim_manifest.json
  const reportsDir = path.join(ROOT_DIR, 'docs', 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const v40ManifestPath = path.join(reportsDir, 'v40_sim_manifest.json');
  fs.writeFileSync(v40ManifestPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

  // Keep docs/reports/v37_sim_manifest.json cleanly synced without erasing historical run telemetry
  const v37ManifestPath = path.join(reportsDir, 'v37_sim_manifest.json');
  let v37Existing = {};
  if (fs.existsSync(v37ManifestPath)) {
    try {
      v37Existing = JSON.parse(fs.readFileSync(v37ManifestPath, 'utf8'));
    } catch {
      v37Existing = {};
    }
  }

  const updatedV37 = {
    ...v37Existing,
    updatedAt: result.seededAt,
    personas: {
      ...(v37Existing.personas || {}),
      visitorLamka: result.personas.visitor_lamka,
      visitorTuibong: result.personas.visitor_tuibong,
      visitorRengkai: result.personas.visitor_rengkai,
      ownerFree: result.personas.owner_free,
      ownerAllInOne: result.personas.owner_allinone,
      ownerShop: result.personas.owner_shop,
      ownerBooking: result.personas.owner_booking,
      ownerRestaurant: result.personas.owner_restaurant,
      ownerPrint: result.personas.owner_print,
      ownerHotel: result.personas.owner_hotel,
      ownerRealEstate: result.personas.owner_realestate,
      advertiserBulletin: result.personas.advertiser_bulletin,
      staffShop: result.personas.staff_shop,
      staffCafe: result.personas.staff_cafe,
      driverRickshaw: result.personas.driver_rickshaw,
      driverScooty: result.personas.driver_scooty,
      driverAuto: result.personas.driver_auto,
      driverVan: result.personas.driver_van,
      driverBolero: result.personas.driver_bolero,
      mediatorLamka: result.personas.mediator_lamka,
      hubManagerLamka: result.personas.hubmanager_lamka,
    },
    listings: {
      ...(v37Existing.listings || {}),
      ...result.listings,
    },
    v40CompleteSeed: {
      seededAt: result.seededAt,
      hubId: result.hubId,
      personasCount: result.personasCount,
      subscriptionsCount: result.subscriptions.length,
      bulletinsCount: result.bulletins.length,
      driversCount: result.drivers.length,
      staffDelegationsCount: result.staffDelegations.length,
    },
  };
  fs.writeFileSync(v37ManifestPath, `${JSON.stringify(updatedV37, null, 2)}\n`, 'utf8');

  console.log(`\nDone! Provisioned ${result.personasCount} @sim.ddoodle.in personas.`);
  console.log(`- Hub: ${result.hubSlug} (${result.hubId})`);
  console.log(`- Listings: ${Object.keys(result.listings).length}`);
  console.log(`- Subscriptions (Base + Add-Ons): ${result.subscriptions.length}`);
  console.log(`- Bulletins: ${result.bulletins.length}`);
  console.log(`- Staff Delegations: ${result.staffDelegations.length}`);
  console.log(`- Online Verified Drivers: ${result.drivers.length}`);
  console.log(`- Manifests updated: docs/reports/v40_sim_manifest.json & docs/reports/v37_sim_manifest.json`);

  if (result.warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of result.warnings) {
      console.log(`  - ${w}`);
    }
  }
}

main().catch((err) => {
  console.error('Reseed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
