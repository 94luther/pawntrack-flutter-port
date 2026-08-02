import { RecaptchaVerifier, signInWithPhoneNumber, type ConfirmationResult } from "firebase/auth";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { auth } from "../lib/firebase";

const RECAPTCHA_CONTAINER_ID = "phone-auth-recaptcha";

export function PhoneAuthPanel({ onVerified, onCancel }: { onVerified: () => void; onCancel: () => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"phone" | "code">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmationRef = useRef<ConfirmationResult | null>(null);
  const verifierRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    return () => {
      verifierRef.current?.clear();
    };
  }, []);

  async function submitPhone(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const normalized = normalizeBotswanaNumber(phone);
    if (!normalized) {
      setError("Enter a valid Botswana phone number, e.g. 71 234 567.");
      return;
    }
    setBusy(true);
    try {
      if (!verifierRef.current) {
        verifierRef.current = new RecaptchaVerifier(auth, RECAPTCHA_CONTAINER_ID, { size: "invisible" });
      }
      confirmationRef.current = await signInWithPhoneNumber(auth, normalized, verifierRef.current);
      setStage("code");
    } catch {
      setError("Could not send a verification code. Please check the number and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!confirmationRef.current) {
      setError("Session expired. Request a new code.");
      setStage("phone");
      return;
    }
    setBusy(true);
    try {
      await confirmationRef.current.confirm(code.trim());
      onVerified();
    } catch {
      setError("That code is incorrect or has expired. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <h3 style={{ fontSize: 16, marginBottom: 4 }}>Verify your phone to bid</h3>
        <p className="dim" style={{ fontSize: 13 }}>
          {stage === "phone"
            ? "We will send a one-time code by SMS."
            : `Enter the code sent to ${normalizeBotswanaNumber(phone)}.`}
        </p>
      </div>

      {stage === "phone" ? (
        <form onSubmit={submitPhone} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label className="mono dim" style={{ fontSize: 12 }} htmlFor="phone-input">
            Phone number
          </label>
          <input
            id="phone-input"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="71 234 567"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            disabled={busy}
          />
          {error && <span style={{ color: "var(--urgent)", fontSize: 13 }}>{error}</span>}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="submit" className="btn" disabled={busy || !phone.trim()}>
              {busy ? "Sending..." : "Send code"}
            </button>
            <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={submitCode} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label className="mono dim" style={{ fontSize: 12 }} htmlFor="code-input">
            Verification code
          </label>
          <input
            id="code-input"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={busy}
          />
          {error && <span style={{ color: "var(--urgent)", fontSize: 13 }}>{error}</span>}
          <div style={{ display: "flex", gap: 10 }}>
            <button type="submit" className="btn" disabled={busy || !code.trim()}>
              {busy ? "Verifying..." : "Verify and continue"}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setStage("phone")} disabled={busy}>
              Back
            </button>
          </div>
        </form>
      )}

      <div id={RECAPTCHA_CONTAINER_ID} />
    </div>
  );
}

function normalizeBotswanaNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return /^\+\d{8,15}$/.test(digits) ? digits : null;
  const stripped = digits.replace(/^0+/, "");
  if (!/^\d{7,8}$/.test(stripped)) return null;
  return `+267${stripped}`;
}
