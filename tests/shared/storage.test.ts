import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type { z } from 'zod'
import { record } from '../../dist/shared/record.js'
import { createWriter } from '../../dist/shared/storage.js'

type Table = KvTable<string, z.infer<typeof record>>

function writerWith(ctx: Context, put: Table['put']) {
  return createWriter(ctx, { put } as Table, record)
}

const observation = { type: 'sample', source: 'test/event', module: 'test', moduleVersion: 1 }

test('invalid metadata is reported and a valid record needs no session or call identifiers', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const rows: Array<z.infer<typeof record>> = []
  const warnings: unknown[] = []
  ctx.logger.exporter({
    export(message) {
      if (message.type === 'warn') warnings.push(message)
    },
  })
  const write = writerWith(ctx, async (_key, row) => { rows.push(row) })

  await write({ ...observation, source: ' ' })
  assert.equal(rows.length, 0)
  assert.equal(warnings.length, 1)

  await write(observation)
  assert.equal(rows.length, 1)
  assert.partialDeepStrictEqual(rows[0], { ...observation, dshVersion: getDshRuntimeVersion() })
})

test('a pending write does not block the next submission and its failure is reported', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const pending = Promise.withResolvers<void>()
  const errors: unknown[] = []
  ctx.logger.exporter({
    export(message) {
      if (message.type === 'error') errors.push(...message.args)
    },
  })
  const calls: string[] = []
  const write = writerWith(ctx, async (_key, row) => {
    calls.push(row.type)
    if (row.type === 'first') await pending.promise
  })

  const first = write({ ...observation, type: 'first' })
  await write({ ...observation, type: 'second' })
  assert.deepEqual(calls, ['first', 'second'])
  pending.reject(new Error('storage offline'))
  await first
  assert.ok(errors.some(arg => String(arg).includes('storage offline')))
})
