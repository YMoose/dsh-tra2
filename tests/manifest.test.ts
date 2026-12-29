import assert from 'node:assert/strict'
import { test } from 'node:test'
import { satisfies } from 'semver'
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
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-app-boot'])
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-storage-domain'])
})
