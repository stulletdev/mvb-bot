/**
 * Logger simples com níveis, timestamp e escopo.
 * Sem dependências externas — funciona bem no console do Windows.
 */
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

const COLORS = {
  reset: '\u001b[0m',
  gray: '\u001b[90m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  green: '\u001b[32m',
  cyan: '\u001b[36m',
  magenta: '\u001b[35m',
};

const LEVEL_STYLE = {
  error: { label: 'ERROR', color: COLORS.red },
  warn: { label: ' WARN', color: COLORS.yellow },
  info: { label: ' INFO', color: COLORS.green },
  debug: { label: 'DEBUG', color: COLORS.gray },
};

function timestamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function serialize(value) {
  if (value instanceof Error) return value.stack ?? value.message;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function createLogger(level = 'info') {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const write = (levelName, scope, args) => {
    if ((LEVELS[levelName] ?? 99) > threshold) return;
    const style = LEVEL_STYLE[levelName];
    const prefix = [
      `${COLORS.gray}${timestamp()}${COLORS.reset}`,
      `${style.color}${style.label}${COLORS.reset}`,
      `${COLORS.magenta}[${scope}]${COLORS.reset}`,
    ].join(' ');
    const line = args.map(serialize).join(' ');
    // eslint-disable-next-line no-console
    console[levelName === 'debug' ? 'log' : levelName](`${prefix} ${line}`);
  };

  const base = {
    error: (...args) => write('error', 'mvb', args),
    warn: (...args) => write('warn', 'mvb', args),
    info: (...args) => write('info', 'mvb', args),
    debug: (...args) => write('debug', 'mvb', args),
    child(scope) {
      return {
        error: (...args) => write('error', scope, args),
        warn: (...args) => write('warn', scope, args),
        info: (...args) => write('info', scope, args),
        debug: (...args) => write('debug', scope, args),
        child: (childScope) => base.child(`${scope}:${childScope}`),
      };
    },
  };

  return base;
}
