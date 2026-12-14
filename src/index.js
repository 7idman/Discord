import "dotenv/config";

import { loadConfig } from "./config.js";
import { createTenantStore } from "./tenantStore.js";
import { createClientManager } from "./clientManager.js";
import { createWebAuth } from "./webAuth.js";
import { startHealthServer } from "./healthServer.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const config = loadConfig();
const store = createTenantStore(config);
const webAuth = createWebAuth({ config });

const state = {
  supabaseReady: false,
  clientsReady: 0,
  lastMemberJoinAt: null,
};

const clientManager = createClientManager({
  store,
  onStatusChange: async (tenantId, status, message) => {
    state.clientsReady = clientManager
      .listStatuses()
      .filter((item) => item.ready).length;
    try {
      await store.setClientStatus(tenantId, status, message);
    } catch (err) {
      console.warn(
        `Failed to persist client status for ${tenantId}:`,
        errorMessage(err),
      );
    }
  },
  onJoinRecorded: (_tenantId, record) => {
    state.lastMemberJoinAt = record.joined_at;
    state.clientsReady = clientManager
      .listStatuses()
      .filter((item) => item.ready).length;
  },
});

if (webAuth.ephemeralSecret) {
  console.warn(
    "SESSION_SECRET is not set; dashboard sessions will reset on restart.",
  );
}

const healthServer = startHealthServer({
  port: config.port,
  state,
  config,
  store,
  webAuth,
  clientManager,
});

async function boot() {
  try {
    await store.verifyConnection();
    state.supabaseReady = true;
    console.info("Supabase connection verified.");
  } catch (err) {
    state.supabaseReady = false;
    console.error("Supabase not ready:", errorMessage(err));
    console.error("Web UI will start, but data operations will fail until fixed.");
  }

  if (state.supabaseReady) {
    try {
      const n = await clientManager.startAllFromStore();
      state.clientsReady = n;
    } catch (err) {
      console.error("Failed starting tenant clients:", errorMessage(err));
    }
  }
}

boot();

process.on("SIGINT", async () => {
  console.info("Shutting down…");
  await clientManager.destroyAll();
  healthServer.close(() => process.exit(0));
});
process.on("SIGTERM", async () => {
  await clientManager.destroyAll();
  healthServer.close(() => process.exit(0));
});
