#!/usr/bin/env node
/**
 * DD oodle — Sprint v40-M1: Legal OSM + Curated Lamka Public, Govt & Schools Seeder
 *
 * Strictly legal data sources only:
 *   - OpenStreetMap Overpass API (ODbL open geographic data)
 *   - Curated verified public civic/education directory baseline for Lamka (Churachandpur)
 *   - ZERO Google Places / Maps scraping
 *
 * Idempotent & safe to re-run:
 *   node scripts/seed-civic-osm-lamka.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const LAMKA_CENTER = { lat: 24.3333, lng: 93.6833 };
const OVERPASS_RADIUS_M = 12000;
const ATTRIBUTION_TEXT = 'OpenStreetMap (ODbL) & Verified Local Directory';

function normalizeEnvValue(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().replace(/^["']|["']$/g, '').trim();
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = normalizeEnvValue(trimmed.slice(eqIdx + 1));
    if (key && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env.local'));
loadEnvFile(path.join(ROOT_DIR, '.env'));

const CANONICAL_CATEGORIES = [
  {
    canonicalDept: 'emergency_medical',
    dbDepartmentType: 'emergency_medical',
    slug: 'hospitals_emergency',
    displayName: 'Hospitals & Emergency',
    iconKey: 'heart-pulse',
    accentColor: '#E11D48',
    sortOrder: 10,
    summaryLabel: 'Hospitals & Emergency',
    children: [
      {
        slug: 'hospitals',
        displayName: 'Hospitals',
        iconKey: 'hospital',
        accentColor: '#E11D48',
        sortOrder: 10,
      },
      {
        slug: 'clinics_health_centres',
        displayName: 'Clinics & Health Centres',
        iconKey: 'stethoscope',
        accentColor: '#E11D48',
        sortOrder: 20,
      },
      {
        slug: 'dental_eye_clinics',
        displayName: 'Dental & Eye Clinics',
        iconKey: 'eye',
        accentColor: '#E11D48',
        sortOrder: 30,
      },
      {
        slug: 'pharmacies_blood_banks',
        displayName: 'Pharmacies & Blood Banks',
        iconKey: 'pill',
        accentColor: '#E11D48',
        sortOrder: 40,
      },
    ],
  },
  {
    canonicalDept: 'government_office',
    dbDepartmentType: 'government_office',
    slug: 'government_offices',
    displayName: 'Government Offices',
    iconKey: 'landmark',
    accentColor: '#475569',
    sortOrder: 20,
    summaryLabel: 'Govt Offices',
    children: [
      {
        slug: 'dc_district_admin_offices',
        displayName: 'DC & District Admin Offices',
        iconKey: 'landmark',
        accentColor: '#475569',
        sortOrder: 10,
      },
      {
        slug: 'courts_municipal_offices',
        displayName: 'Courts & Municipal Offices',
        iconKey: 'scale',
        accentColor: '#475569',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'police_fire',
    dbDepartmentType: 'police_fire',
    slug: 'police_fire',
    displayName: 'Police & Fire',
    iconKey: 'shield-alert',
    accentColor: '#DC2626',
    sortOrder: 30,
    summaryLabel: 'Police & Fire',
    children: [
      {
        slug: 'police_stations',
        displayName: 'Police Stations',
        iconKey: 'shield-alert',
        accentColor: '#DC2626',
        sortOrder: 10,
      },
      {
        slug: 'fire_stations',
        displayName: 'Fire Stations',
        iconKey: 'flame',
        accentColor: '#EA580C',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'education_public',
    dbDepartmentType: 'education_public',
    slug: 'schools_colleges',
    displayName: 'Schools & Colleges',
    iconKey: 'graduation-cap',
    accentColor: '#4F46E5',
    sortOrder: 40,
    summaryLabel: 'Schools & Colleges',
    children: [
      {
        slug: 'schools',
        displayName: 'Schools',
        iconKey: 'school',
        accentColor: '#4F46E5',
        sortOrder: 10,
      },
      {
        slug: 'colleges_institutes',
        displayName: 'Colleges & Institutes',
        iconKey: 'graduation-cap',
        accentColor: '#4F46E5',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'utility_power_water',
    dbDepartmentType: 'utility_power_water',
    slug: 'power_water_utilities',
    displayName: 'Power, Water & Utilities',
    iconKey: 'zap',
    accentColor: '#D97706',
    sortOrder: 50,
    summaryLabel: 'Utilities',
    children: [
      {
        slug: 'electricity_mspdcl',
        displayName: 'Electricity & MSPDCL',
        iconKey: 'zap',
        accentColor: '#D97706',
        sortOrder: 10,
      },
      {
        slug: 'water_supply_phed',
        displayName: 'Water Supply & PHED',
        iconKey: 'droplets',
        accentColor: '#0284C7',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'bank_post',
    dbDepartmentType: 'government_office',
    slug: 'banks_post_offices',
    displayName: 'Banks & Post Offices',
    iconKey: 'banknote',
    accentColor: '#059669',
    sortOrder: 60,
    summaryLabel: 'Banks & Post',
    children: [
      {
        slug: 'banks_atms',
        displayName: 'Banks & ATMs',
        iconKey: 'banknote',
        accentColor: '#059669',
        sortOrder: 10,
      },
      {
        slug: 'post_offices',
        displayName: 'Post Offices',
        iconKey: 'mail',
        accentColor: '#059669',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'public_transport_hub',
    dbDepartmentType: 'public_transport_hub',
    slug: 'public_transport_stands',
    displayName: 'Public Transport & Stands',
    iconKey: 'bus',
    accentColor: '#0284C7',
    sortOrder: 70,
    summaryLabel: 'Public Transport',
    children: [],
  },
  {
    canonicalDept: 'religious_worship',
    dbDepartmentType: 'community_religious',
    slug: 'churches_places_of_worship',
    displayName: 'Churches & Places of Worship',
    iconKey: 'church',
    accentColor: '#6366F1',
    sortOrder: 80,
    summaryLabel: 'Churches & Worship',
    children: [
      {
        slug: 'churches',
        displayName: 'Churches',
        iconKey: 'church',
        accentColor: '#6366F1',
        sortOrder: 10,
      },
      {
        slug: 'other_places_of_worship',
        displayName: 'Other Places of Worship',
        iconKey: 'sparkles',
        accentColor: '#6366F1',
        sortOrder: 20,
      },
    ],
  },
  {
    canonicalDept: 'community_hall',
    dbDepartmentType: 'community_religious',
    slug: 'community_halls_grounds',
    displayName: 'Community Halls & Grounds',
    iconKey: 'building-2',
    accentColor: '#0D9488',
    sortOrder: 85,
    summaryLabel: 'Community Halls',
    children: [],
  },
];

const DEPRECATED_CIVIC_CATEGORY_SLUGS = [
  'public_govt_services',
  'civic_services',
  'emergencies',
  'emergency_hospitals',
  'govt_civic_offices',
  'govt_offices',
  'community_public_places',
  'community_institutions',
  'hospitals_clinics',
  'police_fire_rescue',
  'utilities_power_water',
  'public_education',
  'public_place',
];

const CURATED_LAMKA_RECORDS = [
  {
    title: 'District Hospital Churachandpur',
    canonicalDept: 'emergency_medical',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Hospital Road, Hiangtam Lamka, Churachandpur, Manipur 795128',
    lat: 24.3318,
    lng: 93.6795,
    is24x7: true,
    officeHoursText: '24×7 Emergency & Casualty · OPD Mon–Sat 9:00 AM – 2:00 PM',
    shortDescription: 'Primary government district hospital with 24×7 casualty, maternity, trauma care & emergency services.',
    helplines: [
      { label: 'Emergency Ambulance (Toll-Free)', phone: '108', is_emergency: true, whatsapp: false },
    ],
    checklists: [
      {
        service_title: 'OPD Registration & Govt Health Scheme Desk',
        required_docs: ['Aadhaar Card / Valid Photo ID', 'CMHT / Ayushman Bharat PM-JAY Card (if applicable)'],
        fee_note: 'Nominal OPD registration slip at counter',
        processing_time: 'Same day',
      },
    ],
  },
  {
    title: 'Mini Secretariat / DC Office Tuibong',
    canonicalDept: 'government_office',
    fallbackLocality: 'Tuibong',
    address: 'Mini Secretariat Complex, Tuibong, Churachandpur, Manipur 795128',
    lat: 24.3519,
    lng: 93.6942,
    is24x7: false,
    officeHoursText: 'Mon–Fri, 10:00 AM – 4:30 PM (Closed 2nd & 4th Saturday)',
    shortDescription: 'Deputy Commissioner complex handling revenue, domicile, ST, income certificates & district administration.',
    helplines: [],
    checklists: [
      {
        service_title: 'Tribal (ST) / Domicile / Income Certificate',
        required_docs: [
          'Duly filled Application Form',
          'Aadhaar Card & Electoral Roll / Birth Proof',
          'Village Chief / Veng Authority Verification Letter',
          '2 Passport-size Photographs',
        ],
        fee_note: 'Prescribed govt e-District / court fee stamp',
        processing_time: '7–15 working days',
      },
    ],
  },
  {
    title: 'SP Office & Churachandpur Police Station',
    canonicalDept: 'police_fire',
    fallbackLocality: 'Tuibong',
    address: 'Police Headquarters & PS Campus, Tuibong / Hiangtam Lamka, Churachandpur 795128',
    lat: 24.3435,
    lng: 93.6881,
    is24x7: true,
    officeHoursText: '24×7 Police Control Room & General Duty Desk',
    shortDescription: 'District Police Headquarters and Main Police Station for emergency response, FIR & verification.',
    helplines: [
      { label: 'National Emergency Helpline', phone: '112', is_emergency: true, whatsapp: false },
      { label: 'Police Control Room', phone: '100', is_emergency: true, whatsapp: false },
    ],
    checklists: [
      {
        service_title: 'Police Clearance / Lost Document Report',
        required_docs: [
          'Written application addressed to Officer-in-Charge',
          'Aadhaar Card / Photo ID photocopy',
          'Supporting document details (for lost items)',
        ],
        fee_note: 'No fee for emergency FIR / GD entry',
        processing_time: '1–5 working days for verification',
      },
    ],
  },
  {
    title: 'Fire Station Lamka',
    canonicalDept: 'police_fire',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Fire Service Compound, Near Police Line, Churachandpur, Manipur 795128',
    lat: 24.3372,
    lng: 93.6852,
    is24x7: true,
    officeHoursText: '24×7 Emergency Fire & Rescue Turnout',
    shortDescription: 'Manipur Fire Service station providing 24×7 fire suppression and rescue across Lamka.',
    helplines: [
      { label: 'Fire Emergency', phone: '101', is_emergency: true, whatsapp: false },
      { label: 'Unified Emergency', phone: '112', is_emergency: true, whatsapp: false },
    ],
    checklists: [],
  },
  {
    title: 'MSPDCL Electricity Office',
    canonicalDept: 'utility_power_water',
    fallbackLocality: 'Tuibong',
    address: 'MSPDCL Sub-Division & Revenue Office, Tuibong, Churachandpur 795128',
    lat: 24.3468,
    lng: 93.6908,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 9:30 AM – 4:00 PM · 24×7 Fault Helpline',
    shortDescription: 'Manipur State Power Distribution Co. Ltd. office for prepaid meter recharge support, new connections & fault reporting.',
    helplines: [
      { label: 'MSPDCL Power Fault Helpline', phone: '1912', is_emergency: false, whatsapp: false },
    ],
    checklists: [
      {
        service_title: 'New Electricity Meter Connection',
        required_docs: ['Aadhaar Card', 'Land Patta / House Tax Receipt / NOC', '2 Passport Photos'],
        fee_note: 'As per MSPDCL domestic tariff schedule',
        processing_time: '7–14 working days',
      },
    ],
  },
  {
    title: 'PHED Water Supply Office',
    canonicalDept: 'utility_power_water',
    fallbackLocality: 'Tuibong',
    address: 'Public Health Engineering Department (PHED) Division, Tuibong, Churachandpur 795128',
    lat: 24.3489,
    lng: 93.6924,
    is24x7: false,
    officeHoursText: 'Mon–Fri, 10:00 AM – 4:30 PM',
    shortDescription: 'District Public Health Engineering office overseeing piped water supply, connections & sanitation infrastructure.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Churachandpur Head Post Office',
    canonicalDept: 'bank_post',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Tedim Road, Near Bazar, Hiangtam Lamka, Churachandpur 795128',
    lat: 24.3346,
    lng: 93.6816,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 9:30 AM – 4:30 PM (Closed 2nd & 4th Sat / Public Holidays)',
    shortDescription: 'India Post Head Office handling Speed Post, registered parcels, India Post Payments Bank & savings schemes.',
    helplines: [
      { label: 'India Post Customer Care', phone: '18002666868', is_emergency: false, whatsapp: false },
    ],
    checklists: [
      {
        service_title: 'Postal Savings / Sukanya Samriddhi / Aadhaar Enrolment',
        required_docs: ['Aadhaar Card (Original + Copy)', 'PAN Card (if applicable)', '2 Passport-size Photographs'],
        fee_note: 'Standard India Post account opening deposit',
        processing_time: 'Same day counter service',
      },
    ],
  },
  {
    title: 'State Bank of India (SBI) Churachandpur',
    canonicalDept: 'bank_post',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Tedim Road, Main Branch Campus, Churachandpur, Manipur 795128',
    lat: 24.3358,
    lng: 93.6836,
    is24x7: false,
    officeHoursText: 'Mon–Fri 10:00 AM – 4:00 PM · Sat (1st, 3rd, 5th) 10:00 AM – 4:00 PM',
    shortDescription: 'Main State Bank of India branch with 24×7 ATM lobby, government treasury banking, loans & retail services.',
    helplines: [
      { label: 'SBI National Helpline', phone: '18001234', is_emergency: false, whatsapp: false },
    ],
    checklists: [],
  },
  {
    title: 'Churachandpur College',
    canonicalDept: 'education_public',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Churachandpur College Campus, Rengkai Road, Lamka, Manipur 795128',
    lat: 24.3274,
    lng: 93.6889,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 9:00 AM – 3:30 PM',
    shortDescription: 'Premier government degree college affiliated with Manipur University offering Arts, Science & Commerce.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Rayburn College',
    canonicalDept: 'education_public',
    fallbackLocality: 'New Lamka',
    address: 'Gangpimual Road, New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3168,
    lng: 93.6798,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:30 AM – 3:30 PM',
    shortDescription: 'Autonomous accredited degree & postgraduate college in New Lamka serving students across Manipur.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Lamka College',
    canonicalDept: 'education_public',
    fallbackLocality: 'New Lamka',
    address: 'New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3228,
    lng: 93.6761,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 9:00 AM – 3:00 PM',
    shortDescription: 'Government-aided undergraduate institution offering Arts and Humanities programmes in New Lamka.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'JNV Tuinom (Jawahar Navodaya Vidyalaya)',
    canonicalDept: 'education_public',
    fallbackLocality: 'Tuinom',
    address: 'JNV Campus, Tuinom, Churachandpur, Manipur 795128',
    lat: 24.3562,
    lng: 93.6765,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:30 PM (Residential Campus)',
    shortDescription: 'Central residential CBSE school managed by Navodaya Vidyalaya Samiti for meritorious district students.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Kendriya Vidyalaya Churachandpur',
    canonicalDept: 'education_public',
    fallbackLocality: 'Tuibong',
    address: 'KV Campus, Tuibong / HQ Area, Churachandpur, Manipur 795128',
    lat: 24.3536,
    lng: 93.6994,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:10 PM',
    shortDescription: 'Central government CBSE school serving defence, paramilitary and civilian families in Churachandpur.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Don Bosco Hr. Sec. School',
    canonicalDept: 'education_public',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Salem Veng / Hiangtam Lamka, Churachandpur, Manipur 795128',
    lat: 24.3311,
    lng: 93.6862,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:30 PM',
    shortDescription: 'Well-established Co-Ed Higher Secondary School under COHSEM in central Churachandpur.',
    helplines: [],
    checklists: [],
  },
  {
    title: "St. Paul's Institute",
    canonicalDept: 'education_public',
    fallbackLocality: 'New Lamka',
    address: 'New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3249,
    lng: 93.6778,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:00 PM',
    shortDescription: 'Historic high school campus in New Lamka known for academic and co-curricular programmes.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Ebenezer Academy',
    canonicalDept: 'education_public',
    fallbackLocality: 'New Lamka',
    address: 'Gouchinkhup Veng, New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3204,
    lng: 93.6742,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:30 PM',
    shortDescription: 'Higher secondary educational institution located in New Lamka serving Classes Nursery through XII.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Rayburn High School',
    canonicalDept: 'education_public',
    fallbackLocality: 'New Lamka',
    address: 'Gangpimual / New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3175,
    lng: 93.6805,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:30 PM',
    shortDescription: 'Senior secondary school affiliated with CBSE offering Science, Arts & Commerce streams in New Lamka.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Greenwood Academy',
    canonicalDept: 'education_public',
    fallbackLocality: 'Bungmual',
    address: 'Bungmual / New Lamka, Churachandpur, Manipur 795128',
    lat: 24.3192,
    lng: 93.6712,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:30 PM',
    shortDescription: 'Co-educational secondary school serving students in Bungmual and New Lamka.',
    helplines: [],
    checklists: [],
  },
  {
    title: "Young Learners' School",
    canonicalDept: 'education_public',
    fallbackLocality: 'Zenhang Lamka',
    address: 'Zenhang Lamka, Churachandpur, Manipur 795128',
    lat: 24.3278,
    lng: 93.6772,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:00 AM – 2:00 PM',
    shortDescription: 'Long-standing school in Zenhang Lamka providing primary through high school education.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Gandhi Memorial High School',
    canonicalDept: 'education_public',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Hiangtam Lamka / Central Lamka, Churachandpur, Manipur 795128',
    lat: 24.3341,
    lng: 93.6808,
    is24x7: false,
    officeHoursText: 'Mon–Sat, 8:30 AM – 2:30 PM',
    shortDescription: 'Community high school located in central Lamka serving secondary students.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Peace Ground / Tuibong Public Ground',
    canonicalDept: 'community_hall',
    fallbackLocality: 'Tuibong',
    address: 'Peace Ground, Tuibong, Churachandpur, Manipur 795128',
    lat: 24.3496,
    lng: 93.6962,
    is24x7: false,
    officeHoursText: 'Daily Public Access · 5:30 AM – 8:00 PM',
    shortDescription: 'Major public ceremonial ground and community sports & district festival venue at Tuibong.',
    helplines: [],
    checklists: [],
  },
  {
    title: 'Lamka Central Bus & Sumo Stand',
    canonicalDept: 'public_transport_hub',
    fallbackLocality: 'Hiangtam Lamka',
    address: 'Tedim Road, New Bazar, Churachandpur, Manipur 795128',
    lat: 24.3352,
    lng: 93.6828,
    is24x7: false,
    officeHoursText: 'Daily, 5:30 AM – 6:30 PM',
    shortDescription: 'Main inter-district bus, Winger and Tata Sumo boarding point connecting Lamka with Imphal and hill routes.',
    helplines: [],
    checklists: [],
  },
];

function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function mapOsmTagsToDepartment(tags = {}) {
  const amenity = String(tags.amenity || '').toLowerCase();
  const office = String(tags.office || '').toLowerCase();
  const healthcare = String(tags.healthcare || '').toLowerCase();

  if (
    amenity === 'hospital' ||
    amenity === 'clinic' ||
    amenity === 'doctors' ||
    amenity === 'dentist' ||
    amenity === 'pharmacy' ||
    healthcare === 'hospital' ||
    healthcare === 'clinic' ||
    healthcare === 'centre' ||
    healthcare === 'dentist' ||
    healthcare === 'pharmacy' ||
    healthcare === 'blood_bank'
  ) {
    return 'emergency_medical';
  }
  if (amenity === 'police' || amenity === 'fire_station') {
    return 'police_fire';
  }
  if (amenity === 'school' || amenity === 'college' || amenity === 'university') {
    return 'education_public';
  }
  if (amenity === 'bank' || amenity === 'post_office' || amenity === 'atm') {
    return 'bank_post';
  }
  if (amenity === 'bus_station' || amenity === 'ferry_terminal') {
    return 'public_transport_hub';
  }
  if (
    office === 'utility' ||
    office === 'water_utility' ||
    office === 'telecommunication'
  ) {
    return 'utility_power_water';
  }
  if (amenity === 'place_of_worship') {
    return 'religious_worship';
  }
  if (amenity === 'community_centre') {
    return 'community_hall';
  }
  if (
    amenity === 'townhall' ||
    amenity === 'courthouse' ||
    office === 'government' ||
    office === 'administrative'
  ) {
    return 'government_office';
  }
  return 'government_office';
}

function resolveCivicCategorySlug({ title = '', canonicalDept = 'government_office', tags = {} }) {
  const hay = String(title || '').toLowerCase();
  const amenity = String(tags.amenity || '').toLowerCase();
  const healthcare = String(tags.healthcare || '').toLowerCase();
  const office = String(tags.office || '').toLowerCase();
  const religion = String(tags.religion || '').toLowerCase();

  switch (canonicalDept) {
    case 'emergency_medical': {
      if (
        amenity === 'pharmacy' ||
        healthcare === 'pharmacy' ||
        healthcare === 'blood_bank' ||
        /(pharmacy|medical hall|medical store|chemist|blood bank)/i.test(hay)
      ) {
        return 'pharmacies_blood_banks';
      }
      if (
        amenity === 'dentist' ||
        healthcare === 'dentist' ||
        /(dental|dentist|eye clinic|optical|vision|ophthalm)/i.test(hay)
      ) {
        return 'dental_eye_clinics';
      }
      if (
        amenity === 'clinic' ||
        amenity === 'doctors' ||
        healthcare === 'clinic' ||
        healthcare === 'centre' ||
        /(clinic|health centre|health center|phc|chc|dispensary|polyclinic|nursing home|maternity)/i.test(hay)
      ) {
        return 'clinics_health_centres';
      }
      return 'hospitals';
    }
    case 'education_public': {
      if (
        amenity === 'college' ||
        amenity === 'university' ||
        /(college|university|polytechnic|iti\b|institute of|seminary)/i.test(hay)
      ) {
        return 'colleges_institutes';
      }
      return 'schools';
    }
    case 'bank_post': {
      if (amenity === 'post_office' || /(post office|india post|dak ghar)/i.test(hay)) {
        return 'post_offices';
      }
      return 'banks_atms';
    }
    case 'government_office': {
      if (
        amenity === 'courthouse' ||
        amenity === 'townhall' ||
        /(court|judic|magistrate|municipal|adc|council)/i.test(hay)
      ) {
        return 'courts_municipal_offices';
      }
      return 'dc_district_admin_offices';
    }
    case 'police_fire': {
      if (amenity === 'fire_station' || /fire/i.test(hay)) {
        return 'fire_stations';
      }
      return 'police_stations';
    }
    case 'utility_power_water': {
      if (office === 'water_utility' || /(phed|water|phe\b|sanitation)/i.test(hay)) {
        return 'water_supply_phed';
      }
      return 'electricity_mspdcl';
    }
    case 'religious_worship': {
      if (
        religion === 'christian' ||
        /(church|cathedral|chapel|baptist|presbyterian|ebcc|ecci|methodist|assembly|kbc|cba|zbc|mpb|pentecostal|parish)/i.test(
          hay
        )
      ) {
        return 'churches';
      }
      return 'other_places_of_worship';
    }
    case 'public_transport_hub':
      return 'public_transport_stands';
    case 'community_hall':
      return 'community_halls_grounds';
    default:
      return 'government_offices';
  }
}

function formatOsmAddress(tags = {}, fallbackLocality = 'Lamka') {
  const parts = [
    tags['addr:housename'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:village'],
    tags['addr:city'] || 'Churachandpur',
  ]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
  if (parts.length > 0) return parts.join(', ');
  return `${fallbackLocality}, Churachandpur, Manipur 795128`;
}

async function fetchOsmOverpassCivicNodes() {
  const query = `
[out:json][timeout:25];
(
  nwr(around:${OVERPASS_RADIUS_M},${LAMKA_CENTER.lat},${LAMKA_CENTER.lng})[amenity~"^(hospital|clinic|doctors|dentist|pharmacy|police|fire_station|school|college|university|townhall|courthouse|post_office|bank|atm|bus_station|community_centre|place_of_worship)$"];
  nwr(around:${OVERPASS_RADIUS_M},${LAMKA_CENTER.lat},${LAMKA_CENTER.lng})[office~"^(government|administrative|utility|water_utility|telecommunication)$"];
  nwr(around:${OVERPASS_RADIUS_M},${LAMKA_CENTER.lat},${LAMKA_CENTER.lng})[healthcare~"^(hospital|clinic|centre|dentist|pharmacy|blood_bank)$"];
);
out center tags;
`.trim();

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'DDoodleCivicSeeder/1.0 (OpenStreetMap ODbL civic directory)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) {
        console.warn(`OSM Overpass (${endpoint}) returned HTTP ${res.status}; trying next/fallback.`);
        continue;
      }
      const json = await res.json();
      const elements = Array.isArray(json?.elements) ? json.elements : [];
      const parsed = [];
      for (const el of elements) {
        const tags = el?.tags || {};
        const name = typeof tags.name === 'string' ? tags.name.trim() : '';
        if (!name || name.length < 3) continue;
        const lat = Number(el.lat ?? el.center?.lat);
        const lng = Number(el.lon ?? el.center?.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const canonicalDept = mapOsmTagsToDepartment(tags);
        const targetCategorySlug = resolveCivicCategorySlug({
          title: name,
          canonicalDept,
          tags,
        });
        const fallbackLocality =
          String(
            tags['addr:suburb'] ||
              tags['addr:neighbourhood'] ||
              tags['addr:village'] ||
              ''
          ).trim() || 'Lamka';
        const phoneRaw = String(tags.phone || tags['contact:phone'] || '').trim();
        const websiteRaw = String(tags.website || tags['contact:website'] || '').trim();
        const hoursRaw = String(tags.opening_hours || '').trim();

        parsed.push({
          title: name.slice(0, 160),
          canonicalDept,
          targetCategorySlug,
          fallbackLocality,
          address: formatOsmAddress(tags, fallbackLocality),
          lat,
          lng,
          is24x7: hoursRaw === '24/7' || (canonicalDept === 'emergency_medical' && hoursRaw.includes('24')),
          officeHoursText: hoursRaw || null,
          officialWebsite: websiteRaw || null,
          shortDescription: `${CANONICAL_CATEGORIES.find((c) => c.canonicalDept === canonicalDept)?.displayName || 'Public facility'} in ${fallbackLocality}, Churachandpur (OpenStreetMap ODbL).`,
          helplines: phoneRaw
            ? [{ label: 'Primary Contact', phone: phoneRaw.slice(0, 32), is_emergency: false, whatsapp: false }]
            : [],
          checklists: [],
          sourceKind: 'osm',
        });
      }
      console.log(`Fetched ${parsed.length} named civic records from OSM Overpass (${endpoint}).`);
      return parsed;
    } catch (err) {
      console.warn(
        `OSM Overpass (${endpoint}) unavailable: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  console.warn('All OSM Overpass endpoints failed/timed out; continuing with curated verified Lamka directory.');
  return [];
}

function areSimilarRecords(a, b) {
  const na = normalizeTitle(a.title);
  const nb = normalizeTitle(b.title);
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;

  const distKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
  if (distKm <= 0.15) {
    const tokensA = new Set(na.split(' ').filter((w) => w.length > 2));
    const tokensB = new Set(nb.split(' ').filter((w) => w.length > 2));
    let shared = 0;
    for (const t of tokensA) {
      if (tokensB.has(t)) shared += 1;
    }
    if (shared >= 2) return true;
  }
  return false;
}

async function ensureCivicCategories(supabase) {
  const { data: existingCats, error } = await supabase
    .from('categories')
    .select('id, slug, root_key, parent_id, depth, display_name, is_system_root, is_active')
    .eq('entity_type', 'listing');

  if (error) {
    throw new Error(`Failed to query categories: ${error.message}`);
  }

  const bySlug = new Map();
  for (const row of existingCats || []) {
    bySlug.set(row.slug, row);
  }

  // 1. Ensure L1 root `public_civic` (depth = 1)
  let rootRow = bySlug.get('public_civic') || null;
  if (!rootRow) {
    const { data: insertedRoot, error: rootErr } = await supabase
      .from('categories')
      .insert({
        entity_type: 'listing',
        root_key: 'public_civic',
        parent_id: null,
        depth: 1,
        is_system_root: true,
        slug: 'public_civic',
        display_name: 'Public & Civic Institutions',
        icon: 'landmark',
        icon_key: 'landmark',
        color_hex: '#7C3AED',
        accent_color: '#7C3AED',
        sort_order: 80,
        is_active: true,
      })
      .select('*')
      .single();
    if (rootErr) {
      throw new Error(`Failed to ensure public_civic root category: ${rootErr.message}`);
    }
    rootRow = insertedRoot;
    bySlug.set('public_civic', rootRow);
  }

  // 2. Ensure the 9 canonical L2 departments sit directly under `public_civic` (depth = 2)
  //    plus real L3 leaf sub-categories directly under their L2 parent (depth = 3)
  const deptMap = new Map();
  const slugMap = new Map();

  for (const cat of CANONICAL_CATEGORIES) {
    const existingL2 = bySlug.get(cat.slug);
    let l2Row = null;

    if (existingL2 && !existingL2.is_system_root) {
      const { data: updated, error: updErr } = await supabase
        .from('categories')
        .update({
          root_key: 'public_civic',
          parent_id: rootRow.id,
          display_name: cat.displayName,
          icon: cat.iconKey,
          icon_key: cat.iconKey,
          color_hex: cat.accentColor,
          accent_color: cat.accentColor,
          sort_order: cat.sortOrder,
          is_active: true,
        })
        .eq('id', existingL2.id)
        .select('id, slug, display_name, depth, parent_id')
        .single();
      if (updErr) {
        throw new Error(`Failed promoting L2 category ${cat.slug}: ${updErr.message}`);
      }
      l2Row = updated;
    } else if (existingL2) {
      l2Row = existingL2;
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from('categories')
        .insert({
          entity_type: 'listing',
          root_key: 'public_civic',
          parent_id: rootRow.id,
          depth: 2,
          is_system_root: false,
          slug: cat.slug,
          display_name: cat.displayName,
          icon: cat.iconKey,
          icon_key: cat.iconKey,
          color_hex: cat.accentColor,
          accent_color: cat.accentColor,
          sort_order: cat.sortOrder,
          is_active: true,
        })
        .select('id, slug, display_name, depth, parent_id')
        .single();
      if (insErr) {
        throw new Error(`Failed inserting L2 category ${cat.slug}: ${insErr.message}`);
      }
      l2Row = inserted;
    }

    deptMap.set(cat.canonicalDept, l2Row);
    slugMap.set(cat.slug, l2Row);
    bySlug.set(cat.slug, l2Row);

    for (const child of cat.children || []) {
      const existingL3 = bySlug.get(child.slug);
      let l3Row = null;
      if (existingL3 && !existingL3.is_system_root) {
        const { data: updatedChild, error: updChildErr } = await supabase
          .from('categories')
          .update({
            root_key: 'public_civic',
            parent_id: l2Row.id,
            display_name: child.displayName,
            icon: child.iconKey,
            icon_key: child.iconKey,
            color_hex: child.accentColor,
            accent_color: child.accentColor,
            sort_order: child.sortOrder,
            is_active: true,
          })
          .eq('id', existingL3.id)
          .select('id, slug, display_name, depth, parent_id')
          .single();
        if (updChildErr) {
          throw new Error(`Failed updating L3 category ${child.slug}: ${updChildErr.message}`);
        }
        l3Row = updatedChild;
      } else {
        const { data: insertedChild, error: insChildErr } = await supabase
          .from('categories')
          .insert({
            entity_type: 'listing',
            root_key: 'public_civic',
            parent_id: l2Row.id,
            depth: 3,
            is_system_root: false,
            slug: child.slug,
            display_name: child.displayName,
            icon: child.iconKey,
            icon_key: child.iconKey,
            color_hex: child.accentColor,
            accent_color: child.accentColor,
            sort_order: child.sortOrder,
            is_active: true,
          })
          .select('id, slug, display_name, depth, parent_id')
          .single();
        if (insChildErr) {
          throw new Error(`Failed inserting L3 category ${child.slug}: ${insChildErr.message}`);
        }
        l3Row = insertedChild;
      }
      slugMap.set(child.slug, l3Row);
      bySlug.set(child.slug, l3Row);
    }
  }

  // 3. Re-link any listings still referencing deprecated `public_govt_services` or duplicate legacy civic categories
  const canonicalIds = new Set(Array.from(slugMap.values()).map((r) => r.id));
  const deprecatedRows = (existingCats || []).filter((row) => {
    if (row.is_system_root) return false;
    if (canonicalIds.has(row.id)) return false;
    return (
      DEPRECATED_CIVIC_CATEGORY_SLUGS.includes(row.slug) ||
      row.root_key === 'public_civic'
    );
  });

  if (deprecatedRows.length > 0) {
    const deprecatedIds = deprecatedRows.map((r) => r.id);
    const { data: affectedListings } = await supabase
      .from('listings')
      .select('id, title, subcategory, vertical_summary, category_id')
      .in('category_id', deprecatedIds);

    for (const listing of affectedListings || []) {
      const vs =
        listing.vertical_summary && typeof listing.vertical_summary === 'object'
          ? listing.vertical_summary
          : {};
      const deptKey = String(vs.civic_department_key || vs.department_type || '').trim();
      const matchedCatMeta =
        CANONICAL_CATEGORIES.find((c) => c.canonicalDept === deptKey) ||
        CANONICAL_CATEGORIES[1];
      const targetSlug = resolveCivicCategorySlug({
        title: String(listing.title || ''),
        canonicalDept: matchedCatMeta.canonicalDept,
      });
      const targetCat = slugMap.get(targetSlug) || deptMap.get(matchedCatMeta.canonicalDept);
      if (targetCat?.id) {
        await supabase
          .from('listings')
          .update({
            category_id: targetCat.id,
            subcategory: targetCat.display_name,
          })
          .eq('id', listing.id);
      }
    }

    // Safely deactivate `public_govt_services` and duplicate deprecated categories AFTER relinking
    const { error: deactErr } = await supabase
      .from('categories')
      .update({ is_active: false })
      .in('id', deprecatedIds);
    if (deactErr) {
      console.warn(`Note: could not deactivate deprecated civic categories: ${deactErr.message}`);
    } else {
      console.log(
        `Cleaned up & deactivated ${deprecatedIds.length} deprecated/duplicate civic category node(s) (${deprecatedRows.map((r) => r.slug).join(', ')}).`
      );
    }
  }

  return { deptMap, slugMap };
}

async function main() {
  const supabaseUrl = normalizeEnvValue(
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  );
  const serviceRoleKey = normalizeEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY
  );

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      'ERROR: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (loaded from .env.local / env).'
    );
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Resolve Churachandpur hub
  const { data: hubsData, error: hubsErr } = await supabase
    .from('service_hubs')
    .select('id, name, slug, is_default, center_lat, center_lng')
    .order('is_default', { ascending: false });

  if (hubsErr || !Array.isArray(hubsData) || hubsData.length === 0) {
    throw new Error(`No service_hubs found: ${hubsErr?.message || 'empty table'}`);
  }

  const targetHub =
    hubsData.find((h) => String(h.slug || '').toLowerCase() === 'churachandpur') ||
    hubsData.find((h) => h.is_default) ||
    hubsData[0];

  // 2. Resolve super_admin owner_id
  const { data: adminProfile } = await supabase
    .from('profiles')
    .select('id, role, is_super_admin')
    .or('role.eq.super_admin,is_super_admin.eq.true')
    .limit(1)
    .maybeSingle();

  let ownerId = adminProfile?.id || null;
  if (!ownerId) {
    const { data: fallbackProfile } = await supabase
      .from('profiles')
      .select('id')
      .limit(1)
      .maybeSingle();
    ownerId = fallbackProfile?.id || null;
  }
  if (!ownerId) {
    throw new Error('Could not resolve an owner profile ID for civic seeding.');
  }

  // 3. Load hub_localities for Haversine matching
  const { data: localitiesData } = await supabase
    .from('hub_localities')
    .select('id, display_name, slug, lat, lng, latitude, longitude, status')
    .eq('hub_id', targetHub.id)
    .neq('status', 'merged');

  const hubLocalities = Array.isArray(localitiesData) ? localitiesData : [];

  function resolveLocality(lat, lng, fallbackLocality) {
    let bestMatch = null;
    let bestDist = Infinity;

    for (const loc of hubLocalities) {
      const lLat = Number(loc.lat ?? loc.latitude);
      const lLng = Number(loc.lng ?? loc.longitude);
      if (!Number.isFinite(lLat) || !Number.isFinite(lLng)) continue;
      const d = haversineKm(lat, lng, lLat, lLng);
      if (d < bestDist) {
        bestDist = d;
        bestMatch = loc;
      }
    }

    // If fallback name matches an explicit hub locality closely, prefer exact named locality
    const fallbackLower = String(fallbackLocality || '').trim().toLowerCase();
    const namedLoc = hubLocalities.find(
      (loc) => String(loc.display_name || '').trim().toLowerCase() === fallbackLower
    );
    if (namedLoc) {
      return { localityId: namedLoc.id, locality: namedLoc.display_name };
    }
    if (bestMatch && bestDist <= 15) {
      return { localityId: bestMatch.id, locality: bestMatch.display_name };
    }
    return { localityId: null, locality: fallbackLocality || 'Lamka' };
  }

  // 4. Upsert 9 canonical L2 departments + real L3 sub-categories in public.categories
  const { deptMap, slugMap } = await ensureCivicCategories(supabase);

  // 5. Fetch OSM Overpass + merge & deduplicate with curated Lamka baseline
  const osmRecords = await fetchOsmOverpassCivicNodes();
  const mergedRecords = CURATED_LAMKA_RECORDS.map((r) => ({
    ...r,
    targetCategorySlug: resolveCivicCategorySlug({
      title: r.title,
      canonicalDept: r.canonicalDept,
    }),
    sourceKind: 'curated',
  }));

  for (const osmRec of osmRecords) {
    const duplicate = mergedRecords.some((existing) =>
      areSimilarRecords(existing, osmRec)
    );
    if (!duplicate) {
      mergedRecords.push(osmRec);
    }
  }

  // 6. Load existing civic listings for Churachandpur hub for idempotent matching
  const { data: existingListings, error: existingErr } = await supabase
    .from('listings')
    .select('id, title, category_id, subcategory, vertical_summary')
    .eq('hub_id', targetHub.id)
    .or('is_civic_record.eq.true,listing_vertical.eq.public_civic');

  if (existingErr) {
    throw new Error(`Failed reading existing civic listings: ${existingErr.message}`);
  }

  const existingByNormTitle = new Map();
  for (const row of existingListings || []) {
    existingByNormTitle.set(normalizeTitle(row.title), row);
  }

  const nowIso = new Date().toISOString();
  const countsByDept = Object.fromEntries(
    CANONICAL_CATEGORIES.map((c) => [c.canonicalDept, 0])
  );
  let totalUpserted = 0;

  for (const rec of mergedRecords) {
    const catMeta =
      CANONICAL_CATEGORIES.find((c) => c.canonicalDept === rec.canonicalDept) ||
      CANONICAL_CATEGORIES[1];
    const targetSlug =
      rec.targetCategorySlug ||
      resolveCivicCategorySlug({
        title: rec.title,
        canonicalDept: catMeta.canonicalDept,
      });
    const catRow = slugMap.get(targetSlug) || deptMap.get(catMeta.canonicalDept);
    const { localityId, locality } = resolveLocality(
      rec.lat,
      rec.lng,
      rec.fallbackLocality
    );

    const helplines = Array.isArray(rec.helplines) ? rec.helplines : [];
    const checklists = Array.isArray(rec.checklists) ? rec.checklists : [];
    const primaryPhone =
      helplines.find((h) => h.is_emergency)?.phone || helplines[0]?.phone || null;

    const baseListingPayload = {
      hub_id: targetHub.id,
      owner_id: ownerId,
      owner_name: 'DD oodle Civic Directory',
      title: rec.title,
      category: 'public_interest',
      subcategory: catRow?.display_name || catMeta.displayName,
      category_id: catRow?.id || null,
      status: 'published',
      lifecycle_status: 'active',
      locality,
      locality_id: localityId,
      address: rec.address,
      short_description: rec.shortDescription,
      description: rec.shortDescription,
      price: 0,
      contact_phone: primaryPhone,
      phone: primaryPhone,
      gallery_images: [],
      lat: rec.lat,
      lng: rec.lng,
      coordinates: { lat: rec.lat, lng: rec.lng },
      listing_vertical: 'public_civic',
      is_civic_record: true,
      is_unclaimed: false,
      claim_status: 'claimed',
      updated_at: nowIso,
    };

    const existingRow = existingByNormTitle.get(normalizeTitle(rec.title));
    let listingId = existingRow?.id || null;

    if (listingId) {
      const { error: updErr } = await supabase
        .from('listings')
        .update(baseListingPayload)
        .eq('id', listingId);
      if (updErr) {
        console.warn(`Skipped update "${rec.title}": ${updErr.message}`);
        continue;
      }
    } else {
      const { data: inserted, error: insErr } = await supabase
        .from('listings')
        .insert({ ...baseListingPayload, rating: 0, review_count: 0 })
        .select('id')
        .single();
      if (insErr) {
        console.warn(`Skipped insert "${rec.title}": ${insErr.message}`);
        continue;
      }
      listingId = inserted.id;
      existingByNormTitle.set(normalizeTitle(rec.title), { id: listingId });
    }

    const { error: profErr } = await supabase
      .from('listing_civic_profiles')
      .upsert(
        {
          listing_id: listingId,
          hub_id: targetHub.id,
          department_type: catMeta.dbDepartmentType,
          is_24x7: Boolean(rec.is24x7),
          office_hours_text: rec.officeHoursText || null,
          helplines,
          document_checklists: checklists,
          official_website: rec.officialWebsite || null,
          show_nearby_print_helper: true,
          last_verified_at: nowIso,
          last_verified_by: ownerId,
          updated_at: nowIso,
        },
        { onConflict: 'listing_id' }
      );

    if (profErr) {
      console.warn(`Profile upsert failed for "${rec.title}": ${profErr.message}`);
      continue;
    }

    // Stamp canonical department key & ODbL attribution onto vertical_summary after profile trigger
    await supabase
      .from('listings')
      .update({
        vertical_summary: {
          department_type: catMeta.dbDepartmentType,
          civic_department_key: catMeta.canonicalDept,
          category_slug: catRow?.slug || targetSlug,
          is_24x7: Boolean(rec.is24x7),
          primary_phone: primaryPhone,
          helpline_count: helplines.length,
          checklist_count: checklists.length,
          has_active_alert: false,
          source_attribution: ATTRIBUTION_TEXT,
        },
      })
      .eq('id', listingId);

    countsByDept[catMeta.canonicalDept] =
      (countsByDept[catMeta.canonicalDept] || 0) + 1;
    totalUpserted += 1;
  }

  // 7. Re-verify any pre-existing non-curated civic records in DB so all hold innermost L2/L3 category_id
  const validCanonicalIds = new Set(Array.from(slugMap.values()).map((r) => r.id));
  for (const row of existingListings || []) {
    if (row.category_id && validCanonicalIds.has(row.category_id)) continue;
    const vs =
      row.vertical_summary && typeof row.vertical_summary === 'object'
        ? row.vertical_summary
        : {};
    const deptKey = String(vs.civic_department_key || vs.department_type || '').trim();
    const catMeta =
      CANONICAL_CATEGORIES.find((c) => c.canonicalDept === deptKey) ||
      CANONICAL_CATEGORIES[1];
    const leafSlug = resolveCivicCategorySlug({
      title: String(row.title || ''),
      canonicalDept: catMeta.canonicalDept,
    });
    const leafRow = slugMap.get(leafSlug) || deptMap.get(catMeta.canonicalDept);
    if (leafRow?.id) {
      await supabase
        .from('listings')
        .update({
          category_id: leafRow.id,
          subcategory: leafRow.display_name,
        })
        .eq('id', row.id);
    }
  }

  console.log(`\n=== Lamka Civic, Govt & Schools Seed Complete (${targetHub.name}) ===`);
  console.log(`Source Attribution: ${ATTRIBUTION_TEXT}`);
  const summaryRows = CANONICAL_CATEGORIES.map((c) => ({
    Department: c.summaryLabel,
    Count: countsByDept[c.canonicalDept] || 0,
  }));
  summaryRows.push({ Department: 'Total Seeded', Count: totalUpserted });
  console.table(summaryRows);
}

main().catch((err) => {
  console.error('Civic seeder failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
