import painel from './painel.js';
import status from './status.js';
import iniciar from './iniciar.js';
import confirmar from './confirmar.js';
import cancelar from './cancelar.js';

/** Mapa nome → módulo de comando. */
export function createCommandRegistry() {
  const modules = [painel, status, iniciar, confirmar, cancelar];
  const registry = new Map();
  for (const module of modules) {
    const name = module.data.name;
    if (registry.has(name)) throw new Error(`Comando duplicado: ${name}`);
    registry.set(name, module);
  }
  return registry;
}

/** Lista de comandos no formato da API do Discord. */
export function commandData(registry) {
  return [...registry.values()].map((module) => module.data.toJSON());
}

/**
 * Registra os comandos no Discord.
 * Com DISCORD_GUILD_ID definido o registro é instantâneo (guild commands);
 * sem ele, o registro é global (pode levar até 1 hora para propagar).
 */
export async function registerCommands({ client, config, registry, logger }) {
  const body = commandData(registry);
  if (config.discord.guildId) {
    const guild = await client.guilds.fetch(config.discord.guildId);
    await guild.commands.set(body);
    logger.info(`Comandos registrados no servidor ${guild.id} (${body.length} comandos, efeito imediato).`);
  } else {
    await client.application.commands.set(body);
    logger.info(`Comandos globais registrados (${body.length} comandos; propagação pode levar até 1h).`);
  }
  return body;
}
