import Image from 'next/image'
import { avatarIds, type AvatarId } from '@/lib/avatars'
import orchestra from '../public/art/cat-orchestra.png'
import encore from '../public/art/cat-orchestra-02.png'

// Circle centers in the original artwork. Clip just inside the white gutters.
const original = { image: orchestra, columns: [209, 624, 1040], rows: [215, 631, 1046], diameter: 370 }
// The upper-right cell on the second sheet is retired.
const encoreCells: Partial<Record<AvatarId, [number, number]>> = {
  triangle: [313, 310],
  harp: [313, 939],
  accordion: [941, 939],
}

export function Avatar({ id, eager = false }: { id: AvatarId; eager?: boolean }) {
  const index = Math.max(0, avatarIds.indexOf(id))
  const cell = encoreCells[id]
  const [x, y] = cell ?? [original.columns[index % 3], original.rows[Math.floor(index / 3)]]
  const image = cell ? encore : original.image
  const diameter = cell ? 594 : original.diameter
  return (
    <span className="cat-avatar" aria-hidden="true" data-avatar={id}>
      <Image
        src={image}
        alt=""
        sizes={cell ? '200px' : '340px'}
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
