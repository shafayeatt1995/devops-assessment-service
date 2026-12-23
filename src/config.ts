export type LogLevel = "debug" | "info" | "warn" | "error";

export interface AppConfig {
  port: number;
  logLevel: LogLevel;
  environment: string;
  version: string;
}

const VALID_LOG_LEVELS = new Set<LogLevel>(["debug", "info", "warn", "error"]);

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const parsedPort = Number.parseInt(env.PORT ?? "8080", 10);
  const port = Number.isNaN(parsedPort) || parsedPort <= 0 ? 8080 : parsedPort;

  const rawLevel = (env.LOG_LEVEL ?? "info").toLowerCase() as LogLevel;
  const logLevel: LogLevel = VALID_LOG_LEVELS.has(rawLevel) ? rawLevel : "info";

  const environment = env.APP_ENV ?? env.NODE_ENV ?? "development";
  const version = env.APP_VERSION ?? "1.0.0";

  return { port, logLevel, environment, version };
}
