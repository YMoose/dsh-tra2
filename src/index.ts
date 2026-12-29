import { defineCollectors, type CollectorConfig, type CollectorPlugin } from './collectors.js'

export const name = 'dsh-tra2'
export type Config = CollectorConfig

// Register built-in Cordis plugins here. Only explicitly enabled modules run.
const collectors: readonly CollectorPlugin[] = []

export const { Config, apply } = defineCollectors(collectors)
