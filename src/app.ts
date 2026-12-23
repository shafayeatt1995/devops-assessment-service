import type { AppConfig } from "./config";
import type { Logger } from "./logger";
import type { AppMetrics } from "./metrics";

const KNOWN_ROUTES = new Set(["/", "/health", "/metrics"]);

function normalizeRoute(pathname: string): string {
  return KNOWN_ROUTES.has(pathname) ? pathname : "/unmatched";
}

export function createRequestHandler(
  config: AppConfig,
  logger: Logger,
  metrics: AppMetrics,
) {
  return async function handleRequest(request: Request): Promise<Response> {
    const startNs = Bun.nanoseconds();
    const url = new URL(request.url);
    const method = request.method;
    const pathname = url.pathname;
    const route = normalizeRoute(pathname);

    let response: Response;

    try {
      if (method === "GET" && pathname === "/") {
        response = Response.json({
          message: "Hello from DevOps Task!",
          status: "running",
          version: config.version,
        });
      } else if (method === "GET" && pathname === "/health") {
        response = Response.json({
          status: "ok",
          environment: config.environment,
          uptime_seconds: Math.floor(process.uptime()),
        });
      } else if (method === "GET" && pathname === "/metrics") {
        const body = await metrics.registry.metrics();
        response = new Response(body, {
          status: 200,
          headers: { "Content-Type": metrics.registry.contentType },
        });
      } else {
        response = Response.json(
          { error: "Not Found", path: pathname },
          { status: 404 },
        );
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      logger.error("Unhandled request error", {
        method,
        path: pathname,
        error: errorMessage,
      });
      response = Response.json(
        { error: "Internal Server Error" },
        { status: 500 },
      );
    }

    const durationSeconds = (Bun.nanoseconds() - startNs) / 1e9;
    const statusCode = String(response.status);
    const labels = { method, route, status_code: statusCode };

    metrics.httpRequestsTotal.inc(labels);
    metrics.httpRequestDurationSeconds.observe(labels, durationSeconds);

    if (response.status >= 400) {
      metrics.httpErrorsTotal.inc(labels);
    }

    const logMeta = {
      method,
      path: pathname,
      status: response.status,
      duration_ms: Number((durationSeconds * 1000).toFixed(3)),
    };

    if (response.status >= 500) {
      logger.error("HTTP request failed", logMeta);
    } else if (response.status >= 400) {
      logger.warn("HTTP client error", logMeta);
    } else if (pathname !== "/metrics") {
      logger.info("HTTP request completed", logMeta);
    }

    return response;
  };
}
