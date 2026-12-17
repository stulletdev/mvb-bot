/**
 * Formatação de tempo em pt-BR e helpers de timestamp do Discord.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function toMillis(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Ex.: "há alguns segundos", "há 3 minutos", "em 2 minutos". */
export function formatRelative(value, now = Date.now()) {
  const timestamp = toMillis(value);
  if (!timestamp) return 'nunca';
  const diff = now - timestamp;
  const past = diff >= 0;
  const abs = Math.abs(diff);

  if (abs < 10_000) return past ? 'há alguns segundos' : 'em alguns segundos';
  if (abs < MINUTE) {
    const seconds = Math.round(abs / 1000);
    return past ? `há ${seconds} segundos` : `em ${seconds} segundos`;
  }
  if (abs < HOUR) {
    const minutes = Math.round(abs / MINUTE);
    return past
      ? `há ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`
      : `em ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
  }
  if (abs < DAY) {
    const hours = Math.round(abs / HOUR);
    return past ? `há ${hours} ${hours === 1 ? 'hora' : 'horas'}` : `em ${hours} horas`;
  }
  const days = Math.round(abs / DAY);
  return past ? `há ${days} ${days === 1 ? 'dia' : 'dias'}` : `em ${days} dias`;
}

/** Duração curta: "45s", "12min", "1h20". */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h${String(rest).padStart(2, '0')}` : `${hours}h`;
}

/** Timestamp nativo do Discord (atualiza sozinho no cliente). */
export function discordTimestamp(value, style = 'R') {
  const timestamp = Math.floor(toMillis(value) / 1000);
  if (!timestamp) return '—';
  return `<t:${timestamp}:${style}>`;
}

/** Data/hora legível em pt-BR. */
export function formatDateTime(value) {
  const timestamp = toMillis(value);
  if (!timestamp) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date(timestamp));
}
