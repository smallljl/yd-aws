/** @type {import('next').NextConfig} */
const nextConfig = {
  // 静态导出到 out/，由 S3 + CloudFront 托管（app-view 模块）
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
