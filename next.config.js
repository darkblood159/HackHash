/** @type {import('next').NextConfig} */
const nextConfig = {
  // Do not announce the framework in an X-Powered-By header on every response.
  poweredByHeader: false,
  async headers() {
    // Safe-by-default response headers for every page. Deliberately NOT included: a Content-Security-Policy.
    // Next's own inline scripts, the sign-in redirect and the worker chunk need a policy written and tested
    // against the real deployment (nonces, the avatar hosts, Cloudflare); a wrong CSP breaks the site silently.
    // See the handoff (section 33) for the recommended next step.
    const common = [
      // The browser must trust the Content-Type we send (stops a patch/JSON being sniffed into HTML/script).
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      // Nobody else may put this site inside a frame (clickjacking).
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      // Do not leak full page addresses to other sites when following links.
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      // This site never needs the camera, microphone, location, payment or USB.
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      // Use https for the next ~6 months once a browser has seen the site over https. Ignored on plain http.
      { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
    ];
    return [
      { source: '/:path*', headers: common },
      // Machine endpoints and the admin area must never end up in search results.
      { source: '/api/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
      { source: '/admin/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] },
    ];
  },
  experimental: {
    serverComponentsExternalPackages: ['@prisma/client'],
    instrumentationHook: true,
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: 'cdn.discordapp.com' },
    ],
  },
  webpack: (config, { isServer }) => {
    // 7z-wasm (src/lib/archiveExtract.ts's 7z/RAR support) ships one build
    // that detects Node vs. browser at RUNTIME and branches accordingly —
    // standard for an Emscripten-generated dual-environment module. The
    // Node branch (`await import('module')`, plus fs/path/url) never
    // actually executes in a browser (guarded by a real `typeof process`
    // check), but webpack 5 doesn't polyfill Node core modules for
    // client bundles by default anymore, and can't statically prove that
    // runtime branch dead ahead of time — so without this, it fails at
    // BUILD time trying to resolve modules that are only ever reached in
    // a Node context. `false` tells webpack "these aren't available, and
    // that's fine" rather than trying to resolve or polyfill them.
    // Server-side bundles need no such fallback (Node natively has all of
    // these), so this only applies when !isServer.
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        module: false,
        fs: false,
        path: false,
        url: false,
      };
    }
    return config;
  },
};

module.exports = nextConfig;
