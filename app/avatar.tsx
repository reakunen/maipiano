import Image from 'next/image'
import { avatarIds, type AvatarId } from '@/lib/avatars'
import orchestra from '../public/art/cat-orchestra.png'

// Circle centers in the original artwork. Clip just inside the white gutters.
const columns = [209, 624, 1040]
const rows = [215, 631, 1046]
const diameter = 370

export function Avatar({ id, eager = false }: { id: AvatarId; eager?: boolean }) {
  const index = Math.max(0, avatarIds.indexOf(id))
  const x = columns[index % 3]
  const y = rows[Math.floor(index / 3)]
  return (
    <span className="cat-avatar" aria-hidden="true" data-avatar={id}>
      <Image
        src={orchestra}
        alt=""
        sizes="340px"
        loading={eager ? 'eager' : 'lazy'}
        draggable={false}
        style={{
          width: (100 * orchestra.width) / diameter + '%',
          height: 'auto',
          transform: `translate(${(-100 * x) / orchestra.width}%, ${(-100 * y) / orchestra.height}%)`,
        }}
      />
    </span>
  )
}
