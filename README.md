# CSAT survey for Text chats closed without a rating

Most customers close a chat without rating it. This sample emails those customers a one-question satisfaction survey and saves their answer on the customer in Text.

When a conversation ends, Text closes the chat's current thread and sends a `chat_deactivated` webhook. A Text chat continues across conversations: when the customer comes back, the same chat gets a new thread. So the service treats each closed thread as one conversation. It waits for a delay, because customers can still rate after the conversation ends, and then checks that thread. If it has no rating and the customer has an email, the service sends an email through [Resend](https://resend.com) with five score links. A link opens a small page with that score selected and an optional comment field. When the customer submits the page, the service saves the answer to three customer properties in Text: **CSAT score**, **CSAT comment** and **CSAT chat ID**.

The sample runs locally. It isn't built for production; see [Limits of this sample](#limits-of-this-sample).

## How it decides who gets a survey

After the delay, a conversation is skipped, and the log says why, when:

| Reason              | Meaning                                                   |
| ------------------- | --------------------------------------------------------- |
| `rated`             | The closed thread has a rating (`rating.score`).          |
| `no_email`          | Text has no email for the chat's customer.                |
| `unsubscribed`      | The customer unsubscribed from these surveys.             |
| `recently_surveyed` | The customer got a survey within `SURVEY_FREQUENCY_DAYS`. |

When Text or Resend refuses a request and retrying won't help, the conversation is dropped and logged as `failed`. Its `error` names the API and the status, for example `/emails: HTTP 403` (the sender may not send to this address, see [step 4](#4-set-up-resend)) or `/agent/action/get_chat: HTTP 403` (the token lacks `chats--all:ro`).

Every other conversation gets one email. A webhook that arrives twice doesn't send a second email: the service queues each thread once, and Resend gets the thread ID as the `Idempotency-Key`. A customer who comes back to the same chat can be surveyed again once `SURVEY_FREQUENCY_DAYS` have passed.

Opening a score link never saves anything, because email security scanners open every link in an email. The score is saved only when the customer submits the page. Each link is signed with an HMAC of the thread ID, score and expiry, so a link with a changed value is rejected.

## Prerequisites

- A [Text](https://www.text.com) account with permission to create personal access tokens, customer properties and webhooks.
- A [Resend](https://resend.com) account and an API key.
- [Docker with Docker Compose v2](https://docs.docker.com/get-started/get-docker/).
- [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/), to give the local service a public HTTPS address for the webhook and the email links.

## Setup

### 1. Create the Text access

In Text, go to **Settings → API access → Personal access tokens** and create a token with these scopes:

- `chats--all:ro` — to read the chat, its rating and the customer's email.
- `customers:rw` — to read and write the CSAT customer properties.

Copy the Base64-encoded value Text shows. It's your `account_id:personal_access_token` and goes in `TEXT_TOKEN_BASE64`.

### 2. Configure the service

```shell
git clone https://github.com/livechat/text-csat-survey-guide.git
cd text-csat-survey-guide
cp .env.example .env
```

Fill in `.env`. Generate `LINK_SECRET` with `openssl rand -hex 32`. `TEXT_WEBHOOK_SECRET` comes from Text when you create the webhook in [step 6](#6-create-the-text-webhook).

Then load the values into your terminal for the command in the next step:

```shell
set -a; . ./.env; set +a
```

### 3. Create the CSAT customer properties

The service writes to three customer properties and checks at startup that they exist with the right type. Create them once:

```shell
for property in '{"name":"CSAT score","type":"number","description":"Score from the CSAT survey email, 1 to 5"}' \
                '{"name":"CSAT comment","type":"text","description":"Comment from the CSAT survey email"}' \
                '{"name":"CSAT chat ID","type":"string","description":"Chat the latest CSAT answer refers to"}'; do
  curl --fail-with-body --request POST 'https://api.text.com/cdp/v1/create_customer_property_definition' \
    --header "Authorization: Basic ${TEXT_TOKEN_BASE64}" \
    --header 'Content-Type: application/json' \
    --data "$property"
  echo
done
```

The properties belong to the customer, not to the chat, so a newer answer replaces the previous one. **CSAT chat ID** tells you which chat the current answer is about.

### 4. Set up Resend

Create an API key in Resend and put it in `RESEND_API_KEY`.

- **For a first test**, set `RESEND_FROM="Support <onboarding@resend.dev>"` (keep the quotes). Resend's test sender only delivers to the email address of your Resend account, so use that address on the test chat.
- **To email real customers**, [verify your domain](https://resend.com/docs/dashboard/domains/introduction) in Resend and send from an address on it.

Keep click and open tracking off for the sending domain (they're off by default). Click tracking rewrites the links, and the survey links must reach the service unchanged.

### 5. Give the service a public address

Text and your customers' email clients need to reach the service over HTTPS. For local testing, start a [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) in a separate terminal and keep it running:

```shell
cloudflared tunnel --url http://localhost:8080
```

If you change `HOST_PORT`, use that port here and in the health check below.

Set `PUBLIC_URL` in `.env` to the `https://<random-name>.trycloudflare.com` address it prints, without a trailing slash. A Quick Tunnel's address changes every time it starts, and links in emails you've already sent stop working when it does.

### 6. Create the Text webhook

In Text, go to **Settings → API access → Webhooks** and select **Create webhook**:

- **Webhook trigger:** `chat_deactivated`.
- **Webhook URL:** your `PUBLIC_URL` followed by `/webhooks/text`, for example `https://<random-name>.trycloudflare.com/webhooks/text`.
- **Webhook description:** optional, for example `CSAT survey`.

Select **Create webhook**. Text shows the webhook's **secret key** once: copy it into `TEXT_WEBHOOK_SECRET` in `.env`. The service accepts only webhooks that carry this key.

If the tunnel address changes, update `PUBLIC_URL`, delete the webhook (**…** → **Delete**), create it again with the new URL, put the new secret key in `.env`, and restart the service with `docker compose up -d`.

## Run

Start with a dry run. Set `DRY_RUN=true` in `.env`, then:

```shell
docker compose up -d --build --wait   # returns once the service is healthy
curl --fail --include http://localhost:8080/healthz   # HTTP 204
docker compose logs --follow csat-survey
```

If `--wait` fails, `docker compose logs csat-survey` shows why, usually a `startup_failed` line naming the setting to fix.

Close a chat in Text without rating it. After `SURVEY_DELAY`, the log shows either `would_survey` or `skipped` with a reason. A dry run sends no email and writes nothing to Text. If a survey email from an earlier live run is answered during a dry run, the page says nothing was saved.

When the dry run looks right, set `DRY_RUN=false` and restart with `docker compose up -d`. Close another chat without rating it: after the delay you get the survey email. Choose a score, submit the page, and open the customer in Text. **CSAT score**, **CSAT comment** and **CSAT chat ID** show the answer.

For a quicker test, set `SURVEY_DELAY=1m`.

If closing a chat logs nothing, check that the chat has ended, and that the webhook in **Settings → API access → Webhooks** points at your current tunnel address. The customer's email comes from the chat, for example a pre-chat form that asks for it; without one, the conversation is skipped with `no_email`. While `RESEND_FROM` uses `onboarding@resend.dev`, any other address is logged as `failed` with `/emails: HTTP 403`, so use your Resend account's email on the test chat.

Stop the service with `docker compose down`. Its state stays in the `csat-data` volume; `docker compose down --volumes` deletes it.

### What gets logged

The service writes one JSON line per event:

| Message            | When                                                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listening`        | The service started.                                                                                                                                                                          |
| `webhook_rejected` | A webhook was refused; `status` `401` means `TEXT_WEBHOOK_SECRET` isn't the webhook's secret key.                                                                                             |
| `queued`           | A closed conversation was received; it's checked after `SURVEY_DELAY`.                                                                                                                        |
| `skipped`          | The conversation gets no survey; `reason` says why (see the table above).                                                                                                                     |
| `would_survey`     | Dry run: this conversation would get a survey.                                                                                                                                                |
| `surveyed`         | The survey email was sent.                                                                                                                                                                    |
| `retrying`         | Text or Resend had a temporary error; the conversation is retried on the next check. An `error` ending in `HTTP 401` means the Text token or the Resend key is wrong: fix `.env` and restart. |
| `failed`           | Text or Resend refused the request and retrying won't help; the conversation is dropped. `error` names the API and the status.                                                                |
| `saved`            | A customer submitted a score, and it was saved to Text.                                                                                                                                       |
| `save_failed`      | Saving the score to Text failed; the customer is asked to try again.                                                                                                                          |
| `unsubscribed`     | A customer unsubscribed.                                                                                                                                                                      |
| `startup_failed`   | A setting is missing or invalid, or a CSAT property doesn't exist.                                                                                                                            |
| `check_failed`     | A queue check failed unexpectedly; the next check runs as usual.                                                                                                                              |
| `request_failed`   | A request to the service failed unexpectedly and got HTTP `500`.                                                                                                                              |

Logs carry chat, thread and customer IDs, but never emails, tokens or comments.

## Configuration

| Variable                | Required | Default                            | Description                                                                                                         |
| ----------------------- | -------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `TEXT_TOKEN_BASE64`     | Yes      | —                                  | Base64-encoded `account_id:personal_access_token` from Text.                                                        |
| `TEXT_WEBHOOK_SECRET`   | Yes      | —                                  | The webhook's secret key, shown once when you create the webhook in Text. Requests with another key get HTTP `401`. |
| `RESEND_API_KEY`        | Yes      | —                                  | Resend API key.                                                                                                     |
| `RESEND_FROM`           | Yes      | —                                  | Sender, for example `Support <support@example.com>`.                                                                |
| `LINK_SECRET`           | Yes      | —                                  | Signs the survey links. At least 32 characters. Changing it invalidates links already sent.                         |
| `PUBLIC_URL`            | Yes      | —                                  | Public HTTPS address of the service, used in the email links.                                                       |
| `SURVEY_DELAY`          | No       | `30m`                              | Wait after a conversation ends before checking for a rating. Use `s`, `m` or `h`.                                   |
| `SURVEY_FREQUENCY_DAYS` | No       | `30`                               | Don't survey the same customer again within this many days. `0` turns the limit off.                                |
| `LINK_TTL_DAYS`         | No       | `30`                               | How long the links in a survey email stay valid. At least `1`.                                                      |
| `DRY_RUN`               | No       | `false`                            | `true` logs which conversations would be surveyed, sends no email and writes nothing to Text.                       |
| `HOST_PORT`             | No       | `8080`                             | Port Docker Compose binds on your machine.                                                                          |
| `PORT`                  | No       | `8080`                             | Port the service listens on inside the container. Docker Compose sets it.                                           |
| `STATE_FILE`            | No       | `/data/state.json`                 | Where the service keeps queued conversations, sent surveys and unsubscribes.                                        |
| `TEXT_API_URL`          | No       | `https://api.livechatinc.com/v3.6` | Agent Chat API base URL.                                                                                            |
| `TEXT_CDP_URL`          | No       | `https://api.text.com/cdp`         | Customer Data Platform API base URL.                                                                                |
| `RESEND_API_URL`        | No       | `https://api.resend.com`           | Resend API base URL.                                                                                                |

The three API URL variables exist so the tests can use local mock servers. Leave them unset. Keep `.env` private: it holds your Text token and Resend key, and Git and the Docker build ignore it.

## Limits of this sample

- **State is one JSON file**, written by one process. Queued conversations, sent surveys and unsubscribes live there. A production service needs a database and a job queue, and more than one instance would need shared state.
- **The state file keeps customer emails with no expiry.** Each sent survey stores the customer's email, so the unsubscribe link keeps working, and the unsubscribe list stores emails. Nothing is deleted automatically: protect the file and delete old entries according to your data retention rules.
- **Retries are simple.** A temporary error is retried on the next queue check, every 15 seconds, without backoff, and a permanent error drops the conversation.
- **The CSAT properties hold the latest answer only.** Store answers elsewhere if you need a history per chat.
- **Survey scores don't appear in Text's rating reports.** Text's own rating is thumbs up or down and is set by the customer, so the survey uses separate properties.
- **Consent is your responsibility.** The customer's email and the thread ID go to Resend to deliver the email, and the score, comment and chat ID are saved in Text. Check whether you need consent or another lawful basis to send these emails where your customers are. This isn't legal advice. Every email has an unsubscribe link and a one-click `List-Unsubscribe` header.
- **Resend limits.** The free plan sends up to 100 emails a day. Check [Resend's pricing](https://resend.com/pricing) for current limits.

## Development

Requires Node.js 24.2 or later, which runs the TypeScript sources directly. There are no runtime dependencies; TypeScript is used only for type checking.

```shell
npm ci
npm test            # unit tests and an end-to-end test against local mock servers
npm run typecheck
```

To run the service without Docker, set `STATE_FILE=./data/state.json` in `.env` and run `npm start`, which loads `.env`.

The code follows the flow:

| File                        | What it does                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `src/main.ts`               | Starts the service: routes requests and checks the queue every 15 seconds.              |
| `src/webhook.ts`            | Receives the `chat_deactivated` webhook and queues the conversation.                    |
| `src/survey.ts`             | After the delay, checks each queued conversation and sends the survey, or logs why not. |
| `src/email.ts`              | Builds the survey email and sends it through Resend.                                    |
| `src/links.ts`              | Signs and checks the score and unsubscribe links.                                       |
| `src/rating.ts`             | Shows the rating page, and saves the submitted answer to Text.                          |
| `src/unsubscribe.ts`        | Handles the unsubscribe link.                                                           |
| `src/text-api.ts`           | Calls the Text APIs: `get_chat` and the customer properties.                            |
| `src/pages.ts`              | The HTML pages.                                                                         |
| `src/state.ts`              | The JSON state file.                                                                    |
| `src/config.ts`             | Reads the settings from `.env`.                                                         |
| `src/app.ts`, `src/http.ts` | Shared types and small HTTP helpers.                                                    |

## License

Licensed under the [MIT License](LICENCE.md).
