import readline from "node:readline";

import { db } from "../lib/firebaseAdmin.mjs";
import { normalizePhone } from "../lib/customers.mjs";

// Drives the same Amy handler a real WhatsApp webhook would, without Meta credentials or a
// browser: POSTs to /api/whatsapp/simulate-inbound (mock-mode only, see lib/whatsapp.mjs) and
// reads Amy's replies back out of demoSimulatorOutbox, the same collection whatsapp.mjs writes
// to instead of calling the real Graph API when WHATSAPP_PROVIDER_MODE != cloud_api.

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const BRASS = "\x1b[38;5;178m";
const IVORY = "\x1b[38;5;230m";
const RED = "\x1b[38;5;160m";

const port = Number(process.argv[2] || process.env.PORT || 8810);
const host = process.env.DEMO_API_HOST || "127.0.0.1";
const baseUrl = `http://${host}:${port}`;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (question) => new Promise((resolve) => rl.question(question, resolve));

function wrapText(text, width) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > width) {
      if (line) lines.push(line.trim());
      line = word;
    } else {
      line = `${line} ${word}`.trim();
    }
  }
  if (line) lines.push(line.trim());
  return lines.length ? lines : [""];
}

function printAmyMessage(text) {
  console.log(`${BRASS}${BOLD}Amy${RESET}${DIM} (WhatsApp, ${new Date().toLocaleTimeString()})${RESET}`);
  for (const line of wrapText(text, 64)) {
    console.log(`${BRASS}  | ${IVORY}${line}${RESET}`);
  }
  console.log("");
}

async function sendInbound(phone, text) {
  try {
    const response = await fetch(`${baseUrl}/api/whatsapp/simulate-inbound`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from: phone, text })
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      console.log(`${RED}Backend rejected the message (${response.status}): ${body}${RESET}`);
      return false;
    }
    return true;
  } catch (error) {
    console.log(`${RED}Could not reach ${baseUrl} - is the backend running? (${error.message})${RESET}`);
    return false;
  }
}

async function pollForReplies(phone, seen) {
  const attempts = 10;
  const delayMs = 350;
  let found = false;
  for (let i = 0; i < attempts; i++) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const snap = await db.collection("demoSimulatorOutbox").where("to", "==", phone).get();
    const fresh = snap.docs
      .filter((doc) => !seen.has(doc.id))
      .map((doc) => ({ id: doc.id, ...doc.data() }))
      .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
    for (const message of fresh) {
      seen.add(message.id);
      printAmyMessage(message.text);
      found = true;
    }
  }
  if (!found) {
    console.log(`${DIM}(no reply yet)${RESET}\n`);
  }
}

async function main() {
  console.log(`${BOLD}Last Resort WhatsApp simulator (demo mode)${RESET}`);
  console.log(`${DIM}Talking to ${baseUrl} - demo/mock traffic only, never a real WhatsApp session.${RESET}\n`);

  const rawPhone = await ask("Customer WhatsApp number, Botswana format (e.g. 71 234 567): ");
  const phone = normalizePhone(rawPhone);
  if (!phone) {
    console.log(`${RED}That doesn't look like a usable phone number.${RESET}`);
    rl.close();
    process.exit(1);
  }

  console.log(`\nSimulating inbound WhatsApp messages as ${BOLD}${phone}${RESET}.`);
  console.log(`Try things like: ${DIM}BID 1500 ON LR-A-0001${RESET}, ${DIM}status${RESET}, ${DIM}my bids${RESET}, ${DIM}am i winning${RESET}, ${DIM}stop${RESET}.`);
  console.log(`Type ${BOLD}exit${RESET} to quit.\n`);

  const seen = new Set();
  for (;;) {
    const text = await ask(`${phone} > `);
    const trimmed = text.trim();
    if (!trimmed) continue;
    if (["exit", "quit"].includes(trimmed.toLowerCase())) break;
    const sent = await sendInbound(phone, trimmed);
    if (sent) await pollForReplies(phone, seen);
  }

  rl.close();
  process.exit(0);
}

main().catch((error) => {
  console.error("Simulator crashed:", error);
  process.exit(1);
});
