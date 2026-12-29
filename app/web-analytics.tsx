'use client'

import { Analytics, type BeforeSendEvent } from '@vercel/analytics/next'
import { isSheetId } from '@/lib/sheets'
import { siteOrigin } from '@/lib/site'

export function sanitizePageview(event: BeforeSendEvent) {
  // Search terms, editor IDs and checkout or sign-in data can appear in the URL.
  const url = new URL(event.url, siteOrigin)
  url.search = ''
  url.hash = ''
  if (url.pathname.startsWith('/library/')) url.pathname = '/library/[id]'
  if (url.pathname.startsWith('/scores/') && isSheetId(url.pathname.split('/')[2]))
    url.pathname = '/scores/[id]'
  return { ...event, url: url.href }
}

export function WebAnalytics() {
  return <Analytics beforeSend={sanitizePageview} />
}
