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

  // Cordis treats a regular function declaration as a constructor.
  async function apply(ctx: Context, config: CollectorConfig) {
    const select = (names: string[]) => [...new Set(names)].map(resolve)
    await mountCollectors(ctx, select, config.modules)
  }

  return { Config, apply }
}

async function mountCollectors(
  ctx: Context,
  select: (names: string[]) => CollectorPlugin[],
  enabled: string[],
): Promise<void> {
  const mounted = new Map<string, Fiber>()

  async function start(plugin: CollectorPlugin) {
    const fiber = ctx.plugin(plugin)
    mounted.set(plugin.name, fiber)
    try {
      // Cordis waits for current initialization, leaving missing dependencies pending.
      await fiber
    } catch (error) {
      if (mounted.get(plugin.name) === fiber) mounted.delete(plugin.name)
      await fiber.dispose()
      throw error
    }
  }

  ctx.on('internal/update', async (config: CollectorConfig) => {
    const nextSelected = select(config.modules)
    const nextNames = new Set(nextSelected.map(plugin => plugin.name))

    const toStop = [...mounted.entries()].filter(([name]) => !nextNames.has(name)).reverse()
    for (const [name, fiber] of toStop) {
      mounted.delete(name)
      await fiber.dispose()
    }

    const added = nextSelected.filter(plugin => !mounted.has(plugin.name))
    const results = await Promise.allSettled(added.map(start))
    const failures = results.filter(result => result.status === 'rejected')
    if (failures.length === 1) throw failures[0].reason
    if (failures.length > 1) {
      throw new AggregateError(failures.map(failure => failure.reason), 'Failed to start collectors')
    }
  })

  // Cordis logs startup failures. A failed collector must not unload its siblings.
  await Promise.allSettled(select(enabled).map(start))
}
