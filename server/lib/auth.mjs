import { auth, db } from "./firebaseAdmin.mjs";

// Every admin-facing route must call requireStaff() (or requireRole()) before touching data.
// Previously the bridge API had no authentication at all — any client could POST to it. This
// module is what closes that gap for every new route added for the auction system, and should
// be adopted for the pre-existing routes over time (tracked in docs/SECURITY.md).

const STAFF_ROLES = ["owner", "manager", "staff", "viewer"];
const WRITE_ROLES = ["owner", "manager", "staff"];
const MANAGER_ROLES = ["owner", "manager"];

export class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function bearerToken(req) {
  const header = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

/**
 * Verifies the Firebase ID token on the request and loads the caller's staffUsers role.
 * Throws AuthError(401) if there is no valid token, AuthError(403) if the account has no
 * staff role record, or if `minRoles` is given and the role isn't in it.
 */
export async function requireStaff(req, minRoles = STAFF_ROLES) {
  const token = bearerToken(req);
  if (!token) throw new AuthError(401, "Missing bearer token.");

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    throw new AuthError(401, "Invalid or expired session. Please sign in again.");
  }

  const staffDoc = await db.collection("staffUsers").doc(decoded.uid).get();
  const role = staffDoc.exists ? staffDoc.data().role : null;
  if (!role || !STAFF_ROLES.includes(role)) {
    throw new AuthError(403, "This account is not registered as staff.");
  }
  if (!minRoles.includes(role)) {
    throw new AuthError(403, `This action requires one of: ${minRoles.join(", ")}.`);
  }

  return { uid: decoded.uid, email: decoded.email || null, role };
}

export const requireWriteStaff = (req) => requireStaff(req, WRITE_ROLES);
export const requireManager = (req) => requireStaff(req, MANAGER_ROLES);
export const requireOwner = (req) => requireStaff(req, ["owner"]);

/**
 * Verifies a Firebase Auth ID token from a customer session (Phone Auth on the public website)
 * and returns their verified E.164 phone number. This is deliberately a different check from
 * requireStaff() — a customer token has no staffUsers role and must never pass admin routes.
 */
export async function requireCustomerPhone(req) {
  const token = bearerToken(req);
  if (!token) throw new AuthError(401, "Sign in with your phone number to bid.");
  let decoded;
  try {
    decoded = await auth.verifyIdToken(token, true);
  } catch {
    throw new AuthError(401, "Invalid or expired session. Please verify your phone number again.");
  }
  if (!decoded.phone_number) {
    throw new AuthError(401, "This session has no verified phone number.");
  }
  return { uid: decoded.uid, phoneNumber: decoded.phone_number };
}

/**
 * Shared secret used to authenticate the internal Cloud Scheduler sweep endpoint and any other
 * server-to-server call that isn't a staff user. Never accept this from a browser context.
 */
export function requireInternalSecret(req) {
  const provided = req.headers["x-internal-secret"];
  const expected = process.env.INTERNAL_SWEEP_SECRET;
  if (!expected) throw new AuthError(500, "INTERNAL_SWEEP_SECRET is not configured.");
  if (!provided || provided !== expected) throw new AuthError(401, "Invalid internal secret.");
}
