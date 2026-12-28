import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import * as tra2 from 'dsh-tra2'
import { mountCollectors } from '../src/collectors.js'

test('the bundle entry loads without configuration or storage', async () => {
  const host = new Context()
  const plugin = await host.plugin(tra2)
  await plugin.dispose()
})

test('only selected collectors run, once per event, until disposal', async () => {
  const host = new Context()
  const seen = []
  function collector(name) {
    return {
      name,
      apply(ctx) {
        ctx.on('test/sample', value => { seen.push([name, value]) })
      },
    }
  }

  const collectors = [collector('first'), collector('second')]
  const plugin = await host.plugin(ctx => {
    mountCollectors(ctx, collectors, ['first', 'first'])
  })
  try {
    host.emit('test/sample', 1)
    await plugin.restart()
    host.emit('test/sample', 2)
  } finally {
    await plugin.dispose()
  }
  host.emit('test/sample', 3)
  assert.deepEqual(seen, [['first', 1], ['first', 2]])
})

test('invalid selections fail before any collector starts', () => {
  const started = []
  const ctx = { plugin: plugin => started.push(plugin.name) }
  const collectors = [{ name: 'first' }]
  assert.throws(() => mountCollectors(ctx, collectors, 'first'), /array/)
  assert.throws(() => mountCollectors(ctx, collectors, ['first', 'missing']), /missing/)
  assert.throws(() => mountCollectors(ctx, [...collectors, ...collectors], ['first']), /duplicate/)
  assert.deepEqual(started, [])
})
