import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { mountCollectors, type CollectorPlugin } from './collectors.js'

export const name = 'dsh-tra2'

export interface Config {
  modules: string[]
}

export const Config: Schema<Config> = Schema.object({
  modules: Schema.array(Schema.string()).default([]),
})

// Register built-in Cordis plugins here. Only explicitly enabled modules run.
const collectors: readonly CollectorPlugin[] = []

export function apply(ctx: Context, config: Config): void {
  mountCollectors(ctx, collectors, config.modules)
}
