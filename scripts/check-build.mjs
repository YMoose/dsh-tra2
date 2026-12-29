import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { satisfies } from 'semver'
import pkg from '../package.json' with { type: 'json' }

// seam:verify checks the installed host. Guard both edges of the advertised range too.
const supportsDsh = version => satisfies(version, pkg.engines.dsh, { includePrerelease: true })
for (const version of ['0.4.0-rc.1', '0.4.0']) {
  assert.ok(supportsDsh(version), `Expected DSH ${version} to be supported`)
}
for (const version of ['0.3.0-rc.5', '0.4.0-rc.0', '0.4.1-alpha.1', '0.4.1']) {
  assert.ok(!supportsDsh(version), `Unexpected support for DSH ${version}`)
}
assert.ok(satisfies(process.version, pkg.engines.node), 'Unsupported Node.js version')
for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh-storage-domain']) {
  assert.ok(satisfies(pkg.devDependencies[name], pkg.peerDependencies[name]), `Invalid peer range for ${name}`)
}

// Exercise prepare with a stale output, even in a fresh CI checkout.
mkdirSync('dist', { recursive: true })
const stale = `dist/tra2-stale-${process.pid}.js`
writeFileSync(stale, '// obsolete collector\n', { flag: 'wx' })
const [pack] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--dry-run', '--json', '--foreground-scripts=false',
], { encoding: 'utf8' }))

assert.ok(!existsSync(stale), 'prepare must remove obsolete compiled files')
const files = new Set(pack.files.map(file => file.path))
const patch = pkg.dsh.bundle.patch
assert.ok(files.has(patch.replace(/^\.\//, '')), 'Missing bundle patch')
const entries = loadOverlayPatches(pkg.name, resolve(patch)).flatMap(op => op.insert ?? [])
assert.ok(entries.length, 'Bundle has no collectors')
const ids = new Set()
for (const { id, name, disabled } of entries) {
  assert.ok(id && !ids.has(id), `Missing or duplicate collector id: ${id}`)
  ids.add(id)
  assert.equal(disabled, true, `${id} must be disabled by default`)
  const path = relative('.', fileURLToPath(name)).replaceAll('\\', '/')
  assert.ok(files.has(path), `Missing collector: ${path}`)
  const plugin = await import(name)
  assert.equal(typeof plugin.apply, 'function', `Invalid collector: ${id}`)
}
