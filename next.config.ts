import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  devIndicators: false,
  poweredByHeader: false,
  // Bundle Firebase Admin so jwks-rsa's CommonJS import of ESM-only jose
  // also works on Node runtimes that disable require(ESM).
  transpilePackages: ['firebase-admin', 'jwks-rsa', 'jose'],
  serverExternalPackages: ['verovio', 'pdfkit', '@eshaz/web-worker'],
  outputFileTracingIncludes: {
    '/api/scores/*': ['./private/scores/*.pdf', './private/scores/*.json'],
    '/api/notation': ['./node_modules/unicode-properties/data.trie'],
    '/api/library': ['./node_modules/unicode-properties/data.trie'],
    '/api/transcribe/*/*': ['./private/model/*.json', './private/model/*.bin'],
  },
}
export default nextConfig
