/**
 * Erros que podem ser mostrados ao usuário final.
 */
export class UserError extends Error {
  constructor(message, { tone = 'warning', hint = null } = {}) {
    super(message);
    this.name = 'UserError';
    this.tone = tone;
    this.hint = hint;
  }
}

export function isUnknownMessage(error) {
  return error?.code === 10008 || /unknown message/i.test(error?.message ?? '');
}

export function isUnknownChannel(error) {
  return error?.code === 10003 || /unknown channel/i.test(error?.message ?? '');
}

export function isMissingAccess(error) {
  return error?.code === 50001 || error?.code === 50013 || /missing access|missing permissions/i.test(error?.message ?? '');
}
