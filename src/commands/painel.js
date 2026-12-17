import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { REQUEST_STATUS, STATES, THEME } from '../constantes.js';
import { deferEphemeral, sendEphemeral } from '../ui/mensagens.js';
import { buildNotice } from '../ui/avisos.js';
import { isRequestActive } from '../ui/painel.js';
import { describeStatus } from '../ui/respostas.js';
import { discordTimestamp, formatDateTime, formatDuration } from '../utils/tempo.js';
import { ensureAdmin } from '../ui/guardas.js';

const TEXT_CHANNELS = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
];

function messageLink(message) {
  const guildId = message.guildId ?? '@me';
  return `https://discord.com/channels/${guildId}/${message.channelId}/${message.id}`;
}

function seconds(ms) {
  return `${Math.round(ms / 1000)}s`;
}

export default {
  data: new SlashCommandBuilder()
    .setName('painel')
    .setDescription('Cuida do painel de controle do MVB (admins).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('publicar')
        .setDescription('Publica o painel no canal (se já existir, edita sem duplicar).')
        .addChannelOption((option) =>
          option
            .setName('canal')
            .setDescription('Canal onde o painel vai aparecer (padrão: PANEL_CHANNEL_ID).')
            .addChannelTypes(...TEXT_CHANNELS)
            .setRequired(false),
        )
        .addBooleanOption((option) =>
          option
            .setName('substituir')
            .setDescription('Apaga o painel antigo e manda uma mensagem nova.')
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('atualizar').setDescription('Consulta o servidor agora e atualiza o painel.'),
    )
    .addSubcommand((sub) =>
      sub.setName('remover').setDescription('Tira o painel do Discord e limpa o registro salvo.'),
    )
    .addSubcommand((sub) =>
      sub.setName('info').setDescription('Mostra o registro salvo, monitoramento e estatísticas.'),
    ),

  async execute({ interaction, services }) {
    const { config, store, statusService, panelService, logger } = services;
    if (!(await ensureAdmin(interaction, services))) return;

    await deferEphemeral(interaction);
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'publicar') {
      const channel = interaction.options.getChannel('canal');
      const replace = interaction.options.getBoolean('substituir') ?? false;
      const result = await panelService.publish({
        channelId: channel?.id ?? null,
        actorId: interaction.user.id,
        replace,
        reason: 'comando:publicar',
      });

      const stateAfter = statusService.snapshot;
      const theme = THEME[stateAfter?.state ?? STATES.UNKNOWN];
      const body = [
        result.created ? '**Painel publicado! Já tá no ar.**' : '**Painel atualizado no mesmo lugar (sem duplicar).**',
        `**Canal:** <#${result.channel.id}>`,
        `**Mensagem:** [abrir painel](${messageLink(result.message)})`,
        `**Status atual:** ${theme.emoji} ${theme.label}`,
      ].join('\n');

      await sendEphemeral(interaction, [
        buildNotice({
          tone: 'success',
          title: result.created ? '🖼️ Painel publicado' : '🖼️ Painel atualizado',
          body,
          hints: ['Eu guardo o ID da mensagem em data/state.json e edito ela sozinho.'],
        }),
      ]);
      return;
    }

    if (subcommand === 'atualizar') {
      const snapshot = await statusService.query({ force: true, reason: 'comando:painel-atualizar' });
      const result = await panelService.refresh({ snapshot, force: true, reason: 'comando:atualizar' });
      const { content } = describeStatus(snapshot, config);

      if (result.skipped) {
        await sendEphemeral(interaction, [
          buildNotice({
            tone: 'warning',
            title: '🖼️ Painel ainda não publicado',
            body: `${content}\n\nNão tem painel registrado. Usa \`/painel publicar canal:#canal\`.`,
          }),
        ]);
        return;
      }

      await sendEphemeral(interaction, [
        buildNotice({
          tone: 'info',
          title: result.recreated ? '🔄 Painel recriado e atualizado' : '🔄 Painel atualizado na régua',
          body: `${content}\n**Mensagem:** [abrir painel](${messageLink(result.message)})`,
          hints: ['Nenhuma mensagem duplicada foi criada.'],
        }),
      ]);
      return;
    }

    if (subcommand === 'remover') {
      const result = await panelService.remove({ deleteMessage: true });
      await sendEphemeral(interaction, [
        buildNotice(
          result.removed
            ? {
                tone: 'info',
                title: '🗑️ Painel removido',
                body: result.messageDeleted
                  ? 'Apaguei a mensagem do painel do Discord e limpei o registro salvo.'
                  : 'Limpei o registro salvo, mas não consegui apagar a mensagem (talvez ela já não existisse).',
                hints: ['Usa `/painel publicar` pra criar um painel novo.'],
              }
            : {
                tone: 'neutral',
                title: 'Nenhum painel registrado',
                body: 'Não tem painel salvo pra remover.',
              },
        ),
      ]);
      return;
    }

    if (subcommand === 'info') {
      const { panel, status, startRequest, stats, lastStart } = store.state;
      const snapshot = statusService.snapshot;
      const { content } = describeStatus(snapshot, config);
      const request = isRequestActive(startRequest) ? startRequest : null;

      const lines = [
        '### 🗂️ Ficha do painel',
        `**Canal:** ${panel.channelId ? `<#${panel.channelId}>` : 'nenhum'}`,
        `**Mensagem:** ${
          panel.messageId && panel.channelId
            ? `[${panel.messageId}](https://discord.com/channels/${panel.guildId ?? '@me'}/${panel.channelId}/${panel.messageId})`
            : 'ainda não publicada'
        }`,
        `**Publicado em:** ${panel.publishedAt ? `${formatDateTime(panel.publishedAt)} (${discordTimestamp(panel.publishedAt)})` : '—'}`,
        `**Última edição:** ${panel.updatedAt ? `${formatDateTime(panel.updatedAt)} (${discordTimestamp(panel.updatedAt)})` : '—'}`,
        '',
        '### 📡 De olho no servidor',
        content,
        `**Intervalo normal:** ${seconds(config.timing.pollIntervalMs)} • **Acelerado:** ${seconds(config.timing.fastPollIntervalMs)}`,
        `**Consultas realizadas:** ${statusService.queryCount}`,
        `**Edições do painel:** ${panelService.metrics.edits} • **Recriações:** ${panelService.metrics.recreations}`,
        '',
        '### ⏳ Inicialização',
        request
          ? `**Pedido ativo:** \`${request.id}\` — ${
              request.status === REQUEST_STATUS.CONFIRMED
                ? `confirmado por <@${request.confirmedBy}>`
                : 'esperando confirmação'
            } • expira ${discordTimestamp(request.expiresAt)} (${formatDuration(Math.max(0, request.expiresAt - Date.now()))})`
          : '**Pedido ativo:** nenhum',
        `**Último encerrado:** ${
          lastStart ? `\`${lastStart.outcome ?? lastStart.status}\` em ${formatDateTime(lastStart.endedAt ?? lastStart.completedAt)}` : '—'
        }`,
        `**Aternos:** ${config.aternos.panelUrl ? config.aternos.panelUrl : 'link não configurado'}`,
        `**Avisos:** ${config.panel.notifyChannelId ? `<#${config.panel.notifyChannelId}>` : 'mesmo canal do painel'}`,
        `**Estatísticas:** ${stats.startsRequested ?? 0} pedidos • ${stats.startsCompleted ?? 0} inícios confirmados no protocolo`,
      ];

      await sendEphemeral(interaction, [
        buildNotice({ tone: 'info', title: '📊 Info do MVB', body: lines.join('\n') }),
      ]);
      return;
    }

    logger.warn(`Subcomando que não conheço em /painel: ${subcommand}`);
  },
};
