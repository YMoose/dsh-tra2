import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as tra2 from 'dsh-tra2'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('package.json entry points and DSH bundle patch exist and are packaged', async () => {
  const pkg = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8'))

  assert.equal(pkg.name, 'dsh-tra2')
  assert.equal(pkg.type, 'module')
  assert.equal(typeof pkg.main, 'string')
  assert.equal(typeof pkg.exports, 'string')
  assert.equal(typeof pkg.dsh?.bundle?.patch, 'string')

  for (const relPath of [pkg.main, pkg.exports, pkg.dsh.bundle.patch]) {
    await access(path.join(rootDir, relPath))
  }

  assert.ok(Array.isArray(pkg.files))
  assert.ok(pkg.files.includes('src'))
  assert.ok(pkg.files.includes('cordis.patch.yml'))
})

test('cordis.patch.yml points to the bundle entry with empty default modules', async () => {
  const patchText = await readFile(path.join(rootDir, 'cordis.patch.yml'), 'utf8')

  const idMatch = patchText.match(/^\s*-\s+id:\s*(\S+)\s*$/m)
  const nameMatch = patchText.match(/^\s*name:\s*(\S+)\s*$/m)
  const modulesMatch = patchText.match(/^\s*modules:\s*(\[\s*\])\s*$/m)

  assert.equal(idMatch?.[1], 'tra2')
  assert.ok(nameMatch?.[1], 'cordis.patch.yml must declare an entry path in name')
  assert.equal(modulesMatch?.[1], '[]', 'default config.modules must be empty')

  const entryPath = path.resolve(rootDir, nameMatch[1])
  await access(entryPath)

  const entry = await import(pathToFileURL(entryPath).href)
  assert.equal(entry.name, 'dsh-tra2')
  assert.equal(typeof entry.apply, 'function')
  assert.equal(entry.apply, tra2.apply)
})
