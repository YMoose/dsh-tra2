import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type { z } from 'zod'
import type { record } from './record.js'

type Observation<Row> = Omit<Row, 'id' | 'time' | 'dshVersion'>

export function createWriter<Row extends z.infer<typeof record>>(
  ctx: Context,
  table: KvTable<string, Row>,
  schema: z.ZodType<Row>,
) {
  const dshVersion = getDshRuntimeVersion()

  // DSH queues writes in order and drains the queue when the domain closes.
  return async (observation: Observation<Row>): Promise<void> => {
    try {
      const row = schema.safeParse({
        ...observation, id: randomUUID(), time: Date.now(), dshVersion,
      })
      if (!row.success) {
        ctx.logger.warn('tra2: skipped invalid record', observation.type)
        return
      }
      await table.put(row.data.id, row.data)
    } catch (error) {
      ctx.logger.error('tra2: failed to store record', observation.type, error)
    }
  }
}
