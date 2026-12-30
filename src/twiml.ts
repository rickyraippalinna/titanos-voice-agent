import { welcomeGreeting } from "./conversation/copy.js";

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Conversation Relay TwiML. Swedish is the session language; English is declared so the call can switch. */
export function buildTwiml(relayWebSocketUrl: string): string {
  const url = escapeAttr(relayWebSocketUrl);
  const greeting = escapeAttr(welcomeGreeting());
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay url="${url}" language="sv-SE" ttsProvider="amazon" voice="Elin-Neural" transcriptionProvider="google" speechModel="long" dtmfDetection="true" interruptible="speech" interruptSensitivity="medium" welcomeGreeting="${greeting}" welcomeGreetingInterruptible="speech" hints="Rörkompaniet,läcka,avlopp,diskho,huvudkran,akut,Storgatan" applicationReconnect="true">
      <Language code="sv-SE" ttsProvider="amazon" voice="Elin-Neural" transcriptionProvider="google" speechModel="long" hints="Rörkompaniet,läcka,avlopp,diskho,huvudkran,akut,Storgatan"/>
      <Language code="en-US" ttsProvider="google" voice="en-US-Journey-O" transcriptionProvider="google" speechModel="long" hints="leak,address,emergency,urgent"/>
    </ConversationRelay>
  </Connect>
</Response>
`;
}

export function toWebSocketUrl(publicHttpsUrl: string, path = "/relay"): string {
  const url = new URL(publicHttpsUrl);
  url.protocol = "wss:";
  url.pathname = path;
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}
