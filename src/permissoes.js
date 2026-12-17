/**
 * Regras de permissão administrativa do painel.
 * Admin = cargo ADMIN_ROLE_ID, ID em OWNER_IDS ou permissão Gerenciar Servidor.
 */
import { PermissionFlagsBits } from 'discord.js';

export function isAdminMember(member, config) {
  if (!member) return false;
  const userId = member.user?.id ?? member.id;
  if (userId && config.panel.ownerIds.includes(String(userId))) return true;
  if (config.panel.adminRoleId && member.roles?.cache?.has?.(config.panel.adminRoleId)) return true;

  const permissions = member.permissions;
  if (!permissions) return false;
  try {
    if (typeof permissions.has === 'function') {
      return (
        permissions.has(PermissionFlagsBits.Administrator) ||
        permissions.has(PermissionFlagsBits.ManageGuild)
      );
    }
    // Fallback numérico: ADMINISTRATOR (bit 3) ou MANAGE_GUILD (bit 5)
    const bitfield = BigInt(permissions);
    return (bitfield & (1n << 3n)) !== 0n || (bitfield & (1n << 5n)) !== 0n;
  } catch {
    return false;
  }
}
