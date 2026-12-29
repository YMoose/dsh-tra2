import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import yaml from 'js-yaml'
import { satisfies } from 'semver'
import * as tra2 from 'dsh-tra2'
import pkg from '../package.json' with { type: 'json' }

test('the manifest bounds DSH compatibility and declares host requirements', () => {
  for (const version of ['0.4.0-rc.1', '0.4.0']) {
    assert.ok(satisfies(version, pkg.engines.dsh, { includePrerelease: true }), version)
  }
  for (const version of ['0.3.0-rc.5', '0.4.0-rc.0', '0.4.1-alpha.1', '0.4.1']) {
    assert.ok(!satisfies(version, pkg.engines.dsh, { includePrerelease: true }), version)
  }
  assert.ok(pkg.engines.node)
  assert.ok(pkg.peerDependencies['@deepseek-ai/cordis'])
  assert.ok(pkg.peerDependencies['@deepseek-ai/schemastery'])
})

test('the declared DSH patch loads the package entry with no collectors enabled', async () => {
  const root = new URL('../', import.meta.url)
  const parsed = yaml.load(await readFile(new URL(pkg.dsh.bundle.patch, root), 'utf8'))

  assert.ok(Array.isArray(parsed) && parsed.length === 1, 'cordis.patch.yml must be a 1-element list')
  const operation = parsed[0] as { insert?: unknown }
  assert.ok(Array.isArray(operation?.insert) && operation.insert.length === 1, 'patch must insert one entry')

  const entrySpec = operation.insert[0] as {
    id?: unknown
    name?: unknown
    config?: { modules?: unknown }
  }
  assert.equal(entrySpec.id, 'tra2')
  assert.equal(typeof entrySpec.name, 'string', 'cordis.patch.yml must declare an entry path in name')
  assert.deepEqual(entrySpec.config?.modules, [], 'default config.modules must be empty')

  const entry = await import(new URL(entrySpec.name as string, root).href)
  assert.equal(entry.name, 'dsh-tra2')
  assert.equal(entry.name, pkg.name)
  assert.equal(entry.apply, tra2.apply)
})
