import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { createTestAgent, mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { boot, getDshRuntimeVersion, loadOverlayPatches, reconcileProfilePatches } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LlmAdapter, type StreamChunk, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Json from '@deepseek-ai/dsh-storage-json'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as Control from '@deepseek-ai/dsh-tool-subagent-control'
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import * as collector from '../dist/collectors/send-message.js'
import pkg from '../package.json' with { type: 'json' }

class LocalQuery extends SessionQuery {
  async searchSessions(): Promise<never> { throw new Error('unexpected search') }
  async searchEvents(): Promise<never> { throw new Error('unexpected search') }
}

// Hold the child in its first model request until both messages are queued.
class LocalModel extends LlmAdapter {
  readonly entered = Promise.withResolvers<void>()
  readonly gate = Promise.withResolvers<void>()

  async *stream(): AsyncIterable<StreamChunk> {
    this.entered.resolve()
    await this.gate.promise
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'ok' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'ok' } }
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function mountStorage(ctx: Context, root: string) {
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root: join(root, 'storage') })
  await ctx.plugin(Domain, { backend: 'json' })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions') })
}

test('two identical sends link to distinct recipient events after reopening DSH storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tra2-'))
  const ctx = new Context()
  const reader = new Context()
  const model = new LocalModel()
  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    await mountStorage(ctx, root)
    await ctx.plugin(LocalQuery)
    await ctx.plugin(AgentLoop, {})
    await ctx.plugin(Subagents)
    await ctx.plugin(Spawn, { providerName: 'spawn' })
    await ctx.plugin(Control)
    const tap = await ctx.plugin(collector)

    ctx.llm.registerAdapter(['local'], model)
    const parent = await createTestAgent(ctx, brandString<SessionId>('parent'), { provider: 'local', model: 'local' })
    ctx.on('agent/pre-step', async ({ agent }, next) =>
      agent.id === parent.id ? { kind: 'reject' as const } : next())
    const signal = AbortSignal.timeout(4000)
    const child = await ctx.subagents.startActivation({
      delivery: 'parent', provider: 'spawn', label: 'sample',
      prompt: [{ type: 'text', text: 'start' }], parent, signal,
    })
    await model.entered.promise
    const calls = ['send-1', 'send-2'].map(id => ({
      type: 'tool-call' as const, id: brandString<ToolCallId>(id), name: 'send_message',
      arguments: JSON.stringify({ agent: child.name, message: 'same private content' }),
    }))
    const { results } = await ctx.tools.execute({ calls, agent: parent, signal, log: { turn: 1, step: 1 } })
    const expected = new Map<string, string>()
    for (const { callId, result } of results) {
      assert.equal(result.isError, false)
      const value = result.value
      assert.ok(value && typeof value === 'object' && 'messageId' in value && typeof value.messageId === 'string')
      expected.set(callId, value.messageId)
    }
    assert.equal(new Set(expected.values()).size, 2)
    const native = parent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    assert.equal(native.length, 2)
    for (const id of expected.values()) assert.ok(!JSON.stringify(native).includes(id))

    await tap.dispose()
    model.gate.resolve()
    await child.result
    await ctx.fiber.dispose()

    await mountStorage(reader, root)
    const handle = await reader.sessionPersistence.open(child.childId, 'read')
    const { events } = await handle.read().finally(() => handle.close())
    const ids = new Set<string>()
    for (const event of events) {
      if (event.type !== 'user/message') continue
      const { id, source } = event.data
      if (source.kind === 'agent-message' && source.senderSessionId === parent.id) ids.add(id)
    }
    const domain = await reader.storageDomain.open(collector.receipts)
    const rows = [...domain.table('links').entries()]
    await domain.close()
    assert.equal(rows.length, 2)
    for (const [key, row] of rows) {
      assert.equal(key, row.id)
      assert.partialDeepStrictEqual(row, {
        type: 'send_message/receipt', source: 'tools/result', module: 'send_message',
        moduleVersion: 1, dshVersion: getDshRuntimeVersion(), sessionId: parent.id,
      })
      assert.ok(!('rootCallId' in row))
      assert.equal(row.messageId, expected.get(row.callId))
      assert.ok(ids.has(row.messageId))
      expected.delete(row.callId)
      assert.ok(!JSON.stringify(row).includes('same private content'))
    }
    assert.equal(expected.size, 0)
  } finally {
    model.gate.resolve()
    await Promise.all([ctx.fiber.dispose(), reader.fiber.dispose()])
    await rm(root, { recursive: true, force: true })
  }
})

function provideStore(ctx: Context, put: (key: string, row: { callId: string }) => Promise<void>) {
  ctx.provide('storageDomain', {
    async open() {
      return { table: () => ({ put }), async close() {} }
    },
  })
}

function send(call: string) {
  const callId = brandString<ToolCallId>(call)
  return {
    name: 'send_message', callId, rootCallId: callId,
    agent: { id: brandString<SessionId>('sender') } as ToolExecution['agent'],
  }
}

function emitResult(ctx: Context, exec: Partial<ToolExecution>, result: Partial<ToolExecutionResult>) {
  ctx.emit('tools/result', exec as ToolExecution, result as ToolExecutionResult)
}

test('only enabled, successful sends with complete identifiers produce records', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tra2-loader-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = join(root, 'cordis.yml')
  await writeFile(config, '[]')
  const patch = fileURLToPath(new URL(pkg.dsh.bundle.patch, new URL('../', import.meta.url)))
  const patches = () => loadOverlayPatches('test', patch)
  const rows: unknown[] = []
  const ctx = await boot('test', config, patches(), host => {
    provideStore(host, async (_key, row) => { rows.push(row) })
  })
  t.after(() => ctx.fiber.dispose())
  const exec = { ...send('send'), rootCallId: brandString<ToolCallId>('outer') }
  const success = { isError: false, value: { messageId: 'accepted' } } as const
  emitResult(ctx, exec, success)
  assert.deepEqual(rows, [])
  await reconcileProfilePatches(ctx, [...patches(), { id: 'tra2-send-message', disabled: false }], 'test')
  emitResult(ctx, { ...exec, name: 'another_tool' }, success)
  emitResult(ctx, { ...exec, agent: undefined }, success)
  emitResult(ctx, { ...exec, callId: undefined }, success)
  emitResult(ctx, exec, { isError: true })
  const invalid: ToolExecutionResult['value'][] = [null, {}, { messageId: ' ' }, { messageId: 123 }]
  for (const value of invalid) {
    emitResult(ctx, exec, { isError: false, value })
  }
  assert.deepEqual(rows, [])
  emitResult(ctx, exec, success)
  await reconcileProfilePatches(ctx, patches(), 'test')
  emitResult(ctx, exec, success)
  assert.equal(rows.length, 1)
  assert.partialDeepStrictEqual(rows[0], {
    sessionId: 'sender', rootCallId: 'outer', callId: 'send', messageId: 'accepted',
  })
})

test('a stalled or rejected write leaves later results observable and reports the failure', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const firstWrite = Promise.withResolvers<void>()
  const reported = Promise.withResolvers<void>()
  const calls: string[] = []
  ctx.logger.exporter({
    export(message) {
      if (message.type === 'error' && message.args.some(arg => String(arg).includes('storage offline'))) {
        reported.resolve()
      }
    },
  })
  provideStore(ctx, async (_key, row) => {
    calls.push(row.callId)
    if (calls.length === 1) await firstWrite.promise
  })
  await ctx.plugin(collector)
  for (const id of ['first', 'second']) {
    emitResult(ctx, send(id), { isError: false, value: { messageId: 'accepted-' + id } })
  }
  assert.deepEqual(calls, ['first', 'second'])
  firstWrite.reject(new Error('storage offline'))
  await reported.promise
})
