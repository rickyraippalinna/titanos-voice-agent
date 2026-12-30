import { COMPANY } from "./company.js";

export function homePage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${COMPANY.name}</title>
  <style>
    :root { color-scheme: light; --ink: #1c2b33; --copper: #8c4a2f; --paper: #f4f0e8; --line: #d9d0c3; }
    body { margin: 0; font-family: "Iowan Old Style", Palatino, Georgia, serif; background: var(--paper); color: var(--ink); }
    main { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem 4rem; }
    p, li { line-height: 1.5; }
    .eyebrow { letter-spacing: 0.08em; text-transform: uppercase; font-family: ui-sans-serif, sans-serif; font-size: 0.75rem; color: var(--copper); }
    h1 { font-weight: 500; font-size: 2.4rem; line-height: 1.1; margin: 0.4rem 0 1rem; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.92em; }
    .card { border: 1px solid var(--line); border-radius: 12px; padding: 1rem 1.1rem; background: white; }
  </style>
</head>
<body>
  <main>
    <p class="eyebrow">Fictional demo · Twilio Conversation Relay</p>
    <h1>${COMPANY.name}</h1>
    <p>A Swedish-speaking voice receptionist for a plumbing company that does not exist. It collects a name, a problem, an address and how urgent it is, offers times, and texts a summary with a booking link. Nobody is dispatched.</p>
    <div class="card">
      <p>Voice webhook: <code>POST /twiml</code></p>
      <p>Media socket: <code>/relay</code></p>
      <p>Health: <code>GET /health</code></p>
    </div>
    <p>Try the call without a phone: <code>npm run sim</code>.</p>
  </main>
</body>
</html>
`;
}
