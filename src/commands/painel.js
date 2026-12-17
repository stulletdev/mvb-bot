import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { REQUEST_STATUS, STATES, THEME } from '../constants.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { buildNotice } from '../ui/notices.js';
import { isRequestActive } from '../ui/panel.js';
import { describeStatus } from '../ui/outcomes.js';
import { discordTimestamp, formatDateTime, formatDuration } from '../utils/time.js';
import { ensureAdmin } from '../ui/guards.js';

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
    .setDescription('Gerencia o painel de controle do MVB (administradores).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('publicar')
        .setDescription('Publica o painel no canal (edita o painel existente, sem duplicar).')
        .addChannelOption((option) =>
          option
            .setName('canal')
            .setDescription('Canal de texto onde o painel será exibido (padrão: PANEL_CHANNEL_ID).')
            .addChannelTypes(...TEXT_CHANNELS)
            .setRequired(false),
        )
        .addBooleanOption((option) =>
          option
            .setName('substituir')
            .setDescription('Apaga o painel antigo e envia uma nova mensagem.')
            .setRequired(false),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('atualizar').setDescription('Consulta o servidor agora e atualiza o painel.'),
    )
    .addSubcommand((sub) =>
      sub.setName('remover').setDescription('Remove o painel do Discord e limpa o registro salvo.'),
    )
    .addSubcommand((sub) =>
      sub.setName('info').setDescription('Mostra o registro persistido, monitoramento e estatísticas.'),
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
        result.created ? '**Painel publicado com sucesso.**' : '**Painel existente atualizado (sem duplicar).**',
        `**Canal:** <#${result.channel.id}>`,
        `**Mensagem:** [abrir painel](${messageLink(result.message)})`,
        `**Status atual:** ${theme.emoji} ${theme.label}`,
      ].join('\n');

      await sendEphemeral(interaction, [
        buildNotice({
          tone: 'success',
          title: result.created ? '🖼️ Painel publicado' : '🖼️ Painel atualizado',
          body,
          hints: ['O bot mantém o ID da mensagem salvo em data/state.json e a edita automaticamente.'],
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
            title: '🖼️ Painel não publicado',
            body: `${content}\n\nNenhum painel registrado. Use \`/painel publicar canal:#canal\`.`,
          }),
        ]);
        return;
      }

      await sendEphemeral(interaction, [
        buildNotice({
          tone: 'info',
          title: result.recreated ? '🔄 Painel recriado e atualizado' : '🔄 Painel atualizado',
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
                  ? 'A mensagem do painel foi apagada do Discord e o registro salvo foi limpo.'
                  : 'O registro salvo foi limpo, mas a mensagem não pôde ser apagada (talvez já não existisse).',
                hints: ['Use `/painel publicar` para criar um novo painel.'],
              }
            : {
                tone: 'neutral',
                title: 'Nenhum painel registrado',
                body: 'Não há painel salvo para remover.',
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
        '### 🗂️ Registro do painel',
        `**Canal:** ${panel.channelId ? `<#${panel.channelId}>` : 'não definido'}`,
        `**Mensagem:** ${
          panel.messageId && panel.channelId
            ? `[${panel.messageId}](https://discord.com/channels/${panel.guildId ?? '@me'}/${panel.channelId}/${panel.messageId})`
            : 'não publicada'
        }`,
        `**Publicado em:** ${panel.publishedAt ? `${formatDateTime(panel.publishedAt)} (${discordTimestamp(panel.publishedAt)})` : '—'}`,
        `**Última edição:** ${panel.updatedAt ? `${formatDateTime(panel.updatedAt)} (${discordTimestamp(panel.updatedAt)})` : '—'}`,
        '',
        '### 📡 Monitoramento',
        content,
        `**Intervalo normal:** ${seconds(config.timing.pollIntervalMs)} • **Acelerado:** ${seconds(config.timing.fastPollIntervalMs)}`,
        `**Consultas realizadas:** ${statusService.queryCount}`,
        `**Edições do painel:** ${panelService.metrics.edits} • **Recriações:** ${panelService.metrics.recreations}`,
        '',
        '### ⏳ Inicialização',
        request
          ? `**Solicitação ativa:** \`${request.id}\` — ${
              request.status === REQUEST_STATUS.CONFIRMED
                ? `confirmada por <@${request.confirmedBy}>`
                : 'pendente de confirmação'
            } • expira ${discordTimestamp(request.expiresAt)} (${formatDuration(Math.max(0, request.expiresAt - Date.now()))})`
          : '**Solicitação ativa:** nenhuma',
        `**Última encerrada:** ${
          lastStart ? `\`${lastStart.outcome ?? lastStart.status}\` em ${formatDateTime(lastStart.endedAt ?? lastStart.completedAt)}` : '—'
        }`,
        `**Aternos:** ${config.aternos.panelUrl ? config.aternos.panelUrl : 'link não configurado'}`,
        `**Avisos:** ${config.panel.notifyChannelId ? `<#${config.panel.notifyChannelId}>` : 'mesmo canal do painel'}`,
        `**Estatísticas:** ${stats.startsRequested ?? 0} solicitações • ${stats.startsCompleted ?? 0} inícios confirmados pelo protocolo`,
      ];

      await sendEphemeral(interaction, [
        buildNotice({ tone: 'info', title: '📊 Informações do MVB', body: lines.join('\n') }),
      ]);
      return;
    }

    logger.warn(`Subcomando desconhecido em /painel: ${subcommand}`);
  },
};
