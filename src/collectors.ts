import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

export type CollectorPlugin = Plugin & { readonly name: string }

export interface CollectorConfig {
  modules: string[]
}

export function defineCollectors(collectors: readonly CollectorPlugin[]) {
  const byName = new Map(collectors.map(plugin => [plugin.name, plugin]))
  if (byName.size !== collectors.length) {
    throw new Error('dsh-tra2: duplicate collector name')
  }

  function resolve(name: string, index: number) {
    const plugin = byName.get(name)
    if (!plugin) {
      throw new Schema.ValidationError(`unknown module "${name}"`, { path: ['modules', index] })
    }
    return plugin
  }

  // Cordis commits the raw config before internal/update, so validate names here.
  const modules = Schema.transform(Schema.array(Schema.string().required()), names => {
    names.forEach(resolve)
    return names
  }, true)
  const Config: Schema<CollectorConfig> = Schema.object({ modules: modules.default([]) })

  function apply(ctx: Context, config: CollectorConfig) {
    const select = (names: string[]) => [...new Set(names)].map(resolve)
    mountCollectors(ctx, select, config.modules)
  }

  return { Config, apply }
}

function mountCollectors(
  ctx: Context,
  select: (names: string[]) => CollectorPlugin[],
  enabled: string[],
): void {
  const mounted = new Map<string, Fiber>()
  for (const plugin of select(enabled)) {
    mounted.set(plugin.name, ctx.plugin(plugin))
  }

  ctx.on('internal/update', async (config: CollectorConfig) => {
    const nextSelected = select(config.modules)
    const nextNames = new Set(nextSelected.map(plugin => plugin.name))

    const toStop = [...mounted.entries()].filter(([name]) => !nextNames.has(name)).reverse()
    for (const [name, fiber] of toStop) {
      mounted.delete(name)
      await fiber.dispose()
    }

    for (const plugin of nextSelected) {
      if (mounted.has(plugin.name)) continue
      const fiber = ctx.plugin(plugin)
      mounted.set(plugin.name, fiber)
      try {
        await fiber
      } catch (error) {
        mounted.delete(plugin.name)
        await fiber.dispose()
        throw error
      }
    }
  })
}
