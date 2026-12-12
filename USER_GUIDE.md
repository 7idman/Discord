# JoinWatch — User Guide (No Coding Required)

This guide is for someone using an **already deployed** JoinWatch website. You do not need to install Node.js, edit code, or open a terminal to use the dashboard.

> **Before you begin:** ask the person who operates your JoinWatch website for its correct web address and confirmation that the service is configured. Never enter a Discord password, account token, Supabase key, or other secret into the dashboard. Sign in only through the official Discord authorization page.

## 1. Sign in

1. Open the JoinWatch website address provided by the service operator.
2. Select **Continue with Discord**.
3. Discord will show an authorization screen. Check that the page is on the official `discord.com` domain.
4. Review the requested access and approve only if you trust the service operator.
5. You should return to your JoinWatch dashboard.

If sign-in fails, copy the visible error message and send it to the service operator. Do not send them your password or account token.

## 2. Understand the dashboard

The dashboard is organized around these areas:

- **Overview:** service status, recent activity, and your notification destination.
- **Servers:** the servers associated with your workspace and the servers currently available for monitoring.
- **Join Logs:** recorded join events, search, and filters.
- **Settings:** preferences such as whether bot accounts are ignored and whether the destination server is monitored too.

The exact controls shown can vary with the deployed version.

## 3. Choose where alerts should go

1. Open **Overview**.
2. Select the destination server.
3. Select the private text channel where join alerts should appear.
4. Save the destination.
5. Use **Send test alert**, if available, to confirm that the configured destination works.

Choose a private channel visible only to the people who should receive the alerts. Do not use a public channel if the alerts contain member information.

If the server or channel is missing, ask the service operator to check the instance's Discord connection and permissions. Do not try to fix this by sharing an account token.

## 4. Choose servers to monitor

1. Open **Servers**.
2. Review the servers listed as available.
3. Select **Monitor server** for a server that is available to your workspace.
4. Confirm that it appears in your monitored-server list.
5. To stop monitoring a server, use its **Remove** control.

The current service has a per-workspace monitoring limit configured by the operator (the default maximum is 40 servers).

If a server is shown as needing access or cannot be selected, contact the operator. The current runtime has a known mismatch between its self-bot connection and the website's bot-invite wording; the dashboard cannot resolve that mismatch by itself.

## 5. Search join history

1. Open **Join Logs**.
2. Search by username, display name, Discord ID, or server name.
3. Use the available filters to narrow the results, such as all joins, admins, non-admins, or delivery errors.
4. Open the relevant event to review its recorded details.

Join logs may contain personal information. Share screenshots or exports only with people authorized to see them.

## 6. Change your preferences

Open **Settings** to review the available options. Depending on the deployed version, you may be able to:

- Ignore other bot accounts joining.
- Include or exclude the destination server from monitoring.
- Configure a backup administrator notification recipient.

Save changes after editing them.

## 7. Troubleshooting

| Problem | What to do |
| --- | --- |
| Cannot sign in | Retry Discord sign-in. If it continues, send the error text to the operator. |
| Dashboard says the service is offline | Contact the operator; this is a server-side issue. |
| A server is missing | Ask the operator to verify the Discord connection and access. |
| No alert arrives | Check the selected destination and ask the operator to verify channel permissions and delivery logs. |
| Join history is empty | Confirm that monitoring is enabled and ask the operator to check service health. |
| Test alert fails | Send the displayed error to the operator. |

## Your account security

- Never share your Discord password or user token.
- Never paste secrets into a dashboard, chat, support ticket, or screenshot.
- Only authorize an instance operated by someone you trust.
- Revoke the application's access from Discord's Authorized Apps settings if you no longer trust or use the service.
- The current backend uses an archived self-bot library. This is a known architectural risk; the operator should migrate it to Discord's supported bot API before treating it as a production service.
