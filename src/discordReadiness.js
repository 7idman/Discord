export function trackDiscordReadiness(client, state) {
  let initialized = false;
  const unavailableShards = new Set();
  state.discordReady = false;

  function markUnavailable(shardId) {
    unavailableShards.add(shardId);
    state.discordReady = false;
  }

  function markAvailable(shardId) {
    unavailableShards.delete(shardId);
    state.discordReady = initialized && unavailableShards.size === 0;
  }

  client.once("ready", () => {
    initialized = true;
    state.discordReady = unavailableShards.size === 0;
  });

  client.on("shardReconnecting", markUnavailable);
  client.on("shardDisconnect", (_event, shardId) => {
    markUnavailable(shardId);
  });
  client.on("shardReady", markAvailable);
  client.on("shardResume", markAvailable);
}
