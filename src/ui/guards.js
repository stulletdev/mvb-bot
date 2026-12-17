/**
 * Guardas reutilizáveis por comandos e botões.
 */
import { isAdminMember } from '../permissions.js';
import { buildNotice } from './notices.js';
import { sendEphemeral } from './messages.js';

/**
 * Garante que o membro é administrador do MVB.
 * Se não for, responde de forma efêmera e retorna false.
 */
export async function ensureAdmin(interaction, services) {
  if (isAdminMember(interaction.member, services.config)) return true;
  await sendEphemeral(interaction, [
    buildNotice({
      tone: 'danger',
      title: '🛡️ Acesso restrito',
      body: 'Apenas administradores do MVB podem executar esta ação.',
      hints: [
        'É necessário ter o cargo de administrador configurado (`ADMIN_ROLE_ID`), estar em `OWNER_IDS` ou possuir a permissão **Gerenciar Servidor**.',
      ],
    }),
  ]);
  return false;
}

/** Container padrão para erros inesperados. */
export function unexpectedNotice(error, logger) {
  logger?.error?.(`Erro tratado na interação: ${error?.stack ?? error}`);
  return buildNotice({
    tone: 'danger',
    title: '❌ Algo deu errado',
    body: 'Não foi possível concluir a ação agora. O erro foi registrado no console do bot.',
    hints: ['Tente novamente em instantes.'],
  });
}
