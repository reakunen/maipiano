import Image from 'next/image'
import { avatarIds, originalAvatarIds, type AvatarId } from '@/lib/avatars'
import orchestra from '../public/art/cat-orchestra.png'
import encore from '../public/art/cat-orchestra-02.png'

// Circle centers in the original artwork. Clip just inside the white gutters.
const original = { image: orchestra, columns: [209, 624, 1040], rows: [215, 631, 1046], diameter: 370 }
const second = { image: encore, columns: [313, 941], rows: [310, 939], diameter: 594 }

export function Avatar({ id, eager = false }: { id: AvatarId; eager?: boolean }) {
  const index = Math.max(0, avatarIds.indexOf(id))
  const firstSheet = index < originalAvatarIds.length
  const { image, columns, rows, diameter } = firstSheet ? original : second
  const cell = firstSheet ? index : index - originalAvatarIds.length
  const x = columns[cell % columns.length]
  const y = rows[Math.floor(cell / columns.length)]
  return (
    <span className="cat-avatar" aria-hidden="true" data-avatar={id}>
      <Image
        src={image}
        alt=""
        sizes={firstSheet ? '340px' : '200px'}
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
        style={{
          width: (100 * image.width) / diameter + '%',
          height: 'auto',
          transform: `translate(${(-100 * x) / image.width}%, ${(-100 * y) / image.height}%)`,
        }}
      />
    </span>
  )
}
