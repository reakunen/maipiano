import { connection } from 'next/server'
import { sessionAvatar } from '@/lib/account'
import { Storefront } from '../storefront'

export default async function ShopLayout({ children }: { children: React.ReactNode }) {
  // Resolve per request even if the build environment has no account configuration.
  await connection()
  const initialAvatar = await sessionAvatar().catch(() => 'loading' as const)
  return <Storefront initialAvatar={initialAvatar}>{children}</Storefront>
}
