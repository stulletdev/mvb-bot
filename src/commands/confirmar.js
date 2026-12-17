import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { buildNotice } from '../ui/notices.js';
import { confirmOutcomeNotice } from '../ui/outcomes.js';
import { ensureAdmin } from '../ui/guards.js';

export default {
  data: new SlashCommandBuilder()
    .setName('confirmar')
    .setDescription('Confirma que o servidor foi ligado no painel da Aternos (administradores).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { startFlow, panelService, logger } = services;
    if (!(await ensureAdmin(interaction, services))) return;

    await deferEphemeral(interaction);
    const result = await startFlow.confirmStart({ user: interaction.user });

    if (['confirmed', 'expired'].includes(result.outcome)) {
      await panelService.refresh({ force: true, reason: `comando:confirmar:${result.outcome}` }).catch((error) => {
        logger.warn(`Falha ao atualizar o painel após /confirmar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(confirmOutcomeNotice(result))]);
  },
};
