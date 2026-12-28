import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { mountCollectors, type CollectorPlugin } from '../dist/collectors.js'
import { createTestHost, type TestHost } from './helpers/host.ts'

// SUT: src/collectors.ts (mountCollectors, compiled to dist/collectors.js)

declare module '@deepseek-ai/cordis' {
  interface Events {
    'test/sample'(value: unknown): void
  }
}

function mountCollectorHost(
  host: TestHost,
  collectors: readonly CollectorPlugin[],
  modules: unknown,
): Promise<Fiber> {
  return host.mount(
    {
      name: 'tra2-collectors-host',
      apply(ctx: Context, config: { modules?: unknown } = {}) {
        mountCollectors(ctx, collectors, config.modules ?? [])
      },
    },
    { modules },
  )
}

test('invalid selections fail atomically before any collector starts', () => {
  const started: string[] = []
  const fakeCtx = {
    plugin(plugin: CollectorPlugin) {
      started.push(plugin.name)
      return undefined as never
    },
  } as unknown as Pick<Context, 'plugin'>

  const collectors: CollectorPlugin[] = [
    { name: 'first', apply() {} },
    { name: 'second', apply() {} },
  ]

  assert.throws(() => mountCollectors(fakeCtx, collectors, 'first'), TypeError)
  assert.throws(() => mountCollectors(fakeCtx, collectors, null), TypeError)
  assert.throws(() => mountCollectors(fakeCtx, collectors, ['first', 42]), TypeError)
  assert.throws(() => mountCollectors(fakeCtx, collectors, ['first', null]), TypeError)
  assert.throws(() => mountCollectors(fakeCtx, collectors, ['first', 'missing']), /missing/)
  assert.throws(() => mountCollectors(fakeCtx, [collectors[0]!, collectors[0]!], ['first']), /duplicate/)

  assert.deepEqual(started, [])
})

test('only selected collectors run, deduplicated, across restart until disposal', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  const seen: [string, unknown][] = []
  function collector(name: string): CollectorPlugin {
    return {
      name,
      apply(ctx: Context) {
        ctx.on('test/sample', value => {
          seen.push([name, value])
        })
      },
    }
  }

  const collectors = [collector('first'), collector('second')]
  const plugin = await mountCollectorHost(host, collectors, ['first', 'first'])

  host.ctx.emit('test/sample', 1)
  await plugin.restart()
  host.ctx.emit('test/sample', 2)
  await plugin.dispose()
  host.ctx.emit('test/sample', 3)

  assert.deepEqual(seen, [
    ['first', 1],
    ['first', 2],
  ])
})

test('each selected collector observes identical events regardless of siblings or enable order', async t => {
  async function runWith(modules: string[]) {
    const host = createTestHost()
    t.after(() => host.dispose())

    const byCollector: Record<'alpha' | 'beta', unknown[]> = { alpha: [], beta: [] }
    function collector(name: 'alpha' | 'beta'): CollectorPlugin {
      return {
        name,
        apply(ctx: Context) {
          ctx.on('test/sample', value => {
            byCollector[name].push(value)
          })
        },
      }
    }

    await mountCollectorHost(host, [collector('alpha'), collector('beta')], modules)
    host.ctx.emit('test/sample', 'e1')
    host.ctx.emit('test/sample', 'e2')
    return byCollector
  }

  const alone = await runWith(['alpha'])
  const alphaFirst = await runWith(['alpha', 'beta'])
  const betaFirst = await runWith(['beta', 'alpha'])

  assert.deepEqual(alone.alpha, ['e1', 'e2'])
  assert.deepEqual(alone.beta, [])
  assert.deepEqual(alphaFirst.alpha, alone.alpha)
  assert.deepEqual(betaFirst.alpha, alone.alpha)
  assert.deepEqual(alphaFirst.beta, ['e1', 'e2'])
  assert.deepEqual(betaFirst.beta, ['e1', 'e2'])
})

test('updating enabled modules detaches only disabled collectors and keeps the others running', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  const seen: [string, unknown, unknown[]][] = []
  const cleanedBuffers: Record<'first' | 'second', unknown[][]> = { first: [], second: [] }
  const activeCount: Record<'first' | 'second', number> = { first: 0, second: 0 }

  function statefulCollector(name: 'first' | 'second'): CollectorPlugin {
    return {
      name,
      apply(ctx: Context) {
        const buffer: unknown[] = []
        activeCount[name] += 1
        ctx.on('test/sample', value => {
          buffer.push(value)
          seen.push([name, value, [...buffer]])
        })
        ctx.effect(() => () => {
          activeCount[name] -= 1
          cleanedBuffers[name].push([...buffer])
          buffer.length = 0
        })
      },
    }
  }

  const collectors = [statefulCollector('first'), statefulCollector('second')]
  const plugin = await mountCollectorHost(host, collectors, ['first', 'second'])

  host.ctx.emit('test/sample', 'a')
  assert.deepEqual(
    seen.map(([name, value]) => [name, value]),
    [
      ['first', 'a'],
      ['second', 'a'],
    ],
  )

  seen.length = 0
  await plugin.update({ modules: ['second'] })
  assert.equal(activeCount.first, 0)
  assert.equal(activeCount.second, 1)
  assert.deepEqual(cleanedBuffers.first, [['a']])
  // activeCount stays 1 across a stop-and-start, so only the cleanup log shows a restart.
  assert.deepEqual(
    cleanedBuffers.second,
    [],
    'disabling "first" must not stop "second", which stayed enabled',
  )

  host.ctx.emit('test/sample', 'b')
  assert.deepEqual(
    seen.map(([name, value]) => [name, value]),
    [['second', 'b']],
  )
  assert.deepEqual(
    seen[0]?.[2],
    ['a', 'b'],
    '"second" must keep the state it collected before "first" was disabled',
  )

  seen.length = 0
  await plugin.update({ modules: ['first', 'second'] })
  assert.equal(activeCount.first, 1)
  assert.equal(activeCount.second, 1)

  host.ctx.emit('test/sample', 'c')
  assert.deepEqual(
    seen.map(([name, value]): [string, unknown] => [name, value]).sort(([a], [b]) => a.localeCompare(b)),
    [
      ['first', 'c'],
      ['second', 'c'],
    ],
  )
  // Re-enabled collector must start fresh without stale pre-disable state.
  const firstOnC = seen.find(([name]) => name === 'first')
  assert.ok(firstOnC)
  assert.deepEqual(firstOnC[2], ['c'])
  const secondOnC = seen.find(([name]) => name === 'second')
  assert.ok(secondOnC)
  assert.deepEqual(secondOnC[2], ['a', 'b', 'c'])
  assert.deepEqual(
    cleanedBuffers.second,
    [],
    're-enabling "first" must not stop "second", which stayed enabled',
  )

  seen.length = 0
  await plugin.dispose()
  assert.deepEqual(activeCount, { first: 0, second: 0 })
  assert.deepEqual(cleanedBuffers.first, [['a'], ['c']])
  assert.deepEqual(cleanedBuffers.second, [['a', 'b', 'c']])

  host.ctx.emit('test/sample', 'd')
  assert.deepEqual(seen, [])
})

test('invalid runtime module updates fail atomically without stopping running collectors', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  const seen: [string, unknown][] = []
  let disposedFirst = false
  const collectors: CollectorPlugin[] = [
    {
      name: 'first',
      apply(ctx: Context) {
        ctx.on('test/sample', value => {
          seen.push(['first', value])
        })
        ctx.effect(() => () => {
          disposedFirst = true
        })
      },
    },
    { name: 'second', apply() {} },
  ]

  const plugin = await mountCollectorHost(host, collectors, ['first'])

  await assert.rejects(() => Promise.resolve(plugin.update({ modules: ['second', 'missing'] })), /missing/)
  assert.equal(disposedFirst, false)

  host.ctx.emit('test/sample', 1)
  assert.deepEqual(seen, [['first', 1]])
})
