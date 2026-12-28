import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis'

export interface TestHost {
  readonly ctx: Context
  mount(plugin: Plugin, config?: unknown): Promise<Fiber>
  dispose(): Promise<void>
}

/**
 * Isolated Cordis test host with guaranteed reverse-order fiber disposal.
 * Tracks every started fiber (including failed startups) so tests always leave
 * a clean state even when an assertion or plugin startup throws.
 */
export function createTestHost(): TestHost {
  const ctx = new Context()
  const fibers = new Set<Fiber>()

  async function mount(plugin: Plugin, config?: unknown): Promise<Fiber> {
    const fiber = ctx.plugin(plugin as Plugin<unknown>, config)
    fibers.add(fiber)
    return await fiber
  }

  async function dispose(): Promise<void> {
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
