import { z } from 'zod'

export const identifier = z.string().refine(value => value.trim().length > 0)

// Keep the original field names so existing records remain readable.
export const record = z.strictObject({
  id: z.uuid(),
  type: identifier,
  time: z.number().int().nonnegative(),
  source: identifier,
  module: identifier,
  moduleVersion: z.number().int().positive(),
  dshVersion: identifier,
})
