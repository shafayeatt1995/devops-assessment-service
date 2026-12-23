import { describe, expect, it } from "bun:test";
import { createRequestHandler } from "../src/app";
import { loadConfig } from "../src/config";
import { createLogger } from "../src/logger";
import { createMetrics } from "../src/metrics";

function setupApp(envOverrides: Record<string, string> = {}) {
  const logs: Record<string, unknown>[] = [];
  const config = loadConfig({
    PORT: "8080",
    LOG_LEVEL: "debug",
    APP_ENV: "test",
    APP_VERSION: "1.2.3",
    ...envOverrides,
  });
  const logger = createLogger(config.logLevel, config.environment, (line) => {
    logs.push(JSON.parse(line) as Record<string, unknown>);
  });
  const metrics = createMetrics(false);
  const handler = createRequestHandler(config, logger, metrics);
  return { handler, logs, config };
}

describe("Web Service Endpoints", () => {
  it("GET / returns greeting, status, and configured version", async () => {
    const { handler, logs } = setupApp();
    const res = await handler(new Request("http://localhost:8080/"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      message: "Hello from DevOps Task!",
      status: "running",
      version: "1.2.3",
    });

    expect(logs.length).toBe(1);
    expect(logs[0].level).toBe("info");
    expect(logs[0].path).toBe("/");
    expect(logs[0].status).toBe(200);
  });

  it("GET /health returns ok status and environment", async () => {
    const { handler } = setupApp({ APP_ENV: "staging" });
    const res = await handler(new Request("http://localhost:8080/health"));

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      environment: string;
      uptime_seconds: number;
    };
    expect(body.status).toBe("ok");
    expect(body.environment).toBe("staging");
    expect(typeof body.uptime_seconds).toBe("number");
  });

  it("GET /metrics exposes Prometheus counters and latency histogram", async () => {
    const { handler } = setupApp();

    await handler(new Request("http://localhost:8080/"));
    await handler(new Request("http://localhost:8080/missing"));

    const res = await handler(new Request("http://localhost:8080/metrics"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");

    const text = await res.text();
    expect(text).toContain("http_requests_total");
    expect(text).toContain(
      'http_requests_total{method="GET",route="/",status_code="200"} 1',
    );
    expect(text).toContain(
      'http_errors_total{method="GET",route="/unmatched",status_code="404"} 1',
    );
    expect(text).toContain("http_request_duration_seconds_bucket");
  });

  it("returns 404 JSON and logs warning for unknown routes", async () => {
    const { handler, logs } = setupApp();
    const res = await handler(
      new Request("http://localhost:8080/does-not-exist"),
    );

    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body).toEqual({ error: "Not Found", path: "/does-not-exist" });
    expect(logs[0].level).toBe("warn");
  });
});

describe("Configuration Loader", () => {
  it("falls back to safe defaults when env vars are missing or invalid", () => {
    const config = loadConfig({ PORT: "not-a-number", LOG_LEVEL: "invalid" });
    expect(config).toEqual({
      port: 8080,
      logLevel: "info",
      environment: "development",
      version: "1.0.0",
    });
  });
});
