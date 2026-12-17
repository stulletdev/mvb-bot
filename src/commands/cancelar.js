import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/mensagens.js';
import { buildNotice } from '../ui/avisos.js';
import { cancelOutcomeNotice } from '../ui/respostas.js';
import { isRequestActive } from '../ui/painel.js';
import { isAdminMember } from '../permissoes.js';

export default {
  data: new SlashCommandBuilder()
    .setName('cancelar')
    .setDescription('Cancela o pedido de inicialização que tá rolando.')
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
          title: '🛡️ Área restrita',
          body: 'Só admins ou quem fez o pedido podem cancelar.',
        }),
      ]);
      return;
    }

    await deferEphemeral(interaction);
    const result = await startFlow.cancelStart({ user: interaction.user, source: 'comando' });

    if (result.outcome === 'cancelled') {
      await panelService.refresh({ force: true, reason: 'comando:cancelar' }).catch((error) => {
        logger.warn(`Deu ruim ao atualizar o painel depois do /cancelar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(cancelOutcomeNotice(result))]);
  },
};
