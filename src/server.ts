import { createRequestHandler } from "./app";
import { loadConfig } from "./config";
import { createLogger } from "./logger";
import { createMetrics } from "./metrics";

const config = loadConfig();
const logger = createLogger(config.logLevel, config.environment);
const metrics = createMetrics();
const fetchHandler = createRequestHandler(config, logger, metrics);

const server = Bun.serve({
  port: config.port,
  fetch: fetchHandler,
});

logger.info("Server started", {
  port: server.port,
  version: config.version,
  log_level: config.logLevel,
});

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info("Received shutdown signal, draining connections", { signal });

  try {
    await server.stop(false);
    logger.info("Server stopped cleanly", { signal });
    process.exit(0);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    logger.error("Error during shutdown", { signal, error: errorMessage });
    process.exit(1);
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
