import { cleanForJson } from "./firebaseAdmin.mjs";

// Returns `true` (not the request handler's job to know this, but it makes every
// `return sendJson(...)` call site in the route dispatchers correctly signal "handled").
export function sendJson(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type, authorization"
  });
  res.end(JSON.stringify(cleanForJson(payload)));
  return true;
}

/** Reads the raw request body as a Buffer — required for WhatsApp webhook signature checks. */
export function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Invalid JSON body.");
  }
}

export function queryParams(url) {
  return Object.fromEntries(url.searchParams.entries());
}
