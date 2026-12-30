# Devpost submission

Paste the English sections into the [Twilio Voice AI Hackathon](https://twilio.devpost.com/) form. Submissions close **26 January 2027, 02:00 CET** (25 January 2027, 5:00 PM PT on the Devpost schedule).

## Project title

Titanos Voice Agent — Rörkompaniet Demo

## Tagline

A fictional Swedish plumber’s receptionist answers in Swedish, takes the job, and texts a booking link.

## Built with

- Twilio Conversation Relay
- Twilio Programmable Messaging
- Node.js
- TypeScript
- OpenAI API (`gpt-6-luna` by default)
- Cal.com API v2
- Amazon Polly (`Elin-Neural`, Swedish)
- Google speech recognition and Google `en-US-Journey-O` for English

## Track

**Track 1: The Voice AI Agent.** This is an inbound voice agent that does the receptionist’s job: it collects a name, a problem, an address, and an urgency, offers times, and sends an SMS the caller can act on. It is a workflow that starts with a phone call, not a character or NPC.

## Description

### Inspiration

Tradespeople miss calls because they are under a sink, on a roof, or driving between jobs. Calling back later is easy to postpone, and a voicemail rarely collects a usable address and a time the caller can actually do. The interesting part for this hackathon was a voice agent that finishes the job the missed call started: a structured intake, in the caller’s language, with a next step in a text message.

Rörkompaniet Demo AB is fictional. The greeting and the SMS both say so. No plumber is dispatched.

### What it does

A caller reaches a Swedish-speaking receptionist on Twilio Conversation Relay. The agent can switch to English, and the caller can interrupt. It asks for a name, what happened, an address, and how urgent it is. If water is pouring, it adds one practical line: turn off the main valve.

It then offers up to three times. The default is a set of example times, and the SMS link is `https://example.com/rorkompaniet-demo/book`. When `CALCOM_API_KEY`, `CALCOM_USERNAME`, and `CALCOM_EVENT_SLUG` are all set, the times are read from the Cal.com API v2 slots endpoint for that event. A failed request falls back to the example times and says so. `CALCOM_BOOKING_URL` replaces the link in the text. After the caller confirms a time, Twilio Messaging sends the summary. The caller books themselves. This server never creates the booking.

Speech is deterministic. A model extracts what the caller said, and the state machine decides what to say next, so the disclaimer and the offered times stay exact.

### How we built it

The server is a small Node.js and TypeScript process. `POST /twiml` returns `<Connect><ConversationRelay>` with `language="sv-SE"`, Amazon Polly `Elin-Neural`, and Google transcription. English is declared on the same noun so the call can switch to Google `en-US-Journey-O` without a second vendor. ElevenLabs is not in the path.

The WebSocket at `/relay` speaks the Conversation Relay protocol: `setup`, `prompt`, `interrupt`, and `dtmf`. Twilio signatures are checked on the TwiML request and the socket upgrade whenever `TWILIO_AUTH_TOKEN` is set. Production refuses to boot without that token.

OpenAI is used only as an extractor, with a strict JSON schema, when `OPENAI_API_KEY` is set. The default model is `gpt-6-luna`, the low-cost model on OpenAI’s models page (30 December 2026), called with `reasoning_effort` set to `none`. If that call fails, returns nothing, or returns JSON the server cannot use, the same rule-based extractor as the local simulator takes over. Spoken lines always come from the state machine.

`npm run sim` runs the intake in the terminal, including two scripted calls, so the dialogue can be shown before a phone number exists. Unit tests cover the state machine, Cal.com slot parsing, and the SMS text.

`Dockerfile` and `render.yaml` are ready for a later host. This submission did not deploy them and did not buy a Twilio number.

### Challenges

Conversation Relay already owns turn-taking, so the hard part was keeping our own speech in step with `interrupt`. Tokens still queued for a sentence the caller talks over are dropped, and the next final transcript continues the same intake.

Swedish and English had to stay honest about the same facts. The model is not allowed to invent a slot or skip the line that says the company is fictional. Empty calendars, a failed Cal.com request, and a missing API key are three different situations, and the caller hears which one it is.

Webhook signatures have to be checked against the public URL Twilio signed, not the internal host. The demo also had to be showable with no credentials, which is why the simulator and the example-slot provider exist.

### Accomplishments

- A complete Swedish intake that switches to English and survives barge-in.
- Times from a real Cal.com slots API, with a clearly labeled example provider when no key is set.
- An SMS summary that repeats the job and hands the caller a booking link, without the server creating the booking.
- Tests for the state machine, slot parsing, and SMS formatting, plus `npm run sim` for a phone-free demo.
- MIT license at the top of the repository.

### What we learned

Conversation Relay is enough for speech recognition, synthesis, language switching, and interruption. The application code is the policy: what to collect, when to offer a time, and when a text message is allowed.

Keeping the model on extraction, and the sentences in code, made the demo testable and kept the fictional-company disclaimer intact. The default booking link is a documentation URL. If an operator points `CALCOM_BOOKING_URL` at a real calendar, callers who open it can book there, so the copy still says the plumbing company is fictional.

### What’s next

- Attach a Twilio number that can receive the call and send the SMS, and host the server at a public `https` URL.
- Record the video below from a live call once that number exists. Until then, record `npm run sim`.
- Let the caller change a field after it has been collected, and read the SMS outcome back if Twilio rejects the message.
- The company stays fictional in this repository. A real tradesperson would bring their own calendar, their own number, and their own disclaimer.

## Video script

Under three minutes. About two minutes and twenty seconds. Devpost asks for the working call in the first 10–15 seconds, a public YouTube upload, and no copyrighted music. Say on screen that the company is fictional. Use a real call if a Twilio number is already attached. Otherwise run:

```bash
npm run sim -- --script demo/call-sv.txt --now 2026-01-07T07:00:00.000Z
```

| Time | Shot | On screen | Voiceover |
| --- | --- | --- | --- |
| 0:00–0:12 | 1. Cold open on the call | Terminal, greeting already visible: “Hej och välkommen till Rörkompaniet Demo AB…” | “This is Rörkompaniet Demo AB, a fictional plumber. The receptionist just picked up, in Swedish.” |
| 0:12–0:40 | 2. Intake | Lines appear: Anna, a leak under the sink, Storgatan 12 | “It takes the name, what happened, and the address. The caller can interrupt, and the rest of that sentence is dropped.” |
| 0:40–1:05 | 3. Urgency and times | “det är akut”, then three spoken times. With no key they are labeled as examples. | “Pouring water is an emergency, so it says to close the main valve. Then it offers three times. These are examples, because no calendar key is set.” |
| 1:05–1:28 | 4. Confirm and SMS | “Den första.” “Ja tack.” The printed SMS, including `https://example.com/rorkompaniet-demo/book` and “Påhittat företag.” | “It repeats the time and waits for a yes. Only then does the text go out. The link is a placeholder until you set your own. The server does not create the booking.” |
| 1:28–1:50 | 5. English | Second terminal: `demo/call-en.txt`, or type “Can we speak English?” | “The same call continues in English. On a phone, Conversation Relay switches the voice to Google’s English voice.” |
| 1:50–2:20 | 6. How it is wired | README architecture diagram, then the repo root with `LICENSE` visible | “Twilio speaks and sends the SMS. This server tracks the intake. OpenAI only extracts the words. Track 1, The Voice AI Agent. MIT licensed.” |

## På svenska (kort)

**Titel.** Titanos Voice Agent — Rörkompaniet Demo

**En rad.** En påhittad svensk rörmokares receptionist svarar på svenska, tar emot jobbet och skickar en bokningslänk på sms.

**Vad den gör.** Rörkompaniet Demo AB finns inte. Agenten säger det, och sms:et säger det igen. Ingen tekniker skickas ut, och servern skapar ingen bokning.

Den svarar via Twilio Conversation Relay, kan byta till engelska och tål att bli avbruten. Den frågar efter namn, vad som hänt, adress och hur bråttom det är. Vid en akut läcka säger den åt den som ringer att stänga huvudkranen. Sedan erbjuder den upp till tre tider. Utan `CALCOM_API_KEY`, `CALCOM_USERNAME` och `CALCOM_EVENT_SLUG` är tiderna exempel. Med alla tre läses de från Cal.com. Sms-länken är `https://example.com/rorkompaniet-demo/book` tills `CALCOM_BOOKING_URL` sätts. Efter ett ja skickar Twilio ett sms med sammanfattning och länk. Den som ringer bokar själv.

**Spår.** Track 1, The Voice AI Agent. En röstagent som gör receptionistens jobb, inte en spelkaraktär.

**Video.** Under tre minuter. Öppna på samtalet inom de första sekunderna. Säg i bild att företaget är påhittat. Kör `npm run sim` om inget telefonnummer är kopplat ännu.
