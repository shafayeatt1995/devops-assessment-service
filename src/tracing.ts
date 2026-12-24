import { randomBytes } from "node:crypto";

export interface SpanContext {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
}

export function extractOrCreateSpanContext(request: Request): SpanContext {
  const traceparent = request.headers.get("traceparent");
  if (traceparent) {
    const parts = traceparent.split("-");
    if (
      parts.length === 4 &&
      parts[1].length === 32 &&
      parts[2].length === 16
    ) {
      return {
        traceId: parts[1],
        parentSpanId: parts[2],
        spanId: randomBytes(8).toString("hex"),
      };
    }
  }

  return {
    traceId: randomBytes(16).toString("hex"),
    spanId: randomBytes(8).toString("hex"),
  };
}

export function formatTraceparent(ctx: SpanContext): string {
  return `00-${ctx.traceId}-${ctx.spanId}-01`;
}

export function exportOtlpSpan(params: {
  ctx: SpanContext;
  name: string;
  method: string;
  path: string;
  statusCode: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  serviceName: string;
  serviceVersion: string;
  environment: string;
}): void {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) {
    return;
  }

  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: params.serviceName } },
            {
              key: "service.version",
              value: { stringValue: params.serviceVersion },
            },
            {
              key: "deployment.environment",
              value: { stringValue: params.environment },
            },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "devops-assessment-http" },
            spans: [
              {
                traceId: params.ctx.traceId,
                spanId: params.ctx.spanId,
                ...(params.ctx.parentSpanId
                  ? { parentSpanId: params.ctx.parentSpanId }
                  : {}),
                name: params.name,
                kind: 2, // SPAN_KIND_SERVER
                startTimeUnixNano: params.startTimeUnixNano,
                endTimeUnixNano: params.endTimeUnixNano,
                attributes: [
                  { key: "http.method", value: { stringValue: params.method } },
                  { key: "http.target", value: { stringValue: params.path } },
                  {
                    key: "http.status_code",
                    value: { intValue: String(params.statusCode) },
                  },
                ],
                status: { code: params.statusCode >= 500 ? 2 : 1 },
              },
            ],
          },
        ],
      },
    ],
  };

  void fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {
    // Non-blocking export: never fail user requests if Tempo is unreachable
  });
}
