import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { buildNotice } from '../ui/notices.js';
import { cancelOutcomeNotice } from '../ui/outcomes.js';
import { isRequestActive } from '../ui/panel.js';
import { isAdminMember } from '../permissions.js';

export default {
  data: new SlashCommandBuilder()
    .setName('cancelar')
    .setDescription('Cancela a solicitação de inicialização em andamento.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { config, store, startFlow, panelService, logger } = services;
    const request = store.state.startRequest;
    const isAdmin = isAdminMember(interaction.member, config);
    const isRequester = Boolean(request && isRequestActive(request) && request.requestedBy === interaction.user.id);

    if (!isAdmin && !isRequester) {
      await sendEphemeral(interaction, [
        buildNotice({
          tone: 'danger',
          title: '🛡️ Acesso restrito',
          body: 'Apenas administradores ou quem fez a solicitação podem cancelá-la.',
        }),
      ]);
      return;
    }

    await deferEphemeral(interaction);
    const result = await startFlow.cancelStart({ user: interaction.user, source: 'comando' });

    if (result.outcome === 'cancelled') {
      await panelService.refresh({ force: true, reason: 'comando:cancelar' }).catch((error) => {
        logger.warn(`Falha ao atualizar o painel após /cancelar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(cancelOutcomeNotice(result))]);
  },
};
