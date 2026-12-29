import { createWriter } from '../shared/storage.js'
import { identifier, record } from '../shared/record.js'
import type { Context } from '@deepseek-ai/cordis'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'

export const name = 'send_message'
export const inject = ['storageDomain']

const delivery = z.strictObject({
  sessionId: identifier,
  callId: identifier,
  rootCallId: identifier.optional(),
  messageId: identifier,
})

const receipt = record.extend({
  type: z.literal('send_message/receipt'),
  source: z.literal('tools/result'),
  module: z.literal(name),
  moduleVersion: z.literal(1),
  ...delivery.shape,
})

export const receipts = defineDomain({
  name: 'tra2_send_message',
  version: 1,
  layout: 'per-record',
  tables: { links: domainTable(receipt) },
})

export async function apply(ctx: Context) {
  const domain = await ctx.storageDomain.open(receipts)
  ctx.effect(() => () => domain.close())
  const write = createWriter(ctx, domain.table('links'), receipt)

  ctx.on('tools/result', (exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>) => {
    if (exec.name !== name || result.isError !== false) return
    const { value } = result
    const parsed = delivery.safeParse({
      sessionId: exec.agent?.id,
      callId: exec.callId,
      ...(exec.rootCallId !== exec.callId ? { rootCallId: exec.rootCallId } : {}),
      messageId: value && typeof value === 'object' && 'messageId' in value ? value.messageId : undefined,
    })
    if (!parsed.success) {
      ctx.logger.warn('tra2: skipped send_message receipt with invalid identifiers')
      return
    }
    void write({
      type: 'send_message/receipt', source: 'tools/result', module: name, moduleVersion: 1,
      ...parsed.data,
    })
  })
}
