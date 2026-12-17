import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/mensagens.js';
import { buildNotice } from '../ui/avisos.js';
import { confirmOutcomeNotice } from '../ui/respostas.js';
import { ensureAdmin } from '../ui/guardas.js';

export default {
  data: new SlashCommandBuilder()
    .setName('confirmar')
    .setDescription('Avisa que você já ligou o servidor no painel da Aternos (admins).')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { startFlow, panelService, logger } = services;
    if (!(await ensureAdmin(interaction, services))) return;

    await deferEphemeral(interaction);
    const result = await startFlow.confirmStart({ user: interaction.user });

    if (['confirmed', 'expired'].includes(result.outcome)) {
      await panelService.refresh({ force: true, reason: `comando:confirmar:${result.outcome}` }).catch((error) => {
        logger.warn(`Deu ruim ao atualizar o painel depois do /confirmar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(confirmOutcomeNotice(result))]);
  },
};
