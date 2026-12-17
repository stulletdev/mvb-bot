import { SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { buildNotice } from '../ui/notices.js';
import { startOutcomeNotice } from '../ui/outcomes.js';

export default {
  data: new SlashCommandBuilder()
    .setName('iniciar')
    .setDescription('Solicita a inicialização do servidor Minecraft Vida Boa.')
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { config, startFlow, panelService, logger } = services;
    await deferEphemeral(interaction);

    const result = await startFlow.requestStart({ user: interaction.user, source: 'comando' });

    // Mantém o painel coerente com a nova solicitação (sem duplicar mensagens).
    if (['requested', 'starting', 'online'].includes(result.outcome)) {
      await panelService.refresh({ force: true, reason: `comando:iniciar:${result.outcome}` }).catch((error) => {
        logger.warn(`Falha ao atualizar o painel após /iniciar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(startOutcomeNotice(result, config))]);
  },
};
