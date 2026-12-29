import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { handler } from '../worker/review.ts'
import './openai-fixture.mjs'

export async function queueFixture() {
  process.env.OPENAI_API_KEY = 'fixture-openai'
  process.env.OPENAI_MONTHLY_BUDGET_USD = '90'
  const messages = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const { MessageBody } = JSON.parse(Buffer.concat(chunks).toString())
    messages.push(MessageBody)
    res.writeHead(200, { 'content-type': 'application/x-amz-json-1.0' })
    res.end(
      JSON.stringify({
        MessageId: crypto.randomUUID(),
        MD5OfMessageBody: createHash('md5').update(MessageBody).digest('hex'),
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return {
    origin,
    url: origin + '/000000000000/maipiano',
    async deliver(owner, version) {
      assert.equal(messages.length, 1)
      const body = messages.shift()
      const data = JSON.parse(body)
      assert.equal(data.version, version)
      assert.deepEqual(Object.keys(data).sort(), version ? ['job', 'owner', 'version'] : ['job', 'owner'])
      assert.equal(data.owner, owner)
      await handler({ Records: [{ body }] })
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
