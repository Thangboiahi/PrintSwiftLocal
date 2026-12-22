import { ImageResponse } from 'next/og';
import { NextRequest } from 'next/server';
import { generateQrCodeMatrix } from '@/lib/payments/qr-code';

export const runtime = 'nodejs';

const DEFAULT_ORIGIN =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') || 'https://ddoodle.in';

function sanitizeTargetUrl(raw: string | null): string {
  const clean = String(raw || '/').trim();
  if (!clean) return DEFAULT_ORIGIN;
  if (clean.startsWith('/') && !clean.startsWith('//')) {
    return `${DEFAULT_ORIGIN}${clean.slice(0, 180)}`;
  }
  try {
    const parsed = new URL(clean);
    const allowed = new URL(DEFAULT_ORIGIN);
    if (
      parsed.hostname === allowed.hostname ||
      parsed.hostname === 'ddoodle.in' ||
      parsed.hostname.endsWith('.ddoodle.in') ||
      parsed.hostname === 'localhost'
    ) {
      return parsed.toString().slice(0, 180);
    }
  } catch {
    // Fallback to root origin
  }
  return DEFAULT_ORIGIN;
}

function sanitizeImageUrl(raw: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (!clean) return null;
  if (clean.startsWith('/samples/') && !clean.includes('..')) {
    return `${DEFAULT_ORIGIN}${clean}`;
  }
  try {
    const parsed = new URL(clean);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.supabase.co') ||
        parsed.hostname === 'ddoodle.in' ||
        parsed.hostname.endsWith('.ddoodle.in'))
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const title = (sp.get('title') || 'DD oodle').trim().slice(0, 82);
  const subtitle = (
    sp.get('subtitle') || 'Local Discovery, Bookings, Rides & Civic Help in Lamka'
  )
    .trim()
    .slice(0, 110);
  const badge = (sp.get('badge') || 'DD oodle · Lamka').trim().slice(0, 32);
  const targetUrl = sanitizeTargetUrl(sp.get('url'));
  const safeImg = sanitizeImageUrl(sp.get('img'));

  // Build crisp scannable SVG QR code via zero-dependency matrix generator
  const matrix = generateQrCodeMatrix(targetUrl);
  const qrModules = matrix ? matrix.length : 0;
  const quiet = 3;
  const viewBoxSize = qrModules > 0 ? qrModules + quiet * 2 : 29;

  // Compact horizontal-run SVG paths to keep ImageResponse rendering instantaneous
  const qrRects: Array<{ x: number; y: number; w: number }> = [];
  if (matrix) {
    for (let r = 0; r < qrModules; r++) {
      let runStart = -1;
      for (let c = 0; c <= qrModules; c++) {
        const dark = c < qrModules && matrix[r][c];
        if (dark && runStart === -1) {
          runStart = c;
        } else if (!dark && runStart !== -1) {
          qrRects.push({ x: runStart + quiet, y: r + quiet, w: c - runStart });
          runStart = -1;
        }
      }
    }
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'stretch',
          justifyContent: 'space-between',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 58%, #064e3b 100%)',
          color: '#f8fafc',
          padding: '48px 56px',
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
        }}
      >
        {/* Left column: branding, badge, title, subtitle, tagline */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: '700px',
            paddingRight: '36px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '14px',
                background: '#10b981',
                color: '#022c22',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '26px',
                fontWeight: 900,
              }}
            >
              DD
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '26px', fontWeight: 800, color: '#f8fafc' }}>
                DD oodle
              </span>
              <span style={{ fontSize: '15px', color: '#94a3b8' }}>
                Your Daily Discovery
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                alignSelf: 'flex-start',
                background: 'rgba(16, 185, 129, 0.18)',
                border: '1px solid rgba(52, 211, 153, 0.45)',
                color: '#6ee7b7',
                borderRadius: '999px',
                padding: '8px 20px',
                fontSize: '18px',
                fontWeight: 700,
              }}
            >
              {badge}
            </div>

            <div
              style={{
                fontSize: title.length > 42 ? '42px' : '50px',
                fontWeight: 900,
                lineHeight: 1.12,
                color: '#ffffff',
                display: 'flex',
              }}
            >
              {title}
            </div>

            <div
              style={{
                fontSize: '24px',
                lineHeight: 1.35,
                color: '#cbd5e1',
                display: 'flex',
              }}
            >
              {subtitle}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: '1px solid rgba(148, 163, 184, 0.25)',
              paddingTop: '18px',
              fontSize: '18px',
              color: '#94a3b8',
            }}
          >
            <span>Discover, Book &amp; Order in Lamka</span>
            {safeImg ? (
              <span style={{ color: '#6ee7b7', fontWeight: 700 }}>ddoodle.in</span>
            ) : (
              <span style={{ color: '#6ee7b7', fontWeight: 700 }}>ddoodle.in</span>
            )}
          </div>
        </div>

        {/* Right column: crisp white scannable QR card */}
        <div
          style={{
            width: '360px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#ffffff',
            borderRadius: '28px',
            padding: '28px',
            boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
            gap: '16px',
          }}
        >
          {matrix ? (
            <svg
              width="284"
              height="284"
              viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
              style={{ display: 'flex' }}
            >
              <rect x="0" y="0" width={viewBoxSize} height={viewBoxSize} fill="#ffffff" />
              {qrRects.map((rect, idx) => (
                <rect
                  key={idx}
                  x={rect.x}
                  y={rect.y}
                  width={rect.w}
                  height={1}
                  fill="#0f172a"
                />
              ))}
            </svg>
          ) : (
            <div
              style={{
                width: '284px',
                height: '284px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#f1f5f9',
                color: '#0f172a',
                fontSize: '22px',
                fontWeight: 700,
              }}
            >
              ddoodle.in
            </div>
          )}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
            }}
          >
            <span style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
              Scan to Open on DD oodle
            </span>
            <span style={{ fontSize: '14px', color: '#475569' }}>
              Point any phone camera
            </span>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      },
    }
  );
}
