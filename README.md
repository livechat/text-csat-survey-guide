# CSAT survey for Text chats closed without a rating

Emails customers who ended a chat without rating it a one-question satisfaction survey through Resend, and saves their answer to the customer in Text.

See the [full setup guide](https://www.text.com/docs/guides/collect-csat-with-resend).

## Quickstart

Requires Docker with Docker Compose v2, `cloudflared`, a Resend API key, and a Text personal access token with the `chats--all:ro` and `customers:rw` scopes.

Follow the setup guide above to create the CSAT customer properties, both credentials, the tunnel, and the Text webhook.

```shell
git clone https://github.com/livechat/text-csat-survey-guide.git
cd text-csat-survey-guide
cp .env.example .env    # set the required variables below, and DRY_RUN=true for a first run

docker compose up -d --build --wait
curl --fail --include http://localhost:8080/healthz    # HTTP 204
docker compose logs --follow csat-survey
```

Close a chat in Text without rating it. After `SURVEY_DELAY`, the dry run logs `would_survey` and sends no email. To send real survey emails, set `DRY_RUN=false` in `.env` and restart the service with `docker compose up -d`.

**Resend's test sender, `onboarding@resend.dev`, delivers only to your Resend account's email.** To email real customers, send from a verified domain.

```shell
docker compose down              # stop, keep data
docker compose down --volumes    # stop, delete the queue, sent surveys, and unsubscribes
```

## Configuration

| Variable              | Required | Description                                                                                                         |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `TEXT_TOKEN_BASE64`   | Yes      | Base64-encoded `account_id:personal_access_token` from Text.                                                        |
| `TEXT_WEBHOOK_SECRET` | Yes      | The webhook's secret key, shown once when you create the webhook in Text. Requests with another key get HTTP `401`. |
| `RESEND_API_KEY`      | Yes      | Resend API key.                                                                                                     |
| `RESEND_FROM`         | Yes      | Sender, for example `Support <support@example.com>`.                                                                |
| `LINK_SECRET`         | Yes      | Signs the survey links. At least 32 characters. Changing it invalidates links already sent.                         |
| `PUBLIC_URL`          | Yes      | Public HTTPS address of the service, used in the email links.                                                       |

`.env.example` lists the optional settings with their defaults, such as `SURVEY_DELAY` and `SURVEY_FREQUENCY_DAYS`. Leave the API URL settings at the end unset: they exist so the tests can use local mock servers.

Keep `.env` private because it holds your Text token and Resend key. Git and the Docker build ignore it.

## Development

Requires Node.js 24.2 or later, which runs the TypeScript sources directly. There are no runtime dependencies. The tests use local mock servers and need no credentials.

```shell
npm ci
npm test
npm run typecheck
```

To run the service without Docker, set `STATE_FILE=./data/state.json` in `.env` and run `npm start`.

## License

Licensed under the [MIT License](LICENCE.md).

---

See the full [Text documentation reference](https://www.text.com/docs).
