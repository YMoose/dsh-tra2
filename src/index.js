import { mountCollectors } from './collectors.js'

export const name = 'dsh-tra2'

// Register built-in Cordis plugins here. Only explicitly enabled modules run.
const collectors = []

/** @param {import('@deepseek-ai/cordis').Context} ctx
 *  @param {{ modules?: string[] }} [config]
 */
export function apply(ctx, config = {}) {
  mountCollectors(ctx, collectors, config.modules ?? [])
}
