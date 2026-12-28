import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ValidationError } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import * as tra2 from 'dsh-tra2'
import { createTestHost } from './helpers/host.ts'

// SUT: src/index.ts (bundle entry, compiled to dist/index.js)

test('exports a Schemastery Config schema with default empty modules', () => {
  const configSchema: unknown = Reflect.get(tra2, 'Config')
  assert.ok(
    configSchema instanceof Schema,
    'dsh-tra2 must export a Schemastery Config schema',
  )
  assert.equal(configSchema.type, 'object')
  assert.ok(configSchema.dict?.modules, 'Config schema must declare a modules property')
  assert.deepEqual(configSchema(undefined), { modules: [] })
  assert.deepEqual(configSchema(null), { modules: [] })
})

test('loads and disposes without configuration or external host services', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  // `config:` without a value in cordis.patch.yml parses as null.
  for (const config of [undefined, null, {}, { modules: [] }]) {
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
})

test('reports malformed module configuration through Cordis config validation with the field path', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  for (const config of [{ modules: 'not-an-array' }, { modules: [123] }]) {
    await assert.rejects(
      () => host.mount(tra2, config),
      (error: unknown) => {
        assert.ok(
          ValidationError.is(error),
          `config ${JSON.stringify(config)} must fail schema validation, got: ${String(error)}`,
        )
        assert.ok(
          error.issues.some(issue => ValidationError.normalizePath(issue.path)[0] === 'modules'),
          `issues must point at "modules": ${error.message}`,
        )
        return true
      },
    )
  }
})
