/**
 * Each collector runs in its own Cordis fiber. Disposing the parent releases
 * the child fibers and their hooks through Cordis's normal lifecycle.
 */
export function mountCollectors(ctx, collectors, enabled) {
  if (!Array.isArray(enabled) || !enabled.every(id => typeof id === 'string')) {
    throw new TypeError('dsh-tra2: modules must be an array of names')
  }

  const byName = new Map(collectors.map(plugin => [plugin.name, plugin]))
  if (byName.size !== collectors.length) {
    throw new Error('dsh-tra2: duplicate collector name')
  }

  // Resolve the entire selection before attaching any hooks.
  const selected = [...new Set(enabled)].map(id => {
    const plugin = byName.get(id)
    if (!plugin) throw new Error(`dsh-tra2: unknown module "${id}"`)
    return plugin
  })
  for (const plugin of selected) ctx.plugin(plugin)
}
