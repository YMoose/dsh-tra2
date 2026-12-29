import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { defineCollectors, type CollectorPlugin } from '../dist/collectors.js'
import { createTestHost, type TestHost } from './helpers/host.ts'

// SUT: src/collectors.ts (compiled to dist/collectors.js)

declare module '@deepseek-ai/cordis' {
  interface Events {
    'test/sample'(value: unknown): void
  }
}

function mountCollectorHost(
  host: TestHost,
  collectors: readonly CollectorPlugin[],
  modules: readonly string[],
): Promise<Fiber> {
  return host.mount({ name: 'tra2-collectors-host', ...defineCollectors(collectors) }, { modules })
}

function observe(name: string) {
  const runs: unknown[][] = []
  const stopped: unknown[][] = []
  const plugin: CollectorPlugin = {
    name,
    apply(ctx: Context) {
      const events: unknown[] = []
      runs.push(events)
      ctx.on('test/sample', value => { events.push(value) })
      ctx.effect(() => () => { stopped.push([...events]) })
    },
  }
  return { plugin, runs, stopped }
}

test('invalid selections fail before any collector starts', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const first = observe('first')
  const duplicate = observe('first')

  await assert.rejects(
    async () => mountCollectorHost(host, [first.plugin], ['first', 'missing']),
    /missing/,
  )
  await assert.rejects(
    async () => mountCollectorHost(host, [first.plugin, duplicate.plugin], ['first']),
    /duplicate/,
  )
  assert.deepEqual(first.runs, [])
  assert.deepEqual(duplicate.runs, [])
})

test('a repeated name starts one collector per plugin lifetime', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const first = observe('first')
  const plugin = await mountCollectorHost(host, [first.plugin], ['first', 'first'])

  host.ctx.emit('test/sample', 1)
  await plugin.restart()
  host.ctx.emit('test/sample', 2)
  assert.deepEqual(first.runs, [[1], [2]])
})

test('collectors receive the same events alone and in either enable order', async t => {
  for (const modules of [['alpha'], ['beta'], ['alpha', 'beta'], ['beta', 'alpha']]) {
    const host = createTestHost()
    t.after(() => host.dispose())
    const alpha = observe('alpha')
    const beta = observe('beta')
    await mountCollectorHost(host, [alpha.plugin, beta.plugin], modules)
    host.ctx.emit('test/sample', 'e1')
    host.ctx.emit('test/sample', 'e2')

    for (const { plugin, runs } of [alpha, beta]) {
      assert.deepEqual(runs, modules.includes(plugin.name) ? [['e1', 'e2']] : [],
        `${plugin.name} with modules ${modules}`)
    }
  }
})

test('updates stop only disabled collectors and re-enable them with fresh state', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const first = observe('first')
  const second = observe('second')
  const plugin = await mountCollectorHost(host, [first.plugin, second.plugin], ['first', 'second'])

  host.ctx.emit('test/sample', 'a')
  await plugin.update({ modules: ['second'] })
  assert.deepEqual(first.stopped, [['a']])
  assert.deepEqual(second.stopped, [])

  host.ctx.emit('test/sample', 'b')
  assert.deepEqual(first.runs, [['a']])
  assert.deepEqual(second.runs, [['a', 'b']])

  await plugin.update({ modules: ['first', 'second'] })
  host.ctx.emit('test/sample', 'c')
  assert.deepEqual(first.runs, [['a'], ['c']])
  assert.deepEqual(second.runs, [['a', 'b', 'c']])
  assert.deepEqual(second.stopped, [])

  await plugin.dispose()
  host.ctx.emit('test/sample', 'd')
  assert.deepEqual(first.stopped, [['a'], ['c']])
  assert.deepEqual(second.stopped, [['a', 'b', 'c']])
  assert.deepEqual(first.runs, first.stopped)
  assert.deepEqual(second.runs, second.stopped)
})

test('rejected updates leave running collectors and the last valid restart config intact', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const first = observe('first')
  const second = observe('second')
  const plugin = await mountCollectorHost(host, [first.plugin, second.plugin], [])
  await plugin.update({ modules: ['first'] })
  host.ctx.emit('test/sample', 1)

  await assert.rejects(async () => plugin.update({ modules: ['second', 'missing'] }), /missing/)
  host.ctx.emit('test/sample', 2)
  assert.deepEqual(first.runs, [[1, 2]])
  assert.deepEqual(first.stopped, [])
  assert.deepEqual(second.runs, [])

  await plugin.restart()
  host.ctx.emit('test/sample', 3)
  assert.deepEqual(first.runs, [[1, 2], [3]])
  assert.deepEqual(second.runs, [])
})

test('startup waits for an initializing collector before the first event', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const seen: unknown[] = []
  const slow = {
    name: 'slow',
    async apply(ctx: Context) {
      await new Promise<void>(resolve => setImmediate(resolve))
      ctx.on('test/sample', value => { seen.push(value) })
    },
  }

  await mountCollectorHost(host, [slow], ['slow'])
  host.ctx.emit('test/sample', 1)
  assert.deepEqual(seen, [1])
})

test('a missing dependency defers only its collector until the service is available', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const seen: unknown[] = []
  let ready!: () => void
  const started = new Promise<void>(resolve => { ready = resolve })
  const pending = {
    name: 'pending',
    inject: ['fixture'],
    apply(ctx: Context) {
      ctx.on('test/sample', value => { seen.push(value) })
      ready()
    },
  }
  const active = observe('active')
  await mountCollectorHost(host, [pending, active.plugin], ['pending', 'active'])
  host.ctx.emit('test/sample', 1)
  assert.deepEqual(active.runs, [[1]])
  assert.deepEqual(seen, [])

  const remove = host.ctx.provide('fixture', {})
  t.after(() => { remove() })
  await started
  host.ctx.emit('test/sample', 2)
  assert.deepEqual(seen, [2])
  assert.deepEqual(active.runs, [[1, 2]])
})

const broken = {
  name: 'broken',
  apply() {
    throw new Error('collector failed')
  },
}

test('startup reports collector failures and keeps successful siblings running', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const kept = observe('kept')
  await mountCollectorHost(host, [broken, kept.plugin], ['broken', 'kept'])

  host.ctx.emit('test/sample', 1)
  assert.deepEqual(kept.runs, [[1]])
  assert.ok(host.ctx.logger.buffer.some(message =>
    message.type === 'error' && message.args.some(arg => String(arg).includes('collector failed'))))
})

test('updates keep successful changes and attempt other collectors after a failure', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())
  const kept = observe('kept')
  const removed = observe('removed')
  const added = observe('added')
  const plugin = await mountCollectorHost(host,
    [broken, kept.plugin, removed.plugin, added.plugin], ['kept', 'removed'])
  host.ctx.emit('test/sample', 1)

  await assert.rejects(async () => plugin.update({ modules: ['kept', 'broken', 'added'] }), /collector failed/)
  host.ctx.emit('test/sample', 2)
  assert.deepEqual(kept.runs, [[1, 2]])
  assert.deepEqual(removed.stopped, [[1]])
  assert.deepEqual(removed.runs, [[1]])
  assert.deepEqual(added.runs, [[2]])
})
