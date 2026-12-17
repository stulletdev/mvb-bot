/**
 * Roteamento dos botões do painel e das notificações.
 * Todos os botões usam custom_id com prefixo "mvb:".
 */
import { BUTTON_IDS } from '../constants.js';
import { isAdminMember } from '../permissions.js';
import { isRequestActive, buildIpNoticeContent } from '../ui/panel.js';
import { buildNotice } from '../ui/notices.js';
import { deferEphemeral, sendEphemeral } from '../ui/messages.js';
import { ensureAdmin } from '../ui/guards.js';
import {
  cancelOutcomeNotice,
  confirmOutcomeNotice,
  describeStatus,
  refreshOutcomeNotice,
  startOutcomeNotice,
} from '../ui/outcomes.js';

export async function handleButton(interaction, services) {
  switch (interaction.customId) {
    case BUTTON_IDS.START:
      return handleStart(interaction, services);
    case BUTTON_IDS.REFRESH:
      return handleRefresh(interaction, services);
    case BUTTON_IDS.COPY_IP:
      return handleCopyIp(interaction, services);
    case BUTTON_IDS.CONFIRM:
      return handleConfirm(interaction, services);
    case BUTTON_IDS.CANCEL:
      return handleCancel(interaction, services);
    default:
      services.logger.debug(`Botão não reconhecido: ${interaction.customId}`);
      return undefined;
  }
}

async function refreshPanel(services, reason) {
  await services.panelService.refresh({ force: true, reason }).catch((error) => {
    services.logger.warn(`Falha ao atualizar o painel (${reason}): ${error?.message ?? error}`);
  });
}

/** 🟢 Iniciar servidor */
async function handleStart(interaction, services) {
  const { config, startFlow, logger } = services;
  await deferEphemeral(interaction);

  const result = await startFlow.requestStart({ user: interaction.user, source: 'painel' });

  if (['requested', 'starting', 'online'].includes(result.outcome)) {
    await refreshPanel(services, `botao:iniciar:${result.outcome}`);
  } else {
    logger.info(`Clique em Iniciar de ${interaction.user.tag ?? interaction.user.id} → ${result.outcome}`);
  }

  await sendEphemeral(interaction, [buildNotice(startOutcomeNotice(result, config))]);
}

/** 🔄 Atualizar status */
async function handleRefresh(interaction, services) {
  const { config, statusService, panelService } = services;
  await deferEphemeral(interaction);

  // Sempre força uma consulta nova — o resultado é mostrado e aplicado no painel.
  const snapshot = await statusService.query({ force: true, reason: 'botao:atualizar' });

  let refreshResult = null;
  let refreshError = null;
  try {
    refreshResult = await panelService.refresh({ snapshot, force: true, reason: 'botao:atualizar' });
  } catch (error) {
    refreshError = error;
  }

  if (refreshError) {
    await sendEphemeral(interaction, [
      buildNotice({
        tone: 'danger',
        title: '🔄 Status consultado, mas o painel não foi atualizado',
        body: `${describeStatus(snapshot, config).content}\n\n**Motivo:** ${refreshError.message ?? 'erro desconhecido'}`,
        hints: ['Verifique as permissões do bot no canal ou republique com `/painel publicar`.'],
      }),
    ]);
    return;
  }

  await sendEphemeral(interaction, [buildNotice(refreshOutcomeNotice(snapshot, refreshResult, config))]);
}

/** 📋 Copiar IP */
async function handleCopyIp(interaction, services) {
  const content = buildIpNoticeContent(services.config);
  await sendEphemeral(interaction, [
    buildNotice({ tone: 'info', ...content }),
  ]);
}

/** ✅ Confirmar início (somente administradores) */
async function handleConfirm(interaction, services) {
  if (!(await ensureAdmin(interaction, services))) return;
  await deferEphemeral(interaction);

  const result = await services.startFlow.confirmStart({ user: interaction.user });

  if (['confirmed', 'expired'].includes(result.outcome)) {
    await refreshPanel(services, `botao:confirmar:${result.outcome}`);
  }

  await sendEphemeral(interaction, [buildNotice(confirmOutcomeNotice(result))]);
}

/** ✖️ Cancelar solicitação (administradores ou autor da solicitação) */
async function handleCancel(interaction, services) {
  const { config, store, startFlow } = services;
  const request = store.state.startRequest;
  const isAdmin = isAdminMember(interaction.member, config);
  const isRequester = Boolean(
    request && isRequestActive(request) && request.requestedBy === interaction.user.id,
  );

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
  const result = await startFlow.cancelStart({ user: interaction.user, source: 'painel' });

  if (result.outcome === 'cancelled') {
    await refreshPanel(services, 'botao:cancelar');
  }

  await sendEphemeral(interaction, [buildNotice(cancelOutcomeNotice(result))]);
}
