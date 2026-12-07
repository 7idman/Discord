import "dotenv/config";

const applicationId = process.env.DISCORD_APPLICATION_ID?.trim();

if (!applicationId || !/^\d{17,20}$/.test(applicationId)) {
  console.error(
    "Set DISCORD_APPLICATION_ID in .env to the numeric Application ID from the Discord Developer Portal.",
  );
  process.exit(1);
}

const url = new URL("https://discord.com/oauth2/authorize");
url.searchParams.set("client_id", applicationId);
url.searchParams.set("permissions", "19456");
url.searchParams.set("scope", "bot applications.commands");

console.info(url.toString());
