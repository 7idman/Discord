import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createWebAuth,
  isHttpsRequest,
  parseCookies,
  resolveRequestBaseUrl,
  sealPayload,
  unsealPayload,
} from "../src/webAuth.js";

test("seals and unseals session tokens while rejecting tampered or expired payloads", () => {
  const key = createHash("sha256").update("unit-test-secret").digest();
  const valid = sealPayload(
    { userId: "123", exp: Date.now() + 60_000 },
    key,
  );
  assert.equal(unsealPayload(valid, key).userId, "123");

  const tampered = `${valid.slice(0, -2)}aa`;
  assert.equal(unsealPayload(tampered, key), null);

  const expired = sealPayload(
    { userId: "123", exp: Date.now() - 1_000 },
    key,
  );
  assert.equal(unsealPayload(expired, key), null);
});

test("creates secure __Host- cookies over HTTPS and exchanges Discord OAuth tokens", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/oauth2/token")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: "discord-access-token" }),
      };
    }
    if (url.endsWith("/users/@me")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "444444444444444444",
          username: "alice",
          global_name: "Alice",
          avatar: "abc",
        }),
      };
    }
    if (url.endsWith("/users/@me/guilds")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            id: "111111111111111111",
            name: "Community A",
            permissions: "32",
            owner: false,
          },
        ],
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const auth = createWebAuth({
    config: {
      discordApplicationId: "999999999999999999",
      discordClientSecret: "secret-123",
      publicBaseUrl: "https://bot.example.com",
      sessionSecret: "my-session-secret-000111222333",
      port: 3000,
    },
    fetchImpl,
  });

  const httpsReq = {
    headers: { "x-forwarded-proto": "https", host: "bot.example.com" },
  };
  assert.equal(isHttpsRequest(httpsReq, "https://bot.example.com"), true);
  assert.equal(
    resolveRequestBaseUrl(httpsReq, { publicBaseUrl: "https://bot.example.com" }),
    "https://bot.example.com",
  );

  const state = auth.createStateCookie("login", httpsReq);
  assert.match(state.cookieHeader, /^__Host-dj_oauth_state=/);
  assert.match(state.cookieHeader, /Secure/);
  assert.match(state.cookieHeader, /HttpOnly/);

  const stateCookieValue = parseCookies(state.cookieHeader.split(";")[0])[
    "__Host-dj_oauth_state"
  ];
  const verified = auth.verifyStateCookie(
    {
      headers: {
        ...httpsReq.headers,
        cookie: `__Host-dj_oauth_state=${encodeURIComponent(stateCookieValue)}`,
      },
    },
    state.rawState,
  );
  assert.equal(verified.kind, "login");

  const authUrl = auth.buildAuthorizeUrl({
    request: httpsReq,
    client: null,
    stateCookieValue: state.rawState,
  });
  assert.match(authUrl, /scope=identify\+guilds/);
  assert.match(
    authUrl,
    /redirect_uri=https%3A%2F%2Fbot\.example\.com%2Fauth%2Fcallback/,
  );

  const tokenData = await auth.exchangeCode({
    code: "oauth-code",
    redirectUri: "https://bot.example.com/auth/callback",
    client: null,
  });
  const profile = await auth.fetchDiscordProfile(tokenData.access_token);
  const { session, cookieHeader } = auth.createSessionCookie(
    { ...profile, accessToken: tokenData.access_token },
    httpsReq,
  );

  assert.match(cookieHeader, /^__Host-dj_session=/);
  const sessionCookieValue = parseCookies(cookieHeader.split(";")[0])[
    "__Host-dj_session"
  ];
  const roundTrip = auth.readSession({
    headers: {
      ...httpsReq.headers,
      cookie: `__Host-dj_session=${encodeURIComponent(sessionCookieValue)}`,
    },
  });
  assert.equal(roundTrip.userId, session.userId);

  const guilds = await auth.fetchUserGuilds(roundTrip);
  assert.equal(guilds.length, 1);
  assert.equal(guilds[0].isManager, true);
});
