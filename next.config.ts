import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  outputFileTracingIncludes: { '/api/scores/*': ['./private/scores/*.pdf', './private/scores/*.json'] },
}
export default nextConfig
