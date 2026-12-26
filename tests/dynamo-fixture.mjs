// HTTP stand-in shared by the application, browser tests and bundled worker.
// Only accept the specific DynamoDB operations and conditions used here.
export function respond(rows, op, request, res) {
  const key = ({ pk, sk }) => pk.S + '|' + sk.S
  const send = (data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/x-amz-json-1.0' })
    res.end(JSON.stringify(data))
  }
  if (op === 'GetItem') return send({ Item: rows.get(key(request.Key)) })
  if (op === 'Query') {
    const pk = request.ExpressionAttributeValues[':pk'].S
    const start = request.ExclusiveStartKey?.sk.S ?? ''
    const matches = [...rows.values()]
      .filter((row) => row.pk.S === pk && row.sk.S > start)
      .sort((a, b) => (a.sk.S < b.sk.S ? -1 : 1))
    const Items = matches.slice(0, 3)
    const { sk } = Items.at(-1) ?? {}
    return send({
      Items,
      LastEvaluatedKey: matches.length > Items.length ? { pk: { S: pk }, sk } : undefined,
    })
  }
  if (op !== 'TransactWriteItems') return send({ __type: 'UnknownOperationException' }, 400)
  const next = new Map(rows)
  for (const { Put, Delete, Update } of request.TransactItems) {
    const row = Put?.Item ?? Delete?.Key ?? Update.Key
    const id = key(row)
    const prior = rows.get(id)
    if (Put) {
      const condition = Put.ConditionExpression
      if (
        (condition === 'attribute_not_exists(pk)' && prior) ||
        (condition === '#v = :old' && prior?.version.S !== Put.ExpressionAttributeValues[':old'].S)
      )
        return send(
          {
            __type: 'TransactionCanceledException',
            CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
          },
          400,
        )
      next.set(id, row)
    } else if (Delete) next.delete(id)
    else if (Update.UpdateExpression === 'ADD #data :delta') {
      const value = Number(prior?.data.N ?? 0) + Number(Update.ExpressionAttributeValues[':delta'].N)
      next.set(id, { ...row, data: { N: String(value) } })
    } else return send({ __type: 'ValidationException' }, 400)
  }
  rows.clear()
  for (const [id, value] of next) rows.set(id, value)
  return send({})
}
