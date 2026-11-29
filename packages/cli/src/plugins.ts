
import { PluginManager, discoverPlugins } from "@gpc-cli/core";
import { ciPlugin } from "@gpc-cli/plugin-ci";
import type { Command } from "commander";

const BUILT_IN_CI_PLUGIN = "@gpc-cli/plugin-ci";

/**
 * Load and initialize all plugins.
 * First-party plugins (@gpc-cli/*) are auto-trusted.
 * Third-party plugins require prior approval stored in config.
 * Plugin loading is disabled in standalone binary mode.
 */
export async function loadPlugins(): Promise<PluginManager> {
  const manager = new PluginManager();

  // Standalone binary cannot resolve external npm packages at runtime.
  if (process.env["__GPC_BINARY"] === "1") {
    return manager;
  }

  try {
    const { loadConfig } = await import("@gpc-cli/config");
    const config = await loadConfig();
    const configuredPlugins = config.plugins ?? [];

    // Load the bundled CI plugin when the legacy config name is present.
    if (configuredPlugins.includes(BUILT_IN_CI_PLUGIN)) {
      try {
        await manager.load(ciPlugin);
      } catch {
        // A built-in plugin failure must not block the CLI.
      }
    }

    // Keep normal discovery and approval behavior for all other plugins.
    const plugins = await discoverPlugins({
      configPlugins: configuredPlugins.filter((name) => name !== BUILT_IN_CI_PLUGIN),
      approvedPlugins: config.approvedPlugins,
    });

    for (const plugin of plugins) {
      try {
        await manager.load(plugin);
      } catch {
        // Skip plugins that fail to load — don't block the CLI.
      }
    }
  } catch {
    // Config loading failure shouldn't block plugin-free commands.
  }

  return manager;
}

/**
 * Register plugin-defined commands with the Commander program.
 */
export function registerPluginCommands(program: Command, manager: PluginManager): void {
  for (const def of manager.getRegisteredCommands()) {
    const cmd = program.command(def.name).description(def.description);

    if (def.arguments) {
      for (const arg of def.arguments) {
        const syntax = arg.required ? `<${arg.name}>` : `[${arg.name}]`;
        cmd.argument(syntax, arg.description);
      }
    }

    if (def.options) {
      for (const opt of def.options) {
        cmd.option(
          opt.flags,
          opt.description,
          opt.defaultValue as string | boolean | string[] | undefined,
        );
      }
    }

    cmd.action(async (...rawArgs: unknown[]) => {
      const opts = rawArgs[rawArgs.length - 2] as Record<string, unknown>;
      const args: Record<string, unknown> = {};

      if (def.arguments) {
        def.arguments.forEach((argDef, i) => {
          args[argDef.name] = rawArgs[i];
        });
      }

      await def.action(args, opts);
    });
  }
}
