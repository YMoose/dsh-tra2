import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as tra2 from 'dsh-tra2'
import { createTestHost } from './helpers/host.js'

// SUT: src/index.js (bundle entry)

test('loads and disposes without configuration or external host services', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  for (const config of [undefined, {}, { modules: [] }]) {
    const fiber = await host.mount(tra2, config)
    await fiber.dispose()
  }
})

test('rejects invalid or unknown module configuration at startup', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  await assert.rejects(
    () => host.mount(tra2, { modules: ['nonexistent'] }),
    /unknown module "nonexistent"/,
  )
  await assert.rejects(() => host.mount(tra2, { modules: 'not-an-array' }), TypeError)
  await assert.rejects(() => host.mount(tra2, { modules: [123] }), TypeError)
})
