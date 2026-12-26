'use client'

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'
import { siteOrigin } from '@/lib/site'

export function sanitizePageview(event: BeforeSendEvent) {
  // Search terms, editor IDs and checkout or sign-in data can appear in the URL.
  const url = new URL(event.url, siteOrigin)
  url.search = ''
  url.hash = ''
  if (url.pathname.startsWith('/library/')) url.pathname = '/library/[id]'
  return { ...event, url: url.href }
}

export function WebAnalytics() {
  return <Analytics beforeSend={sanitizePageview} />
}
