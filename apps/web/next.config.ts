import type { NextConfig } from 'next';

const NOINDEX_HEADER = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];
const STATIC_ASSET_CACHE = [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }];

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['shared'],
  // Hanya untuk `next dev`: izinkan HP di jaringan lokal (Wi-Fi/hotspot laptop) memuat JS & HMR
  // saat uji tampilan mobile. Tidak berpengaruh pada build produksi.
  allowedDevOrigins: ['192.168.*.*'],
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'res.cloudinary.com' }],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      // Halaman internal staf, dev, & menu QR per meja tidak boleh terindeks di Google.
      { source: '/admin/:path*', headers: NOINDEX_HEADER },
      { source: '/cashier/:path*', headers: NOINDEX_HEADER },
      { source: '/login', headers: NOINDEX_HEADER },
      { source: '/account/:path*', headers: NOINDEX_HEADER },
      { source: '/dev/:path*', headers: NOINDEX_HEADER },
      { source: '/m/:path*', headers: NOINDEX_HEADER },
      // Cache jangka panjang untuk aset statis publik (mendukung Core Web Vitals).
      { source: '/icons/:path*', headers: STATIC_ASSET_CACHE },
      // `:path+` (bukan `*`): halaman /menu sendiri tidak boleh ikut di-cache setahun, hanya fotonya.
      { source: '/menu/:path+', headers: STATIC_ASSET_CACHE },
      { source: '/assets/:path*', headers: STATIC_ASSET_CACHE },
      { source: '/brand/:path*', headers: STATIC_ASSET_CACHE },
    ];
  },
};

export default nextConfig;
