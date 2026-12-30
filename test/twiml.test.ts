import assert from "node:assert/strict";
import test from "node:test";
import { buildTwiml, toWebSocketUrl } from "../src/twiml.js";

test("Conversation Relay starts in Swedish and declares an English voice", () => {
  const xml = buildTwiml("wss://demo.example.com/relay");
  assert.match(xml, /<Connect>/);
  assert.match(xml, /<ConversationRelay\b/);
  assert.match(xml, /url="wss:\/\/demo\.example\.com\/relay"/);
  assert.match(xml, /language="sv-SE"/);
  assert.match(xml, /ttsProvider="amazon"/);
  assert.match(xml, /voice="Elin-Neural"/);
  assert.match(xml, /transcriptionProvider="google"/);
  assert.match(xml, /dtmfDetection="true"/);
  assert.match(xml, /interruptible="speech"/);
  assert.match(xml, /<Language code="en-US"/);
  assert.match(xml, /voice="en-US-Journey-O"/);
  assert.doesNotMatch(xml, /elevenlabs/i);
  assert.match(xml, /påhittad rörmokare/);
});

test("escapes the websocket url and rewrites https to wss", () => {
  assert.equal(toWebSocketUrl("https://demo.example.com/ignored?q=1"), "wss://demo.example.com/relay");
  const xml = buildTwiml("wss://demo.example.com/relay?x=1&y=2");
  assert.match(xml, /url="wss:\/\/demo\.example\.com\/relay\?x=1&amp;y=2"/);
});
