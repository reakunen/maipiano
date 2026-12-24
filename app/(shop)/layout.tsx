import { Storefront } from '../storefront'

export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return <Storefront>{children}</Storefront>
}
