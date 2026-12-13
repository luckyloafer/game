import type { LogLevel } from './config';

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface Logger {
  readonly debug: (message: string, fields?: Record<string, unknown>) => void;
  readonly info: (message: string, fields?: Record<string, unknown>) => void;
  readonly warn: (message: string, fields?: Record<string, unknown>) => void;
  readonly error: (message: string, fields?: Record<string, unknown>) => void;
}

/**
 * Structured one-line JSON logs (easy to ship to any log store). Never log player names, IPs,
 * tokens or message contents: fields are for ids, counts and error details.
 */
export function createLogger(level: LogLevel): Logger {
  const write = (at: LogLevel, message: string, fields?: Record<string, unknown>) => {
    if (ORDER[at] < ORDER[level]) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level: at, message, ...fields });
    if (at === 'error') console.error(line);
    else if (at === 'warn') console.warn(line);
    else console.info(line);
  };
  return {
    debug: (m, f) => {
      write('debug', m, f);
    },
    info: (m, f) => {
      write('info', m, f);
    },
    warn: (m, f) => {
      write('warn', m, f);
    },
    error: (m, f) => {
      write('error', m, f);
    },
  };
}

/** Error details safe to log (no stack traces from user-controlled input in production). */
export function errorFields(error: unknown): Record<string, unknown> {
  return error instanceof Error
    ? { error: error.name, detail: error.message }
    : { error: 'unknown' };
}

const describe = (args: readonly unknown[]): string =>
  args
    .map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))
    .join(' ')
    .slice(0, 500);

/**
 * Adapter for the framework's internal logging. Its "errors" are mostly clients sending bad
 * data, so they are logged as one-line warnings without stack traces.
 */
export function frameworkLogger(logger: Logger) {
  return {
    trace: (...args: unknown[]) => {
      logger.debug(describe(args), { source: 'colyseus' });
    },
    debug: (...args: unknown[]) => {
      logger.debug(describe(args), { source: 'colyseus' });
    },
    info: (...args: unknown[]) => {
      logger.info(describe(args), { source: 'colyseus' });
    },
    warn: (...args: unknown[]) => {
      logger.warn(describe(args), { source: 'colyseus' });
    },
    error: (...args: unknown[]) => {
      logger.warn(describe(args), { source: 'colyseus' });
    },
  };
}
