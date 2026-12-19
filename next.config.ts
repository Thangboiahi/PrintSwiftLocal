import type {NextConfig} from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import createNextIntlPlugin from 'next-intl/plugin';
import {enforceBuildEnv} from './lib/env';

const PLACEHOLDER_PATTERN = /project[-_]?id|supabase[-_]?anon[-_]?key|placeholder/i;

function resolveSafePublicSupabaseUrl(): string {
  const pub = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  if (pub && !PLACEHOLDER_PATTERN.test(pub)) {
    return pub;
  }
  const fallback = (process.env.SUPABASE_URL || '').trim();
  if (fallback && !PLACEHOLDER_PATTERN.test(fallback)) {
    return fallback;
  }
  return '';
}

function resolveSafePublicSupabaseAnonKey(): string {
  const pub = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (pub && !PLACEHOLDER_PATTERN.test(pub)) {
    return pub;
  }
  const fallback = (process.env.SUPABASE_ANON_KEY || '').trim();
  if (fallback && !PLACEHOLDER_PATTERN.test(fallback)) {
    return fallback;
  }
  return '';
}

const safeSupabaseUrl = resolveSafePublicSupabaseUrl();
const safeSupabaseAnonKey = resolveSafePublicSupabaseAnonKey();

if (safeSupabaseUrl) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = safeSupabaseUrl;
}
if (safeSupabaseAnonKey) {
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = safeSupabaseAnonKey;
}

const withNextIntl = createNextIntlPlugin('./i18n.ts');
enforceBuildEnv();

export const PWA_RUNTIME_CACHING = [
  {
    urlPattern:
      /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/storage\/v1\/object\/public\/(media|listings|panoramas|avatars|.*)\/.*/i,
    handler: 'CacheFirst' as const,
    options: {
      cacheName: 'supabase-media-cache-v1',
      expiration: {
        maxEntries: 100,
        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      },
      cacheableResponse: {
        statuses: [0, 200],
      },
    },
  },
  {
    urlPattern: /\/_next\/image\?url=.*supabase\.(co|in).*/i,
    handler: 'StaleWhileRevalidate' as const,
    options: {
      cacheName: 'supabase-next-image-cache-v1',
      expiration: {
        maxEntries: 100,
        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      },
      cacheableResponse: {
        statuses: [0, 200],
      },
    },
  },
];

function withPWA(config: NextConfig): NextConfig {
  return {
    ...config,
    outputFileTracingRoot: process.cwd(),
    headers: async () => {
      const existingHeaders = config.headers ? await config.headers() : [];
      const isProd = process.env.NODE_ENV === 'production';
      const securityHeaders = [
        {
          key: 'Content-Security-Policy',
          value: isProd
            ? "frame-ancestors 'self';"
            : "frame-ancestors 'self' https://aistudio.google.com https://*.google.com http://localhost:*;",
        },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(self), microphone=(), geolocation=(self)',
        },
        { key: 'X-Frame-Options', value: 'DENY' },
        ...(isProd
          ? [
              {
                key: 'Strict-Transport-Security',
                value: 'max-age=63072000; includeSubDomains; preload',
              },
            ]
          : []),
      ];
      return [
        ...existingHeaders,
        {
          source: '/:path*',
          headers: securityHeaders,
        },
        {
          source: '/sw.js',
          headers: [
            {
              key: 'Content-Type',
              value: 'application/javascript; charset=utf-8',
            },
            {
              key: 'Cache-Control',
              value: 'no-cache, no-store, must-revalidate',
            },
            {
              key: 'Service-Worker-Allowed',
              value: '/',
            },
          ],
        },
        {
          source: '/manifest.json',
          headers: [
            {
              key: 'Content-Type',
              value: 'application/manifest+json; charset=utf-8',
            },
            {
              key: 'Cache-Control',
              value: 'public, max-age=0, must-revalidate',
            },
          ],
        },
      ];
    },
  };
}

export default function createNextConfig(phase: string): NextConfig {
  const nextConfig: NextConfig = {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    poweredByHeader: false,
    reactStrictMode: true,
    devIndicators: false,
    experimental: {
      webpackMemoryOptimizations: true,
      optimizePackageImports: [
        'lucide-react',
        '@turf/turf',
        'recharts',
        'motion',
        'framer-motion',
      ],
    },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  async redirects() {
    return [
      {
        source: '/activities',
        destination: '/activity',
        permanent: false,
      },
      {
        source: '/bookmarks',
        destination: '/saved',
        permanent: false,
      },
      {
        source: '/driver',
        destination: '/workspace/driver',
        permanent: false,
      },
      // v38g: legacy `/workspace?hat=<hat>` links (notification action_urls, guides) are resolved
      // here as a real 307 before rendering. Redirecting inside app/workspace/page.tsx happened
      // after loading.tsx had streamed the shell, so it arrived as an in-stream client `replace`
      // that fired mid-hydration and flipped AppShell's pathname-keyed overlay (React #418 + #419).
      // (Not in middleware: Next rewrites absolute 127.0.0.1 redirect hosts to `localhost`, which
      // drops host-bound session cookies.) Other query params, `hat` included, pass through.
      ...(
        [
          ['owner|business', '/workspace/owner'],
          ['staff', '/workspace/staff'],
          ['driver', '/workspace/driver'],
          ['mediator|dispatch_mediator', '/workspace/mediator'],
          ['hub|hub_manager', '/workspace/hub'],
          ['advertiser|bulletin|bulletins', '/workspace/advertiser'],
          ['master_control|admin|super_admin', '/admin'],
        ] as const
      ).map(([values, destination]) => ({
        source: '/workspace',
        has: [{ type: 'query' as const, key: 'hat', value: `^(?:${values})$` }],
        destination,
        permanent: false,
      })),
    ];
  },
  env: {
    NEXT_PUBLIC_SUPABASE_URL: safeSupabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: safeSupabaseAnonKey,
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:
      process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_PLATFORM_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      '',
    NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID: (() => {
      const raw = (
        process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ||
        process.env.GOOGLE_MAPS_MAP_ID ||
        ''
      ).trim();
      return raw && !raw.startsWith('AIza') ? raw : 'DEMO_MAP_ID';
    })(),
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.co',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.in',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  transpilePackages: ['motion'],
  webpack: (config, {dev}) => {
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modify—file watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
    },
  };

  return withNextIntl(withPWA(nextConfig));
}


