import assert from 'node:assert/strict'
import { access, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yaml from 'js-yaml'
import * as tra2 from 'dsh-tra2'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

interface PackageManifest {
  name?: string
  type?: string
  main?: string
  types?: string
  exports?: string | { '.'?: { default?: string; types?: string } }
  files?: string[]
  scripts?: Record<string, string>
  dsh?: { bundle?: { patch?: string } }
  engines?: Record<string, string>
  peerDependencies?: Record<string, string>
}

interface ParsedVersion {
  major: number
  minor: number
  patch: number
  prerelease: (number | string)[]
}

function parseSemver(raw: string): ParsedVersion {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(raw.trim())
  assert.ok(match, `invalid semver version: "${raw}"`)
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]
      ? match[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part))
      : [],
  }
}

function compareSemver(a: ParsedVersion, b: ParsedVersion): number {
  for (const diff of [a.major - b.major, a.minor - b.minor, a.patch - b.patch]) {
    if (diff !== 0) return Math.sign(diff)
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const len = Math.max(a.prerelease.length, b.prerelease.length)
  for (let i = 0; i < len; i += 1) {
    const left = a.prerelease[i]
    const right = b.prerelease[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (left === right) continue
    if (typeof left === 'number' && typeof right === 'number') return Math.sign(left - right)
    if (typeof left === 'number') return -1
    if (typeof right === 'number') return 1
    return left < right ? -1 : 1
  }
  return 0
}

function satisfiesRange(version: string, range: string): boolean {
  const v = parseSemver(version)
  const comparators = range.trim().split(/\s+/).filter(Boolean)
  assert.ok(comparators.length > 0, 'semver range must not be empty')
  return comparators.every(token => {
    const match = /^(>=|<=|>|<|=)?(.+)$/.exec(token)
    assert.ok(match?.[2], `unsupported semver comparator: "${token}"`)
    const op = match[1] ?? '='
    const target = parseSemver(match[2])
    const cmp = compareSemver(v, target)
    if (op === '>=') return cmp >= 0
    if (op === '<=') return cmp <= 0
    if (op === '>') return cmp > 0
    if (op === '<') return cmp < 0
    return cmp === 0
  })
}

async function listFiles(dir: string, suffix: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const out: string[] = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...(await listFiles(path.join(dir, entry.name), suffix, rel)))
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      out.push(rel.slice(0, -suffix.length))
    }
  }
  return out.sort()
}

test('package.json entry points, prepare hook, and DSH bundle patch exist and are packaged', async () => {
  const pkg = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8')) as PackageManifest

  assert.equal(pkg.name, 'dsh-tra2')
  assert.equal(pkg.type, 'module')
  assert.equal(typeof pkg.main, 'string')
  assert.equal(typeof pkg.types, 'string')
  assert.equal(typeof pkg.dsh?.bundle?.patch, 'string')
  assert.ok(
    pkg.scripts?.prepare,
    'scripts.prepare must build dist/ so installing from git or source directory has entry files',
  )

  const exportDefault = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.']?.default
  const exportTypes = typeof pkg.exports === 'string' ? undefined : pkg.exports?.['.']?.types
  assert.equal(typeof exportDefault, 'string')
  assert.equal(typeof exportTypes, 'string')

  for (const relPath of [pkg.main!, pkg.types!, exportDefault!, exportTypes!, pkg.dsh!.bundle!.patch!]) {
    await access(path.join(rootDir, relPath))
  }

  assert.ok(Array.isArray(pkg.files))
  assert.ok(pkg.files.includes('dist'))
  assert.ok(pkg.files.includes('cordis.patch.yml'))
})

test('dist/ contains no stale compiled modules outside src/', async () => {
  const srcModules = await listFiles(path.join(rootDir, 'src'), '.ts')
  const distModules = await listFiles(path.join(rootDir, 'dist'), '.js')

  assert.deepEqual(
    distModules,
    srcModules,
    'dist/ must match src/ 1:1 with no stale compiled files left behind',
  )
})

test('package.json declares the DSH, Node.js, Cordis and Schemastery versions it supports', async () => {
  const pkg = JSON.parse(await readFile(path.join(rootDir, 'package.json'), 'utf8')) as PackageManifest

  // DSH refuses an incompatible bundle at install and startup only when these are declared.
  assert.ok(pkg.engines?.dsh, 'engines.dsh must declare the supported DSH release range')
  assert.equal(
    satisfiesRange('0.4.0-rc.1', pkg.engines.dsh),
    true,
    `engines.dsh (${pkg.engines.dsh}) must admit 0.4.0-rc.1`,
  )
  assert.equal(
    satisfiesRange('0.4.0', pkg.engines.dsh),
    true,
    `engines.dsh (${pkg.engines.dsh}) must admit 0.4.0`,
  )
  assert.equal(
    satisfiesRange('0.4.1-alpha.1', pkg.engines.dsh),
    false,
    `engines.dsh (${pkg.engines.dsh}) must reject 0.4.1-alpha.1`,
  )
  assert.equal(
    satisfiesRange('0.4.1', pkg.engines.dsh),
    false,
    `engines.dsh (${pkg.engines.dsh}) must reject 0.4.1`,
  )
  assert.equal(
    satisfiesRange('0.3.0-rc.5', pkg.engines.dsh),
    false,
    `engines.dsh (${pkg.engines.dsh}) must reject 0.3.0-rc.5`,
  )

  assert.ok(pkg.engines?.node, 'engines.node must declare the supported Node.js range')
  assert.ok(
    pkg.peerDependencies?.['@deepseek-ai/cordis'],
    'peerDependencies must declare @deepseek-ai/cordis so the host supplies the single Cordis instance',
  )
  assert.ok(
    pkg.peerDependencies?.['@deepseek-ai/schemastery'],
    'peerDependencies must declare @deepseek-ai/schemastery so the host supplies the single Schemastery instance',
  )
})

test('cordis.patch.yml points to the bundle entry with empty default modules', async () => {
  const patchText = await readFile(path.join(rootDir, 'cordis.patch.yml'), 'utf8')
  const parsed = yaml.load(patchText)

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

  const entryPath = path.resolve(rootDir, entrySpec.name as string)
  await access(entryPath)

  const entry = (await import(pathToFileURL(entryPath).href)) as { name?: unknown; apply?: unknown }
  assert.equal(entry.name, 'dsh-tra2')
  assert.equal(typeof entry.apply, 'function')
  assert.equal(entry.apply, tra2.apply)
})
