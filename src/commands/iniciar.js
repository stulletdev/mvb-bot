import { SlashCommandBuilder } from 'discord.js';
import { deferEphemeral, sendEphemeral } from '../ui/mensagens.js';
import { buildNotice } from '../ui/avisos.js';
import { startOutcomeNotice } from '../ui/respostas.js';

export default {
  data: new SlashCommandBuilder()
    .setName('iniciar')
    .setDescription('Chama o servidor Minecraft Vida Boa pra jogar.')
    .setDMPermission(false),

  async execute({ interaction, services }) {
    const { config, startFlow, panelService, logger } = services;
    await deferEphemeral(interaction);

    const result = await startFlow.requestStart({ user: interaction.user, source: 'comando' });

    // Mantém o painel coerente com a nova solicitação (sem duplicar mensagens).
    if (['requested', 'starting', 'online'].includes(result.outcome)) {
      await panelService.refresh({ force: true, reason: `comando:iniciar:${result.outcome}` }).catch((error) => {
        logger.warn(`Deu ruim ao atualizar o painel depois do /iniciar: ${error?.message ?? error}`);
      });
    }

    await sendEphemeral(interaction, [buildNotice(startOutcomeNotice(result, config))]);
  },
};
