import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { FirebaseError } from "firebase/app";

function friendlySignInError(error: unknown): string {
  if (error instanceof FirebaseError) {
    if (["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(error.code)) {
      return "Incorrect email or password.";
    }
    if (error.code === "auth/too-many-requests") {
      return "Too many attempts. Wait a moment and try again.";
    }
    if (error.code === "auth/invalid-email") {
      return "That doesn't look like a valid email address.";
    }
  }
  return "Sign-in failed. Please try again.";
}

export function LoginPage() {
  const { user, staff, loading, notStaffMessage, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!loading && user && staff) {
    return <Navigate to="/auctions" replace />;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(friendlySignInError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={(e) => void handleSubmit(e)}>
        <div className="login-brand">Last Resort</div>
        <div className="login-sub">Staff Console</div>

        {notStaffMessage && <div className="alert alert-warning">{notStaffMessage}</div>}
        {error && <div className="alert alert-urgent">{error}</div>}

        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button className="btn btn-primary btn-block" type="submit" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
