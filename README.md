# Rörkompaniet Demo AB

A small Swedish voice receptionist for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 1, **The Voice AI Agent**. Devpost closes submissions on **25 January 2027, 5:00 PM PT**, which is **26 January 2027, 02:00 CET**.

The company is fictional. The agent tells the caller that, and the text message says it again. No plumber is dispatched, and this server never creates a calendar booking.

Tradespeople miss calls because they are under a sink, on a roof, or driving between jobs. Calling back later is easy to postpone, and a voicemail rarely collects a usable address and a time the caller can actually do. This demo answers in Swedish, can switch to English, lets the caller interrupt, and finishes with a text the caller can act on.

## What the call does

1. Twilio fetches `POST /twiml` and connects [Conversation Relay](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) to `wss://<host>/relay` with `language="sv-SE"` and `dtmfDetection="true"` (so callers can either speak or press `1`, `2`, or `3` to pick a time).
2. Speech-to-text and text-to-speech stay inside Conversation Relay. Swedish uses Amazon Polly `Elin-Neural`. English, declared up front so the call can switch, uses Google `en-US-Journey-O`. Transcription is Google. ElevenLabs is not used.
3. The receptionist asks for a name, what happened, an address, and how urgent it is. Emergency calls get one practical line: turn off the main valve if water is pouring.
4. It offers up to three times. Those are example times unless `CALCOM_API_KEY`, `CALCOM_USERNAME`, and `CALCOM_EVENT_SLUG` are all set. Then the times are read from the Cal.com API v2 slots endpoint with a 4-second timeout. A failed or timed-out request falls back to the example times and says so.
5. After a yes, Twilio Messaging sends an SMS summary and the booking link. The caller books themselves. The default link is `https://example.com/rorkompaniet-demo/book`, a documentation address. Set `CALCOM_BOOKING_URL` to your own page. This server never creates the booking.

The spoken policy is deterministic, so the demo cannot skip the disclaimer or invent a time. When `OPENAI_API_KEY` is set, `gpt-6-luna` (or `OPENAI_MODEL`) extracts what the caller said with a 5-second timeout and no SDK retries. The request sets `reasoning_effort` to `none`. If that call fails, times out, returns nothing, or returns JSON the server cannot use, the same rule-based extractor as the simulator takes the turn.

Barge-in is `interruptible="speech"`. An `interrupt` frame drops any tokens still queued for the reply the caller talked over and cancels any uncommitted turn still awaiting extraction. Consecutive final transcripts are serialized per call so split utterances and reconnect replays do not drop earlier fields.

## Architecture

```mermaid
sequenceDiagram
  participant Caller
  participant Twilio
  participant App as This server
  participant Model as OpenAI
  participant Cal as Cal.com

  Caller->>Twilio: Inbound call
  Twilio->>App: POST /twiml
  App-->>Twilio: ConversationRelay language sv-SE
  Twilio->>App: WebSocket /relay setup
  Note over Twilio,Caller: Amazon Elin-Neural speaks the Swedish greeting
  Twilio->>App: prompt (final transcript)
  App->>Model: Extract fields, if OPENAI_API_KEY is set
  App->>Cal: GET /v2/slots, if CALCOM_API_KEY is set
  App-->>Twilio: language switch and text tokens
  Twilio-->>Caller: Swedish or English speech
  App->>Twilio: SMS summary plus booking link
```

`/twiml` and the WebSocket upgrade are checked with `X-Twilio-Signature` whenever `TWILIO_AUTH_TOKEN` is set. Production refuses to boot without that token. Sessions live in memory, keyed by Conversation Relay `sessionId`, and are reused when `applicationReconnect` delivers a new socket.

The shape follows Twilio's Conversation Relay WebSocket protocol. Twilio's MIT-licensed [`twilio-agent-connect`](https://github.com/twilio/twilio-agent-connect-typescript) can host the same socket in relay-only mode; that package also expects an API key and secret, so this demo keeps the smaller server and the environment list below.

## Run the simulator

No phone, no Twilio account, and no API key.

```bash
npm install
npm run sim
```

You type what the caller says. The greeting matches the TwiML `welcomeGreeting`. SMS is printed, not sent.

```text
/en          switch to English
/sv          switch back to Swedish
/interrupt   mark the previous line as barged-in
/state       print the intake
/slots       print the offered times
/reset       start over
/quit        leave
```

Two scripted calls, frozen to the morning of 7 January 2026 so the example times stay put:

```bash
npm run sim -- --script demo/call-sv.txt --now 2026-01-07T07:00:00.000Z
npm run sim -- --script demo/call-en.txt --now 2026-01-07T07:00:00.000Z
```

Add `--llm` to extract with OpenAI. The simulator still prints the SMS locally and does not call Twilio.

Checks:

```bash
npm test
npm run lint
npm run typecheck
```

## Configure a real call

Copy `.env.example` to `.env`. Values are names only in the example. Do not commit `.env`.

| Variable | Required | Role |
| --- | --- | --- |
| `TWILIO_ACCOUNT_SID` | for live SMS | Account sid |
| `TWILIO_AUTH_TOKEN` | for live calls | Webhook signature and SMS |
| `TWILIO_PHONE_NUMBER` | for SMS | E.164 sender, the same number people call |
| `OPENAI_API_KEY` | no | Turns on model extraction. Empty means the scripted extractor |
| `OPENAI_MODEL` | no | Defaults to `gpt-6-luna` |
| `CALCOM_API_KEY` | no | Cal.com v2 slots. Empty means example times |
| `CALCOM_USERNAME` | no | Cal.com username. Empty keeps example times even if a key is set |
| `CALCOM_EVENT_SLUG` | no | Cal.com event slug. Empty keeps example times |
| `CALCOM_BOOKING_URL` | no | Link in the SMS. Empty uses `https://example.com/rorkompaniet-demo/book` |
| `PUBLIC_URL` | for live calls | Public `https` origin Twilio can reach, no path |

```bash
npm run dev
```

The process listens on `0.0.0.0:$PORT` (`3000` if `PORT` is unset). Point a tunnel at it and set `PUBLIC_URL` to that `https` origin. Twilio must call `POST {PUBLIC_URL}/twiml`. The signature is computed for that exact URL.

`Dockerfile` and `render.yaml` are for later hosting. Nothing in this repo has been deployed. Syncing the Blueprint creates a **paid** Render starter service in Frankfurt and does not auto-deploy. Free Render web services sleep, which drops a live call, so read the plan before you apply it. Render injects `PORT`; the image does not pin it.

## Cost

Prices move. Check them before a public number is attached.

- [Twilio Voice](https://www.twilio.com/en-us/pricing) bills the inbound minute. [Conversation Relay](https://www.twilio.com/docs/voice/conversationrelay) adds the speech recognition and synthesis on that call. This demo does not add an ElevenLabs bill.
- SMS is billed per segment. The summary is Swedish or English prose with å, ä and ö, so Twilio uses Unicode segments of 70 characters. The sample text is several segments, not one.
- OpenAI is billed per token. On 30 December 2026 the [models page](https://developers.openai.com/api/docs/models) listed `gpt-6-luna` as the low-cost flagship for high-volume work, at $0.10 per million input tokens and $0.50 per million output tokens, with Chat Completions and structured outputs. The [model page](https://developers.openai.com/api/docs/models/gpt-6-luna) says its default reasoning effort is medium, and Chat Completions rejects `temperature` unless effort is `none`. This demo sends `reasoning_effort: "none"` so the extraction stays on that token price. A short intake is a few small requests. Set `OPENAI_MODEL` if you want a different model.
- Cal.com is only read, and only when the key, username, and event slug are all set. Render, if you later sync `render.yaml`, bills the starter instance. This copy of the repo has not created that service.

## Two-minute demo

Record the simulator if a Twilio number is not attached yet. Say on screen that the company is fictional.

Devpost asks for a public YouTube video under three minutes and tells you to show a working call in the first 10–15 seconds. This cut is two minutes. Use a real call if the number is already attached. The simulator is the stand-in until then.

| Time | Picture | What you say |
| --- | --- | --- |
| 0:00 | `npm run sim -- --script demo/call-sv.txt --now 2026-01-07T07:00:00.000Z`, already at the greeting | This is Rörkompaniet Demo AB, a fictional plumber. The receptionist is taking a leak under a sink, in Swedish. |
| 0:35 | Anna gives the address, then "det är akut" | It collects the address and treats pouring water as an emergency. The times on screen are examples, because no calendar key is set. |
| 1:05 | "Den första", then "Ja tack", then the printed SMS | It repeats the chosen time and only then sends the summary. The booking link is in the text. The server does not create the booking. |
| 1:25 | Type `Can we speak English?` or run `demo/call-en.txt` | Same intake in English. On a phone, talk over the agent: Conversation Relay sends `interrupt` and the rest of that sentence is dropped. |
| 1:45 | README diagram, then the Devpost form | Twilio speaks. This server tracks the call. OpenAI extracts. Track 1, The Voice AI Agent. Submissions close 26 January 2027, 02:00 CET. |

## Before submitting on Devpost

This repository is public and MIT licensed. Remaining steps before putting it in front of judges:

1. Create the Twilio account yourself. Accept the Conversation Relay predictive-AI terms under Voice privacy settings. Buy a number that can receive calls and send SMS. This project did not buy a number or create an account.
2. Fill the environment variables above. Set `PUBLIC_URL` to the `https` origin you host.
3. Host it yourself (`Dockerfile` or `render.yaml`). This project did not deploy it.
4. Set the number's voice webhook to `POST https://<PUBLIC_URL>/twiml`.
5. Optional: set `CALCOM_USERNAME`, `CALCOM_EVENT_SLUG`, `CALCOM_API_KEY`, and `CALCOM_BOOKING_URL` to your own event. Leave them empty to keep the example times and the example.com link.
6. Record the demo video (under 3 minutes, uploaded publicly on YouTube) and submit [Track 1 on Devpost](https://twilio.devpost.com/) with the text description, this repo URL, the video link, and the phone number judges can call. Deadline **26 January 2027, 02:00 CET** (25 January 2027, 5:00 PM PT on the Devpost schedule).

## På svenska

Rörkompaniet Demo AB finns inte. Ingen tekniker skickas ut, och servern bokar inget besök.

Receptionisten svarar på svenska, kan byta till engelska och tål att bli avbruten. Den frågar efter namn, vad som hänt, adress och hur bråttom det är, föreslår tider och skickar ett sms med länk till bokningen. Utan `CALCOM_API_KEY`, `CALCOM_USERNAME` och `CALCOM_EVENT_SLUG` är tiderna exempel, och länken är `https://example.com/rorkompaniet-demo/book`. Med alla tre läses lediga tider från Cal.com. Sätt `CALCOM_BOOKING_URL` till din egen sida.

```bash
npm install
npm run sim
```

## License

MIT. See [LICENSE](LICENSE).
