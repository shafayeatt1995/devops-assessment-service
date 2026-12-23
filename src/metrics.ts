import {
  Counter,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";

export interface AppMetrics {
  registry: Registry;
  httpRequestsTotal: Counter<"method" | "route" | "status_code">;
  httpErrorsTotal: Counter<"method" | "route" | "status_code">;
  httpRequestDurationSeconds: Histogram<"method" | "route" | "status_code">;
}

export function createMetrics(collectDefaults = true): AppMetrics {
  const registry = new Registry();

  if (collectDefaults) {
    collectDefaultMetrics({ register: registry });
  }

  const httpRequestsTotal = new Counter({
    name: "http_requests_total",
    help: "Total number of HTTP requests",
    labelNames: ["method", "route", "status_code"],
    registers: [registry],
  });

  const httpErrorsTotal = new Counter({
    name: "http_errors_total",
    help: "Total number of HTTP error responses (4xx and 5xx)",
    labelNames: ["method", "route", "status_code"],
    registers: [registry],
  });

  const httpRequestDurationSeconds = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request latency in seconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpErrorsTotal,
    httpRequestDurationSeconds,
  };
}
