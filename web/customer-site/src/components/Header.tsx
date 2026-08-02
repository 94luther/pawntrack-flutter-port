import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export function Header() {
  const { user, signOutUser } = useAuth();

  return (
    <header
      style={{
        borderBottom: "1px solid var(--char-600)",
        background: "var(--char-900)",
        position: "sticky",
        top: 0,
        zIndex: 10
      }}
    >
      <div
        className="container"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          height: 64,
          gap: 16
        }}
      >
        <Link to="/" style={{ display: "flex", flexDirection: "column", textDecoration: "none" }}>
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontSize: 20,
              fontWeight: 600,
              color: "var(--ivory)",
              lineHeight: 1.1
            }}
          >
            Last Resort
          </span>
          <span
            className="mono"
            style={{ fontSize: 11, letterSpacing: "0.08em", color: "var(--brass)", textTransform: "uppercase" }}
          >
            Live Auctions
          </span>
        </Link>

        {user && user.phoneNumber ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="mono dim" style={{ fontSize: 13 }}>
              {user.phoneNumber}
            </span>
            <button className="btn btn--ghost btn--small" onClick={() => signOutUser()}>
              Sign out
            </button>
          </div>
        ) : (
          <span className="mono dim" style={{ fontSize: 12 }}>
            Gaborone Main &middot; Tlokweng
          </span>
        )}
      </div>
    </header>
  );
}
