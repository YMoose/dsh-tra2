import type { Context } from '@deepseek-ai/cordis'
import { mountCollectors, type CollectorPlugin } from './collectors.js'

export const name = 'dsh-tra2'

export interface Config {
  modules?: string[]
}

// Register built-in Cordis plugins here. Only explicitly enabled modules run.
const collectors: readonly CollectorPlugin[] = []

export function apply(ctx: Context, config: Config = {}): void {
  mountCollectors(ctx, collectors, config.modules ?? [])
}
