import { Events } from "discord.js";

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

  client.once(Events.ClientReady, () => {
    initialized = true;
    state.discordReady = unavailableShards.size === 0;
  });

  client.on(Events.ShardReconnecting, markUnavailable);
  client.on(Events.ShardDisconnect, (_event, shardId) => {
    markUnavailable(shardId);
  });
  client.on(Events.ShardReady, markAvailable);
  client.on(Events.ShardResume, markAvailable);
}
