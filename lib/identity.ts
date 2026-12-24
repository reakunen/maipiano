import { createHash, randomUUID } from 'node:crypto'
import { namespace, readJson, updateJson } from './storage'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const identityId = (project: string, uid: string) => hash('firebase:' + project + ':' + uid)
type Device = { id: string; until: number }
type Identity = { owner: string; name: string; devices: Device[] }
const key = (id: string) => namespace(id) + '/identity.json'

// Pin a Firebase UID to a single library at the first verified sign-in.
// Later provider linking must never change the original library or copy one by email.
export async function register(id: string, google: string | undefined, until: number, replace?: string) {
  const device = randomUUID()
  const owner = await updateJson<Identity, string>(
    key(id),
    () => ({
      owner: google ? hash('google:' + google) : id,
      name: '',
      devices: [],
    }),
    (data) => {
      data.devices = data.devices.filter((d) => d.until > Date.now() && d.id !== replace).slice(-19)
      data.devices.push({ id: device, until })
      return data.owner
    },
  )
  return { device, owner }
}
export async function identity(id: string, device: string) {
  const data = (await readJson<Identity>(key(id)))?.value
  return data?.devices.some((d) => d.id === device && d.until > Date.now()) ? data : null
}
export async function manage(id: string, device: string, action: 'name' | 'logout' | 'all', name = '') {
  return updateJson<Identity, boolean>(
    key(id),
    () => {
      throw new Error('Missing identity')
    },
    (data) => {
      if (!data.devices.some((d) => d.id === device && d.until > Date.now())) return false
      if (action === 'name') data.name = name
      else data.devices = action === 'all' ? [] : data.devices.filter((d) => d.id !== device)
      return true
    },
  )
}
