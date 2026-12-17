/**
 * Serviço do painel: publicar, atualizar e remover a mensagem Components V2.
 * O ID da mensagem fica persistido no Store; edições nunca criam mensagens duplicadas.
 */
import { PermissionFlagsBits } from 'discord.js';
import { buildPanelPayload, panelFingerprint } from '../ui/panel.js';
import { Mutex } from '../utils/lock.js';
import { UserError, isMissingAccess, isUnknownChannel, isUnknownMessage } from '../utils/errors.js';

export class PanelService {
  #lock = new Mutex();
  #lastFingerprint = null;
  #lastEditAt = 0;
  #edits = 0;
  #recreations = 0;

  constructor({ client, config, store, statusService, logger }) {
    this.client = client;
    this.config = config;
    this.store = store;
    this.statusService = statusService;
    this.logger = logger.child('panel');
  }

  get panel() {
    return this.store.state.panel;
  }

  get hasPanel() {
    return Boolean(this.store.state.panel.channelId && this.store.state.panel.messageId);
  }

  get metrics() {
    return { edits: this.#edits, recreations: this.#recreations };
  }

  /** Momento da última criação/edição bem-sucedida do painel. */
  get lastEditAt() {
    return this.#lastEditAt;
  }

  /** Canal configurado (prioridade: argumento → store → .env). */
  configuredChannelId(override) {
    return override || this.panel.channelId || this.config.panel.channelId || null;
  }

  async resolveChannel(channelId) {
    if (!channelId) {
      throw new UserError(
        'Nenhum canal de painel configurado. Use `/painel publicar canal:#canal` ou defina `PANEL_CHANNEL_ID` no `.env`.',
        { tone: 'warning' },
      );
    }
    let channel;
    try {
      channel = await this.client.channels.fetch(channelId);
    } catch {
      channel = null;
    }
    if (!channel) {
      throw new UserError(
        `Não encontrei o canal \`${channelId}\`. Verifique se o bot está no servidor e se o ID está correto.`,
        { tone: 'danger' },
      );
    }
    if (!channel.isTextBased?.() || channel.isDMBased?.()) {
      throw new UserError('O canal do painel precisa ser um canal de texto de um servidor.', { tone: 'danger' });
    }
    const me = channel.guild?.members?.me ?? null;
    if (me) {
      const permissions = channel.permissionsFor(me);
      const missing = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages].filter(
        (flag) => !permissions?.has(flag),
      );
      if (missing.length > 0) {
        throw new UserError(
          'O bot não tem permissão para ver/enviar mensagens nesse canal. Conceda **Ver canal** e **Enviar mensagens**.',
          { tone: 'danger' },
        );
      }
    }
    return channel;
  }

  #buildPayload(snapshotOverride = null) {
    return buildPanelPayload({
      snapshot: snapshotOverride ?? this.statusService.snapshot,
      request: this.store.state.startRequest,
      config: this.config,
      client: this.client,
    });
  }

  async #fetchMessage(channel, messageId) {
    if (!messageId) return null;
    try {
      const message = await channel.messages.fetch(messageId);
      if (message.author?.id !== this.client.user?.id) {
        this.logger.warn(`Mensagem ${messageId} não pertence ao bot; será substituída.`);
        return null;
      }
      return message;
    } catch (error) {
      if (isUnknownMessage(error) || error?.code === 10008) return null;
      throw error;
    }
  }

  async #deleteTrackedMessage() {
    const { channelId, messageId } = this.panel;
    if (!channelId || !messageId) return;
    try {
      const channel = await this.client.channels.fetch(channelId);
      if (!channel?.isTextBased?.()) return;
      const message = await this.#fetchMessage(channel, messageId);
      if (message) await message.delete();
    } catch (error) {
      if (!isUnknownMessage(error) && error?.code !== 10008 && error?.code !== 10003) {
        this.logger.warn(`Não foi possível apagar o painel antigo: ${error?.message ?? error}`);
      }
    }
  }

  async #sendNew(channel, payload, { guildId, actorId }) {
    let message;
    try {
      message = await channel.send(payload);
    } catch (error) {
      if (isMissingAccess(error)) {
        throw new UserError(
          'Sem permissão para enviar o painel nesse canal. Verifique as permissões do bot.',
          { tone: 'danger' },
        );
      }
      if (isUnknownChannel(error)) {
        throw new UserError('O canal configurado não existe mais. Publique o painel novamente.', { tone: 'danger' });
      }
      throw error;
    }

    const now = Date.now();
    this.store.update((state) => {
      state.panel = {
        guildId: guildId ?? channel.guildId ?? state.panel.guildId ?? null,
        channelId: channel.id,
        messageId: message.id,
        publishedAt: now,
        updatedAt: now,
        publishedBy: actorId ?? state.panel.publishedBy ?? null,
      };
      state.stats.panelsPublished = (state.stats.panelsPublished ?? 0) + 1;
    });
    await this.store.flush();
    this.#lastFingerprint = panelFingerprint(payload);
    this.#lastEditAt = now;
    return message;
  }

  /**
   * Publica o painel. Se já existir um painel no mesmo canal, edita-o (sem duplicar).
   * Use `replace: true` para forçar uma nova mensagem (a antiga é apagada).
   */
  async publish({ channelId: overrideChannelId = null, actorId = null, replace = false, reason = 'manual' } = {}) {
    return this.#lock.run(async () => {
      const targetChannelId = this.configuredChannelId(overrideChannelId);
      const channel = await this.resolveChannel(targetChannelId);
      const payload = this.#buildPayload();

      const sameChannel = this.panel.channelId === channel.id;
      const existing = sameChannel && !replace ? await this.#fetchMessage(channel, this.panel.messageId) : null;

      if (existing) {
        const edited = await this.#editMessage(existing, payload, { reason });
        this.logger.info(`Painel existente atualizado (${edited.id}) [${reason}]`);
        return { created: false, edited: true, message: edited, channel };
      }

      if (this.panel.messageId) {
        await this.#deleteTrackedMessage();
      }

      // Um painel de outro canal não deve continuar órfão quando publicamos em um novo canal.
      if (!sameChannel && this.panel.channelId && this.panel.messageId) {
        this.store.update((state) => {
          state.panel.messageId = null;
        });
      }

      const message = await this.#sendNew(channel, payload, { guildId: channel.guildId, actorId });
      this.logger.info(`Painel publicado em #${channel.name ?? channel.id} (${message.id}) [${reason}]`);
      return { created: true, edited: false, message, channel };
    });
  }

  /**
   * Atualiza/edita o painel atual com o snapshot mais recente.
   * Recria a mensagem caso ela tenha sido apagada por engano.
   */
  async refresh({ snapshot = null, force = false, reason = 'manual' } = {}) {
    return this.#lock.run(async () => {
      if (!this.hasPanel) return { updated: false, skipped: true, reason: 'no-panel' };

      if (snapshot) {
        this.#applySnapshot(snapshot);
      } else if (!this.statusService.snapshot) {
        await this.statusService.query({ force: false, reason: 'panel-refresh' }).catch(() => null);
      }

      const payload = this.#buildPayload(snapshot);
      const fingerprint = panelFingerprint(payload);
      if (!force && fingerprint === this.#lastFingerprint && Date.now() - this.#lastEditAt < 5_000) {
        return { updated: false, skipped: true, reason: 'unchanged' };
      }

      const channel = await this.resolveChannel(this.panel.channelId);
      const existing = await this.#fetchMessage(channel, this.panel.messageId);

      if (!existing) {
        this.logger.warn('Mensagem do painel não encontrada; recriando no mesmo canal.');
        const message = await this.#sendNew(channel, payload, { guildId: channel.guildId });
        this.#recreations += 1;
        return { updated: true, recreated: true, message, channel };
      }

      const message = await this.#editMessage(existing, payload, { reason });
      return { updated: true, recreated: false, message, channel };
    });
  }

  async #editMessage(message, payload, { reason }) {
    try {
      const edited = await message.edit(payload);
      const now = Date.now();
      const fingerprint = panelFingerprint(payload);
      this.store.update((state) => {
        state.panel.updatedAt = now;
      });
      this.#lastFingerprint = fingerprint;
      this.#lastEditAt = now;
      this.#edits += 1;
      this.logger.debug(`Painel editado (${edited.id}) [${reason}]`);
      return edited;
    } catch (error) {
      if (isUnknownMessage(error) || error?.code === 10008) {
        // Corrida: mensagem apagada entre o fetch e o edit → recria.
        const channel = await this.resolveChannel(this.panel.channelId);
        const message2 = await this.#sendNew(channel, payload, { guildId: channel.guildId });
        this.#recreations += 1;
        return message2;
      }
      if (isMissingAccess(error)) {
        throw new UserError(
          'Sem permissão para editar o painel. Verifique as permissões do bot no canal.',
          { tone: 'danger' },
        );
      }
      throw error;
    }
  }

  #applySnapshot(snapshot) {
    // Mantém o store.status alinhado quando o snapshot vem de fora.
    if (!snapshot?.checkedAt || snapshot.checkedAt === this.store.state.status.checkedAt) return;
    this.store.update((state) => {
      state.status = {
        state: snapshot.state,
        players: snapshot.players ?? null,
        maxPlayers: snapshot.maxPlayers ?? null,
        version: snapshot.version ?? null,
        motd: snapshot.motd ?? null,
        latency: snapshot.latency ?? null,
        checkedAt: snapshot.checkedAt,
        errorCode: snapshot.error?.code ?? null,
      };
    });
  }

  /** Remove o painel do Discord e limpa o registro persistido. */
  async remove({ deleteMessage = true } = {}) {
    return this.#lock.run(async () => {
      if (!this.hasPanel) return { removed: false, messageDeleted: false };
      const { channelId, messageId } = this.panel;
      let messageDeleted = false;
      if (deleteMessage) {
        try {
          const channel = await this.client.channels.fetch(channelId);
          if (channel?.isTextBased?.()) {
            const message = await this.#fetchMessage(channel, messageId);
            if (message) {
              await message.delete();
              messageDeleted = true;
            }
          }
        } catch (error) {
          this.logger.warn(`Falha ao apagar mensagem do painel: ${error?.message ?? error}`);
        }
      }
      this.store.update((state) => {
        state.panel = { guildId: null, channelId: null, messageId: null, publishedAt: null, updatedAt: null, publishedBy: null };
      });
      await this.store.flush();
      this.#lastFingerprint = null;
      return { removed: true, messageDeleted, channelId, messageId };
    });
  }

  /**
   * Chamado no boot: confirma que o painel persistido ainda existe e o atualiza.
   * Se não houver painel, publica automaticamente caso PANEL_CHANNEL_ID esteja definido.
   */
  async ensureOnReady() {
    try {
      if (this.hasPanel) {
        const channel = await this.resolveChannel(this.panel.channelId).catch(() => null);
        if (!channel) {
          this.logger.warn('Canal do painel persistido não está mais acessível. Use /painel publicar.');
          return null;
        }
        const existing = await this.#fetchMessage(channel, this.panel.messageId);
        if (!existing) {
          this.logger.warn('Painel persistido não existe mais no Discord; recriando.');
        }
        const result = await this.refresh({ force: true, reason: 'boot' });
        return result?.message ?? null;
      }
      if (this.config.panel.channelId) {
        const result = await this.publish({ channelId: this.config.panel.channelId, replace: false, reason: 'boot' });
        return result.message;
      }
      this.logger.info('Nenhum painel configurado. Use /painel publicar para criar o painel.');
      return null;
    } catch (error) {
      this.logger.error(`Falha ao preparar o painel no boot: ${error?.message ?? error}`);
      return null;
    }
  }
}
