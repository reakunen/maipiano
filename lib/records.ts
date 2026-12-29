import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb'
import { awsClientOptions, namespace } from './storage'

export function table() {
  if (!process.env.S3_BUCKET) throw new Error('Missing storage configuration')
  return process.env.DYNAMODB_TABLE || process.env.S3_BUCKET + '-records'
}
let instance: DynamoDBDocumentClient | undefined
export function database() {
  return (instance ??= DynamoDBDocumentClient.from(new DynamoDBClient(awsClientOptions()), {
    marshallOptions: { removeUndefinedValues: true },
  }))
}
export function accountKey(kind: 'identity' | 'library' | 'favorites' | 'test' | 'live', id: string) {
  namespace(id)
  return kind + '#' + id
}
export type Write = NonNullable<TransactWriteCommandInput['TransactItems']>[number]
export type Row<T> = { pk: string; sk: string; data: T; version?: string }
export async function get<T>(pk: string, sk = '!') {
  const { Item } = await database().send(
    new GetCommand({
      TableName: table(),
      Key: { pk, sk },
      ConsistentRead: true,
    }),
  )
  return Item as Row<T> | undefined
}
export async function query<T>(pk: string) {
  const rows: Row<T>[] = []
  let cursor: QueryCommandInput['ExclusiveStartKey']
  do {
    const page = await database().send(
      new QueryCommand({
        TableName: table(),
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': pk },
        ConsistentRead: true,
        ExclusiveStartKey: cursor,
      }),
    )
    rows.push(...((page.Items ?? []) as Row<T>[]))
    cursor = page.LastEvaluatedKey
  } while (cursor)
  return rows
}
export function put(pk: string, sk: string, data: unknown): Write {
  return { Put: { TableName: table(), Item: { pk, sk, data } } }
}
export function drop(pk: string, sk: string): Write {
  return { Delete: { TableName: table(), Key: { pk, sk } } }
}
export async function commit(writes: Write[]) {
  if (writes.length)
    await database().send(
      new TransactWriteCommand({
        TransactItems: writes,
        ClientRequestToken: randomUUID(),
      }),
    )
}
function conflict(error: unknown) {
  const e = error as { name: string; CancellationReasons?: { Code: string }[] }
  return (
    e.name === 'TransactionCanceledException' &&
    e.CancellationReasons?.some(
      ({ Code }) => Code === 'ConditionalCheckFailed' || Code === 'TransactionConflict',
    )
  )
}

// The ! row serializes changes to a single account partition. Only changed
// rows are sent. Retries must recompute the change without external effects.
export function head(pk: string, data: unknown, version?: string): Write {
  return {
    Put: {
      TableName: table(),
      Item: { pk, sk: '!', data, version: randomUUID() },
      ...(version
        ? {
            ConditionExpression: '#v = :old',
            ExpressionAttributeNames: { '#v': 'version' },
            ExpressionAttributeValues: { ':old': version },
          }
        : { ConditionExpression: 'attribute_not_exists(pk)' }),
    },
  }
}
async function retry<R>(attempt: () => Promise<R>) {
  for (let i = 0; ; i++) {
    try {
      return await attempt()
    } catch (error) {
      if (i >= 8 || !conflict(error)) throw error
      await new Promise((resolve) => setTimeout(resolve, (5 + Math.random() * 20) * 2 ** i))
    }
  }
}
export function update<T, R>(
  pk: string,
  empty: () => T,
  apply: (data: T) => R,
  extra?: (before: T, after: T) => Write[],
) {
  return retry(async () => {
    const current = await get<T>(pk)
    const data = current?.data ?? empty()
    const before = structuredClone(data)
    const result = apply(data)
    if (!current || !isDeepStrictEqual(before, data))
      await commit([head(pk, data, current?.version), ...(extra?.(before, data) ?? [])])
    return result
  })
}

// A Query can span multiple pages. Fence the read with a strongly consistent
// version check so an interleaved transaction never produces a mixed snapshot.
async function snapshot<T>(pk: string) {
  for (let i = 0; i < 8; i++) {
    const rows = await query<T>(pk)
    if (!rows.length) return { version: undefined, values: new Map<string, T>() }
    const [first, ...rest] = rows
    if (first.sk !== '!' || !first.version) throw new Error('Missing partition version')
    if ((await get(pk))?.version === first.version)
      return { version: first.version, values: new Map(rest.map((row) => [row.sk, row.data])) }
  }
  throw new Error('Concurrent reads, retry')
}
export async function records<T>(pk: string) {
  return (await snapshot<T>(pk)).values
}
export function change<T, R>(
  pk: string,
  apply: (rows: Map<string, T>) => R,
  extra?: (result: R) => Promise<Write[]>,
) {
  return retry(async () => {
    const { version, values } = await snapshot<T>(pk)
    const before = structuredClone(values)
    const result = apply(values)
    const writes: Write[] = []
    for (const [sk, data] of values) {
      if (!isDeepStrictEqual(before.get(sk), data)) writes.push(put(pk, sk, data))
    }
    for (const sk of before.keys()) if (!values.has(sk)) writes.push(drop(pk, sk))
    if (writes.length)
      await commit([head(pk, null, version), ...writes, ...(extra ? await extra(result) : [])])
    return result
  })
}
