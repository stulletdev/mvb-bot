/**
 * MVB Bot — ponto de entrada.
 *
 * Orquestra:
 *  - Store (persistência do painel, solicitações e último status)
 *  - StatusService (consultas reais ao protocolo do Minecraft)
 *  - PanelService (painel Components V2 — criar/editar sem duplicar)
 *  - StartFlow (solicitação → início automático/manual → online comprovado)
 *  - AternosService (navegador visível: login, anúncio e aceite do início)
 *  - Announcer (avisos no canal de notificações)
 */
import path from 'node:path';
import { ActivityType, Client, Events, GatewayIntentBits } from 'discord.js';
import { assertDiscordConfig, config } from './configuracao.js';
import { createLogger } from './logs.js';
import { Store } from './armazenamento.js';
import { StatusService } from './services/cuidaDoStatus.js';
import { PanelService } from './services/cuidaDoPainel.js';
import { Announcer } from './services/anunciador.js';
import { AternosService } from './services/aternos.js';
import { StartFlow } from './services/fluxoInicio.js';
import { createCommandRegistry, registerCommands } from './commands/index.js';
import { registerInteractionHandler } from './interactions/trataInteracao.js';
import { Cooldown } from './utils/trava.js';
import { effectiveState } from './ui/painel.js';
import { BRAND, STATES } from './constantes.js';

function updatePresence(client, snapshot, request) {
  if (!client.user) return;
  try {
    const state = effectiveState(snapshot, request);
    const max = snapshot?.maxPlayers || config.server.maxPlayersFallback;
    let detail;
    switch (state) {
      case STATES.ONLINE:
        detail = `🟢 online • ${snapshot?.players ?? 0}/${max} na área`;
        break;
      case STATES.STARTING:
        detail = '🟡 acordando o servidor...';
        break;
      case STATES.OFFLINE:
        detail = '🔴 dormindo (offline)';
        break;
      default:
        detail = '⚠️ sem sinal do servidor';
    }
    client.user.setPresence({
      status: state === STATES.ONLINE ? 'online' : 'idle',
      activities: [{ type: ActivityType.Watching, name: `${BRAND.name} — ${detail}`.slice(0, 128) }],
    });
  } catch {
    // Presença é apenas cosmética; nunca deve interromper o fluxo.
  }
}

async function processStatusUpdate(payload, services) {
  const { startFlow, panelService, statusService, client, logger } = services;
  const { snapshot } = payload;

  // 1) Transições de estado e conclusão de solicitações.
  await startFlow.handleUpdate(payload);

  // 2) Atualização automática do painel.
  //    - Se o StartFlow já editou o painel com este snapshot, não edita de novo.
  //    - Caso contrário, edita quando algo mudou ou quando passou do intervalo de refresh.
  if (panelService.hasPanel) {
    const alreadyApplied = panelService.lastEditAt >= snapshot.checkedAt;
    const stale = Date.now() - panelService.lastEditAt > config.timing.panelRefreshMs;
    if (!alreadyApplied && (payload.changed || stale)) {
      await panelService
        .refresh({ snapshot, force: payload.changed, reason: `auto:${payload.reason}` })
        .catch((error) => {
          logger.warn(`Deu ruim ao atualizar o painel sozinho: ${error?.message ?? error}`);
        });
    }
  }

  // 3) Presença do bot reflete o estado atual.
  updatePresence(client, statusService.snapshot, startFlow.activeRequest);
}

async function main() {
  const activeConfig = assertDiscordConfig();
  const logger = createLogger(activeConfig.logLevel);
  const registry = createCommandRegistry();

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  const store = new Store({ file: path.join(activeConfig.storage.dataDir, 'state.json'), logger });
  await store.load();

  const statusService = new StatusService({ config: activeConfig, store, logger });
  const panelService = new PanelService({ client, config: activeConfig, store, statusService, logger });
  const announcer = new Announcer({ client, config: activeConfig, store, logger });
  const aternos = new AternosService({ config: activeConfig, logger });
  if (aternos.enabled) {
    logger.info(`🤖 Início automático da Aternos ligadão (servidor: ${activeConfig.aternos.serverId || 'detecto no login'}).`);
  } else {
    logger.info(
      '🤖 Início automático desligado (preenche ATERNOS_USERNAME/ATERNOS_PASSWORD ou liga ATERNOS_AUTO_START); vou de fluxo manual.',
    );
  }
  const startFlow = new StartFlow({
    config: activeConfig,
    store,
    statusService,
    panelService,
    announcer,
    aternos,
    logger,
  });

  const services = {
    client,
    config: activeConfig,
    store,
    statusService,
    panelService,
    announcer,
    aternos,
    startFlow,
    commands: registry,
    logger,
    commandCooldown: new Cooldown(2_000),
  };

  registerInteractionHandler(client, services);

  // Rede de segurança: encerra solicitações vencidas mesmo sem novas consultas.
  const sweepTimer = setInterval(() => {
    startFlow.sweepExpired().catch((error) => {
      logger.warn(`Deu ruim ao conferir os prazos: ${error?.message ?? error}`);
    });
  }, 15_000);
  sweepTimer.unref?.();

  statusService.on('update', (payload) => {
    processStatusUpdate(payload, services).catch((error) => {
      logger.error(`Deu ruim ao processar a atualização de status: ${error?.stack ?? error}`);
    });
  });

  client.on(Events.Error, (error) => logger.error(`💥 Erro no cliente Discord: ${error?.message ?? error}`));
  client.on(Events.Warn, (message) => logger.warn(`⚠️ Aviso do cliente Discord: ${message}`));
  client.on(Events.ShardDisconnect, (event, id) =>
    logger.warn(`🔌 Gateway desconectou (shard ${id}, código ${event?.code ?? '?'}).`),
  );
  client.on(Events.ShardReconnect, (_event, id) => logger.info(`🔄 Voltando pro gateway (shard ${id})...`));

  client.once(Events.ClientReady, async (readyClient) => {
    logger.info(`✅ Conectado como ${readyClient.user.tag} (${readyClient.user.id}) — bora cuidar do servidor!`);

    if (activeConfig.discord.autoDeploy) {
      try {
        await registerCommands({ client: readyClient, config: activeConfig, registry, logger });
      } catch (error) {
        logger.error(`Deu ruim ao registrar os comandos: ${error?.message ?? error}`);
      }
    }

    try {
      await startFlow.resumeAfterRestart();
    } catch (error) {
      logger.error(`Deu ruim ao retomar os pedidos: ${error?.message ?? error}`);
    }

    try {
      await panelService.ensureOnReady();
    } catch (error) {
      logger.error(`Deu ruim ao preparar o painel: ${error?.message ?? error}`);
    }

    updatePresence(readyClient, statusService.snapshot, startFlow.activeRequest);
    statusService.start();
  });

  process.on('unhandledRejection', (reason) => {
    logger.error(`Promise rejeitada sem tratamento: ${reason?.stack ?? reason}`);
  });
  process.on('uncaughtException', (error) => {
    logger.error(`Exceção não capturada: ${error?.stack ?? error}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`👋 Recebi ${signal}. Fechando a porta com segurança...`);
    statusService.stop();
    startFlow.shutdown();
    clearInterval(sweepTimer);
    try {
      await store.flush();
    } catch {
      // melhor esforço
    }
    try {
      await client.destroy();
    } catch {
      // melhor esforço
    }
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await client.login(activeConfig.discord.token);
  } catch (error) {
    logger.error(`💥 Não deu pra conectar no Discord: ${error?.message ?? error}`);
    logger.error('Confere o DISCORD_TOKEN no .env e se o bot tá com acesso ao servidor.');
    process.exit(1);
  }
}

main().catch((error) => {
  // Normalmente erro de configuração (ex.: token ausente).
  // eslint-disable-next-line no-console
  console.error(`\n[mvb] 😵 Não deu pra subir o bot: ${error?.message ?? error}\n`);
  process.exit(1);
});
