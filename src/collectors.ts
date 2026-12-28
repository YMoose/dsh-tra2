import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'

export type CollectorPlugin = Plugin & { readonly name: string }

function resolveSelection(
  byName: ReadonlyMap<string, CollectorPlugin>,
  enabled: readonly string[],
): CollectorPlugin[] {
  return [...new Set(enabled)].map(id => {
    const plugin = byName.get(id)
    if (!plugin) throw new Error(`dsh-tra2: unknown module "${id}"`)
    return plugin
  })
}

/**
 * Each collector runs in its own Cordis fiber. Disposing the parent releases
 * the child fibers and their hooks through Cordis's normal lifecycle.
 * Runtime config updates reconcile only added or removed collectors so
 * unchanged collectors keep running and retain their state.
 */
export function mountCollectors(
  ctx: Context,
  collectors: readonly CollectorPlugin[],
  enabled: readonly string[],
): void {
  const byName = new Map(collectors.map(plugin => [plugin.name, plugin]))
  if (byName.size !== collectors.length) {
    throw new Error('dsh-tra2: duplicate collector name')
  }

  // Resolve the entire selection before attaching any hooks.
  const initial = resolveSelection(byName, enabled)
  const mounted = new Map<string, Fiber>()
  for (const plugin of initial) {
    mounted.set(plugin.name, ctx.plugin(plugin))
  }

  ctx.on('internal/update', async (resolvedConfig: { modules?: readonly string[] } | null | undefined) => {
    const nextSelected = resolveSelection(byName, resolvedConfig?.modules ?? [])
    const nextNames = new Set(nextSelected.map(plugin => plugin.name))

    const toStop = [...mounted.entries()].filter(([name]) => !nextNames.has(name)).reverse()
    for (const [name, fiber] of toStop) {
      mounted.delete(name)
      await fiber.dispose()
    }

    const toStart = nextSelected.filter(plugin => !mounted.has(plugin.name))
    for (const plugin of toStart) {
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
