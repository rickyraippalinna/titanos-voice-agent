import { createInterface } from "node:readline/promises";
import { readFile } from "node:fs/promises";
import { stdin as input, stdout as output } from "node:process";
import "dotenv/config";
import { welcomeGreeting } from "./conversation/copy.js";
import { Receptionist, scriptedUnderstander } from "./conversation/receptionist.js";
import { loadConfig } from "./config.js";
import { createLlmUnderstander } from "./llm.js";
import { formatSms } from "./sms.js";
import { createSlotProvider, type SlotProvider } from "./slots.js";

interface SimOptions {
  llm: boolean;
  script?: string;
  now?: string;
}

function parseArgs(argv: string[]): SimOptions {
  const options: SimOptions = { llm: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--llm") options.llm = true;
    else if (arg === "--script") options.script = argv[++index];
    else if (arg === "--now") options.now = argv[++index];
    else if (arg === "--help") {
      console.log("npm run sim [-- --llm] [--script demo/call-sv.txt] [--now 2026-01-07T07:00:00.000Z]");
      process.exit(0);
    }
  }
  return options;
}

function printSms(
  result: Awaited<ReturnType<Receptionist["takeUtterance"]>>,
  bookingUrl: string,
): void {
  if (!result.effects.some((effect) => effect.type === "send_sms")) return;
  const slot = result.state.slots.find((item) => item.start === result.state.intake.slotStart);
  const body = formatSms({
    language: result.state.language,
    name: result.state.intake.name,
    issue: result.state.intake.issue,
    address: result.state.intake.address,
    urgency: result.state.intake.urgency,
    slotLabel: slot ? (result.state.language === "sv" ? slot.labelSv : slot.labelEn) : undefined,
    bookingUrl,
  });
  console.log("\n--- SMS (printed, not sent) ---");
  console.log(body);
  console.log("---\n");
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const config = loadConfig({ ...process.env, NODE_ENV: "development" });
  const now = () => (options.now ? new Date(options.now) : new Date());
  const slots: SlotProvider = createSlotProvider(
    options.llm
      ? { apiKey: config.calcomApiKey, username: config.calcomUsername, eventSlug: config.calcomEventSlug }
      : {},
  );
  const understand =
    options.llm && config.openAiApiKey
      ? createLlmUnderstander(config.openAiApiKey, config.openAiModel)
      : scriptedUnderstander;
  if (options.llm && !config.openAiApiKey) {
    console.warn("OPENAI_API_KEY is empty. Staying on the scripted extractor.");
  }
  const receptionist = new Receptionist(slots, understand, now);

  console.log(`${welcomeGreeting()}\n`);
  console.log("Commands: /en  /sv  /interrupt  /state  /slots  /reset  /quit\n");

  const lines = options.script
    ? (await readFile(options.script, "utf8")).split(/\r?\n/)
    : undefined;
  const rl = lines
    ? undefined
    : createInterface({ input, output });

  const nextLine = async (): Promise<string | undefined> => {
    if (lines) return lines.shift();
    return rl?.question("Du: ");
  };

  while (true) {
    const line = await nextLine();
    if (line === undefined) break;
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    if (lines) console.log(`Du: ${text}`);
    if (text === "/quit") break;
    if (text === "/reset") {
      receptionist.reset();
      console.log(`\nReceptionist: ${welcomeGreeting()}\n`);
      continue;
    }
    if (text === "/state") {
      console.log(JSON.stringify(receptionist.state, null, 2));
      continue;
    }
    if (text === "/slots") {
      console.log(JSON.stringify(receptionist.state.slots, null, 2));
      continue;
    }
    if (text === "/en" || text === "/sv") {
      const utterance = text === "/en" ? "Can we speak English?" : "Kan vi prata svenska?";
      const result = await receptionist.takeUtterance(utterance);
      console.log(`\nReceptionist: ${result.say}\n`);
      printSms(result, config.bookingUrl);
      continue;
    }
    if (text === "/interrupt") {
      const heard = receptionist.state.heardBeforeInterrupt ?? "Jag har tre tider";
      receptionist.interrupt(heard);
      console.log(`(interrupted after: ${heard})`);
      continue;
    }

    const result = await receptionist.takeUtterance(text);
    console.log(`\nReceptionist: ${result.say}\n`);
    printSms(result, config.bookingUrl);
    if (result.state.phase === "completed" && lines) break;
  }

  rl?.close();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
