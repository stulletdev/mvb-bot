/**
 * Anunciador: envia avisos em Components V2 para o canal de notificações.
 * Nunca usa embeds. Todos os botões ficam em ActionRows dentro do Container.
 *
 * Por padrão os avisos estão DESLIGADOS (NOTIFY_MESSAGES_ENABLED=false):
 * o bot não envia mensagens novas, apenas edita o painel quando o estado
 * muda (ex.: 🔴 offline → 🟢 online). Defina NOTIFY_MESSAGES_ENABLED=true
 * para voltar a receber os avisos separados no canal.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} from 'discord.js';
import { BUTTON_IDS, EMOJI, NOTICE_COLORS, THEME } from '../constants.js';
import { v2Message, plainText } from '../ui/messages.js';
import { discordTimestamp } from '../utils/time.js';

export class Announcer {
  constructor({ client, config, store, logger }) {
    this.client = client;
    this.config = config;
    this.store = store;
    this.logger = logger.child('announcer');
    this.enabled = Boolean(config.notifications?.enabled);
  }

  notifyChannelId() {
    return (
      this.config.panel.notifyChannelId ||
      this.store.state.panel.channelId ||
      this.config.panel.channelId ||
      null
    );
  }

  async #resolveChannel() {
    const channelId = this.notifyChannelId();
    if (!channelId) return null;
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel?.isTextBased?.() || channel.isDMBased?.()) return null;
      return channel;
    } catch (error) {
      this.logger.warn(`Canal de notificações inacessível (${channelId}): ${error?.message ?? error}`);
      return null;
    }
  }

  async #send(container, { allowedMentions = { parse: [] } } = {}) {
    if (!this.enabled) {
      // Modo silencioso: nenhuma mensagem nova é enviada; o painel é editado
      // nas transições de estado (ex.: 🔴 offline → 🟢 online).
      this.logger.debug('Avisos no canal desativados (NOTIFY_MESSAGES_ENABLED=false); aviso ignorado.');
      return null;
    }
    const channel = await this.#resolveChannel();
    if (!channel) {
      this.logger.debug('Sem canal de notificações disponível; aviso ignorado.');
      return null;
    }
    try {
      return await channel.send(v2Message([container], { allowedMentions }));
    } catch (error) {
      this.logger.warn(`Falha ao enviar aviso: ${error?.message ?? error}`);
      return null;
    }
  }

  #mentionLine() {
    const parts = [];
    if (this.config.panel.adminRoleId) parts.push(`<@&${this.config.panel.adminRoleId}>`);
    for (const ownerId of this.config.panel.ownerIds ?? []) parts.push(`<@${ownerId}>`);
    if (parts.length === 0) return null;
    return `-# 🔔 Aviso para ${parts.join(' ')}`;
  }

  #mentionOptions() {
    const roles = this.config.panel.adminRoleId ? [this.config.panel.adminRoleId] : [];
    const users = this.config.panel.ownerIds ?? [];
    return { parse: [], roles, users };
  }

  /**
   * Nova solicitação de inicialização (modo manual): pede que um administrador
   * ligue o servidor e confirme.
   * No modo automático nenhum aviso é publicado no canal — o solicitante já
   * recebe a resposta efêmera com o passo a passo do início automático.
   */
  async notifyStartRequested(request) {
    if (request.autoStart) return null;

    const { config } = this;
    const container = new ContainerBuilder().setAccentColor(NOTICE_COLORS.warning);
    const lines = [
      `### ${EMOJI.clock} Nova solicitação de inicialização`,
      `**Solicitado por:** <@${request.requestedBy}> • ${discordTimestamp(request.requestedAt)}`,
      `**Servidor:** ${config.server.name} — \`${plainText(config.server.host, 80)}:${config.server.port}\``,
      '**Situação:** 🔴 Offline — **o servidor ainda não foi iniciado**.',
      '',
      `-# 1. Abra o painel da Aternos e ligue o servidor manualmente.\n-# 2. Clique em **Confirmar início** (ou use \`/confirmar\`) para o bot começar a verificar.\n-# 3. O bot só anunciará o servidor como online quando ele responder de verdade.`,
      `**Expira:** ${discordTimestamp(request.expiresAt)}`,
    ];
    const ping = this.#mentionLine();
    if (ping) lines.push('', ping);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(BUTTON_IDS.CONFIRM)
        .setLabel('Confirmar início')
        .setEmoji(EMOJI.confirm)
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(BUTTON_IDS.CANCEL)
        .setLabel('Cancelar')
        .setEmoji(EMOJI.cancel)
        .setStyle(ButtonStyle.Danger),
    );

    if (config.aternos.panelUrl) {
      row.addComponents(
        new ButtonBuilder()
          .setLabel('Abrir Aternos')
          .setEmoji(EMOJI.link)
          .setStyle(ButtonStyle.Link)
          .setURL(config.aternos.panelUrl),
      );
    }
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addActionRowComponents(row);

    return this.#send(container, { allowedMentions: this.#mentionOptions() });
  }

  /** Servidor comprovadamente online (com ou sem solicitação). */
  async notifyOnline({ snapshot, request = null }) {
    const { config } = this;
    const theme = THEME.online;
    const max = snapshot.maxPlayers || config.server.maxPlayersFallback;
    const lines = [
      `### ${theme.emoji} Servidor online!`,
      `**${config.server.name}** está disponível e respondendo.`,
      `**Jogadores:** ${snapshot.players ?? 0}/${max}`,
      `**Endereço:** \`${plainText(config.server.host, 80)}:${config.server.port}\``,
    ];
    if (request?.requestedBy) lines.push(`**Solicitação de:** <@${request.requestedBy}>`);
    lines.push(`-# Confirmado pelo protocolo do Minecraft em ${discordTimestamp(snapshot.checkedAt, 'f')}.`);

    const container = new ContainerBuilder().setAccentColor(NOTICE_COLORS.success);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    return this.#send(container);
  }

  /** Servidor comprovadamente offline (transição orgânica). */
  async notifyOffline(snapshot) {
    const { config } = this;
    const lines = [
      `### ${THEME.offline.emoji} Servidor offline`,
      `**${config.server.name}** não está mais respondendo.`,
      `**Endereço:** \`${plainText(config.server.host, 80)}:${config.server.port}\``,
      `-# Motivo informado pela conexão: \`${plainText(snapshot?.error?.code ?? 'OFFLINE', 32)}\` • ${discordTimestamp(snapshot.checkedAt, 'f')}.`,
    ];
    const container = new ContainerBuilder().setAccentColor(NOTICE_COLORS.danger);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    return this.#send(container);
  }

  /** Solicitação expirada/cancelada — o servidor não chegou a ficar online. */
  async notifyStartEnded({ request, outcome, actorId = null, note = '' }) {
    const { config } = this;
    const variants = {
      cancelled: { emoji: EMOJI.cancel, title: 'Solicitação de inicialização cancelada', tone: NOTICE_COLORS.neutral },
      expired: { emoji: EMOJI.clock, title: 'Solicitação de inicialização expirada', tone: NOTICE_COLORS.warning },
      timeout: { emoji: EMOJI.clock, title: 'O servidor não ficou disponível a tempo', tone: NOTICE_COLORS.warning },
      'auto-failed': { emoji: EMOJI.warning, title: 'O início automático pela Aternos não foi concluído', tone: NOTICE_COLORS.danger },
    };
    const variant = variants[outcome] ?? variants.expired;
    const lines = [
      `### ${variant.emoji} ${variant.title}`,
      `**Servidor:** ${config.server.name}`,
      `**Solicitado por:** <@${request.requestedBy}>`,
    ];
    if (actorId) lines.push(`**Cancelada por:** <@${actorId}>`);
    if (note) lines.push(`-# ${note}`);
    if (outcome === 'auto-failed') {
      lines.push(
        '-# O servidor **não foi anunciado como online** e nenhuma nova tentativa automática será feita sozinha. Verifique o painel da Aternos e use **Iniciar servidor** novamente ou ligue manualmente.',
      );
    } else {
      lines.push('-# O painel continua exibindo o status real do servidor.');
    }

    const container = new ContainerBuilder().setAccentColor(variant.tone);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
    return this.#send(container);
  }
}
