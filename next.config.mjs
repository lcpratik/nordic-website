/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Dev only: let phones and other computers on the local network load the dev server's scripts
  // (for example http://192.168.1.98:3000). Without this the page shows but never starts its JavaScript.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
};

export default nextConfig;
