/**
 * Registra os comandos de barra manualmente (sem iniciar o bot).
 * Uso: npm run deploy
 */
import { Client, GatewayIntentBits } from 'discord.js';
import { assertDiscordConfig } from '../src/configuracao.js';
import { createLogger } from '../src/logs.js';
import { createCommandRegistry, registerCommands } from '../src/commands/index.js';

async function main() {
  const config = assertDiscordConfig();
  const logger = createLogger(config.logLevel);
  const registry = createCommandRegistry();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  logger.info('Conectando ao Discord para registrar comandos...');
  await client.login(config.discord.token);
  try {
    const body = await registerCommands({ client, config, registry, logger });
    logger.info(`Concluído: ${body.map((command) => `/${command.name}`).join(', ')}`);
  } finally {
    await client.destroy();
  }
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(`[mvb] Falha ao registrar comandos: ${error?.message ?? error}`);
  process.exit(1);
});
