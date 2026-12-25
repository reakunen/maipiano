import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'

// Local HTTP fixture for conditional writes. The opt-in AWS test also verifies signatures and CORS.
export async function fixture({ rejectRequest } = {}) {
  const objects = new Map()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const path = decodeURIComponent(url.pathname)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS')
    const fail = (status, code) => {
      res.writeHead(status, { 'content-type': 'application/xml' })
      res.end('<Error><Code>' + code + '</Code></Error>')
    }
    if (req.method === 'OPTIONS') return res.end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (rejectRequest?.(req.method, path)) return fail(403, 'AccessDenied')
    if (req.method === 'HEAD' && /^\/fixture-bucket\/?$/.test(path)) return res.end()
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix')
      const delimiter = url.searchParams.get('delimiter')
      if (prefix !== 'app/users/' || delimiter !== '/') return fail(400, 'InvalidRequest')
      const folders = new Set()
      for (const name of objects.keys()) {
        const folder = name.match(/^\/fixture-bucket\/(app\/users\/[a-z0-9_-]+\/)/)?.[1]
        if (folder) folders.add(folder)
      }
      res.writeHead(200, { 'content-type': 'application/xml' })
      const prefixes = Array.from(
        folders,
        (folder) => '<CommonPrefixes><Prefix>' + folder + '</Prefix></CommonPrefixes>',
      )
      return res.end('<ListBucketResult>' + prefixes.join('') + '</ListBucketResult>')
    }
    const prior = objects.get(path)
    if (req.method === 'PUT') {
      if (
        (req.headers['if-none-match'] === '*' && prior) ||
        (req.headers['if-match'] && prior?.etag !== req.headers['if-match'])
      )
        return fail(412, 'PreconditionFailed')
      const body = Buffer.concat(chunks)
      const etag = '"' + createHash('sha256').update(body).digest('hex') + '"'
      objects.set(path, {
        etag,
        body,
        type: req.headers['content-type'],
        generatedBy: req.headers['x-amz-meta-generatedby'],
        revision: req.headers['x-amz-meta-revision'],
        scoreId: req.headers['x-amz-meta-scoreid'],
      })
      res.writeHead(200, { etag })
      return res.end()
    }
    if (req.method === 'DELETE') {
      objects.delete(path)
      res.writeHead(204)
      return res.end()
    }
    if (!prior) return fail(404, 'NoSuchKey')
    res.writeHead(200, { 'content-type': prior.type, 'content-length': prior.body.length, etag: prior.etag })
    res.end(prior.body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  Object.assign(process.env, {
    AWS_ENDPOINT_URL_S3: 'http://127.0.0.1:' + server.address().port,
    AWS_REGION: 'us-west-2',
    S3_BUCKET: 'fixture-bucket',
    MAIPIANO_AWS_PROFILE: '',
    AWS_PROFILE: '',
    AWS_ACCESS_KEY_ID: 'fixture',
    AWS_SECRET_ACCESS_KEY: 'fixture',
    AWS_SESSION_TOKEN: '',
    AWS_EC2_METADATA_DISABLED: 'true',
  })
  return {
    objects,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
