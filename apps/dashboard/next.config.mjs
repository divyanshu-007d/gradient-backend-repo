/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages are prebuilt by tsup (ESM + CJS + d.ts), so Next resolves
  // them through `exports` like any npm dependency. No transpilePackages needed —
  // which also means the app consumes them exactly as a customer would.
  serverExternalPackages: ['postgres', 'playwright'],
};

export default nextConfig;
