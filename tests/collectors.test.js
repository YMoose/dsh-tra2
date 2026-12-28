import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountCollectors } from '../src/collectors.js'
import { createTestHost } from './helpers/host.js'

// SUT: src/collectors.js (mountCollectors)

function mountCollectorHost(host, collectors, modules) {
  return host.mount(
    {
      name: 'tra2-collectors-host',
      apply(ctx, config = {}) {
        mountCollectors(ctx, collectors, config.modules ?? [])
      },
    },
    { modules },
  )
}

test('invalid selections fail atomically before any collector starts', () => {
  const started = []
  const ctx = { plugin: plugin => started.push(plugin.name) }
  const collectors = [{ name: 'first' }, { name: 'second' }]

  assert.throws(() => mountCollectors(ctx, collectors, 'first'), TypeError)
  assert.throws(() => mountCollectors(ctx, collectors, null), TypeError)
  assert.throws(() => mountCollectors(ctx, collectors, ['first', 42]), TypeError)
  assert.throws(() => mountCollectors(ctx, collectors, ['first', null]), TypeError)
  assert.throws(() => mountCollectors(ctx, collectors, ['first', 'missing']), /missing/)
  assert.throws(() => mountCollectors(ctx, [collectors[0], collectors[0]], ['first']), /duplicate/)

  assert.deepEqual(started, [])
})

test('only selected collectors run, deduplicated, across restart until disposal', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  const seen = []
  function collector(name) {
    return {
      name,
      apply(ctx) {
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
  async function runWith(modules) {
    const host = createTestHost()
    t.after(() => host.dispose())

    const byCollector = { alpha: [], beta: [] }
    function collector(name) {
      return {
        name,
        apply(ctx) {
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

test('updating enabled modules detaches disabled collectors and releases their state', async t => {
  const host = createTestHost()
  t.after(() => host.dispose())

  const seen = []
  const cleanedBuffers = { first: [], second: [] }
  let activeCount = { first: 0, second: 0 }

  function statefulCollector(name) {
    return {
      name,
      apply(ctx) {
        const buffer = []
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

  host.ctx.emit('test/sample', 'b')
  assert.deepEqual(
    seen.map(([name, value]) => [name, value]),
    [['second', 'b']],
  )

  seen.length = 0
  await plugin.update({ modules: ['first', 'second'] })
  assert.equal(activeCount.first, 1)
  assert.equal(activeCount.second, 1)

  host.ctx.emit('test/sample', 'c')
  assert.deepEqual(
    seen.map(([name, value]) => [name, value]),
    [
      ['first', 'c'],
      ['second', 'c'],
    ],
  )
  // Re-enabled collector must start fresh without stale pre-disable state.
  const firstOnC = seen.find(([name]) => name === 'first')
  assert.deepEqual(firstOnC[2], ['c'])

  seen.length = 0
  await plugin.dispose()
  assert.deepEqual(activeCount, { first: 0, second: 0 })
  assert.deepEqual(cleanedBuffers.first, [['a'], ['c']])

  host.ctx.emit('test/sample', 'd')
  assert.deepEqual(seen, [])
})
