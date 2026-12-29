import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import pkg from '../package.json' with { type: 'json' }

// Exercise prepare with a stale output, even in a fresh CI checkout.
mkdirSync('dist', { recursive: true })
const stale = `dist/tra2-stale-${process.pid}.js`
writeFileSync(stale, '// obsolete collector\n', { flag: 'wx' })
const [pack] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--dry-run', '--json', '--foreground-scripts=false',
], { encoding: 'utf8' }))

assert.ok(!existsSync(stale), 'prepare must remove obsolete compiled files')
const files = new Set(pack.files.map(file => file.path))
const entry = pkg.exports['.']
for (const path of [pkg.main, pkg.types, entry.default, entry.types, pkg.dsh.bundle.patch]) {
  assert.ok(files.has(path.replace(/^\.\//, '')), `Missing from npm package: ${path}`)
}
