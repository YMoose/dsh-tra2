import { Context } from '@deepseek-ai/cordis'

/**
 * Isolated Cordis test host with guaranteed reverse-order fiber disposal.
 * Tracks every started fiber (including failed startups) so tests always leave
 * a clean state even when an assertion or plugin startup throws.
 */
export function createTestHost() {
  const ctx = new Context()
  const fibers = new Set()

  async function mount(plugin, config) {
    const fiber = ctx.plugin(plugin, config)
    fibers.add(fiber)
    return await fiber
  }

  async function dispose() {
    const mounted = [...fibers].reverse()
    fibers.clear()
    for (const fiber of mounted) {
      await fiber.dispose()
    }
  }

  return {
    ctx,
    mount,
    dispose,
  }
}
