import type { LogLevel } from "./config";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export interface Logger {
  debug: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

export function createLogger(
  minLevel: LogLevel,
  environment: string,
  writeFn: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Logger {
  const threshold = LEVEL_PRIORITY[minLevel];

  const log = (
    level: LogLevel,
    message: string,
    meta?: Record<string, unknown>,
  ) => {
    if (LEVEL_PRIORITY[level] < threshold) {
      return;
    }
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      env: environment,
      message,
      ...meta,
    };
    writeFn(JSON.stringify(entry));
  };

  return {
    debug: (message, meta) => log("debug", message, meta),
    info: (message, meta) => log("info", message, meta),
    warn: (message, meta) => log("warn", message, meta),
    error: (message, meta) => log("error", message, meta),
  };
}
