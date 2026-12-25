import { createHash, randomInt, randomUUID } from 'node:crypto'
import { avatarIds, originalAvatarIds, type AvatarId } from './avatars'
import { namespace, readJson, updateJson } from './storage'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const identityId = (project: string, uid: string) => hash('firebase:' + project + ':' + uid)
type Device = { id: string; until: number }
type Identity = { owner: string; name: string; avatar?: AvatarId; devices: Device[] }
const key = (id: string) => namespace(id) + '/identity.json'

// Sessions created before avatars launched see the same cat before and after signing in again.
function profileAvatar(data: Identity, id: string) {
  if (data.avatar && avatarIds.includes(data.avatar)) return data.avatar
  return originalAvatarIds[parseInt(id.slice(0, 8), 16) % originalAvatarIds.length]
}

// Pin a Firebase UID to a single library at the first verified sign-in.
// Later provider linking must never change the original library or copy one by email.
export async function register(id: string, google: string | undefined, until: number, replace?: string) {
  const device = randomUUID()
  const owner = await updateJson<Identity, string>(
    key(id),
    () => ({
      owner: google ? hash('google:' + google) : id,
      name: '',
      avatar: avatarIds[randomInt(avatarIds.length)],
      devices: [],
    }),
    (data) => {
      data.avatar = profileAvatar(data, id)
      data.devices = data.devices.filter((d) => d.until > Date.now() && d.id !== replace).slice(-19)
      data.devices.push({ id: device, until })
      return data.owner
    },
  )
  return { device, owner }
}
export async function identity(id: string, device: string) {
  const data = (await readJson<Identity>(key(id)))?.value
  if (!data?.devices.some((d) => d.id === device && d.until > Date.now())) return null
  return { ...data, avatar: profileAvatar(data, id) }
}
type Action = { name: string } | { avatar: AvatarId } | 'logout' | 'all'
export async function manage(id: string, device: string, action: Action) {
  return updateJson<Identity, boolean>(
    key(id),
    () => {
      throw new Error('Missing identity')
    },
    (data) => {
      if (!data.devices.some((d) => d.id === device && d.until > Date.now())) return false
      if (typeof action === 'string')
        data.devices = action === 'all' ? [] : data.devices.filter((d) => d.id !== device)
      else if ('avatar' in action) data.avatar = action.avatar
      else data.name = action.name
      return true
    },
  )
}
