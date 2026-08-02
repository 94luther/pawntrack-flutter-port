import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, staff, loading } = useAuth();

  if (loading) {
    return <div className="full-screen-status">Loading…</div>;
  }
  if (!user || !staff) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}
