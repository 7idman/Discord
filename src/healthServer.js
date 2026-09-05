import { createServer } from "node:http";

function sendJson(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(payload);
}

export function startHealthServer({ port, state }) {
  const server = createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { status: "method_not_allowed" });
      return;
    }

    if (request.url === "/health") {
      sendJson(response, 200, {
        status: "ok",
        discordReady: state.discordReady,
        supabaseReady: state.supabaseReady,
        lastMemberJoinAt: state.lastMemberJoinAt,
      });
      return;
    }

    if (request.url === "/ready") {
      const ready = state.discordReady && state.supabaseReady;
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        discordReady: state.discordReady,
        supabaseReady: state.supabaseReady,
      });
      return;
    }

    sendJson(response, 404, { status: "not_found" });
  });

  server.listen(port, "0.0.0.0", () => {
    const address = server.address();
    const boundPort =
      address && typeof address === "object" ? address.port : port;
    console.info(`Health server listening on port ${boundPort}.`);
  });

  return server;
}
