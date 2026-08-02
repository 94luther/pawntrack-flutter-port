import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut
} from "firebase/auth";
import type { User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import type { StaffRole } from "../lib/types";

const VALID_ROLES: StaffRole[] = ["owner", "manager", "staff", "viewer"];

export interface StaffProfile {
  uid: string;
  email: string | null;
  role: StaffRole;
}

interface AuthContextValue {
  user: User | null;
  staff: StaffProfile | null;
  loading: boolean;
  notStaffMessage: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [staff, setStaff] = useState<StaffProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [notStaffMessage, setNotStaffMessage] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setLoading(true);
      if (!firebaseUser) {
        setUser(null);
        setStaff(null);
        setLoading(false);
        return;
      }

      try {
        const snap = await getDoc(doc(db, "staffUsers", firebaseUser.uid));
        const role = snap.exists() ? (snap.data().role as string) : null;
        if (!role || !VALID_ROLES.includes(role as StaffRole)) {
          setNotStaffMessage("This account is not registered as staff. Contact an owner or manager to be added to staffUsers.");
          await firebaseSignOut(auth);
          setUser(null);
          setStaff(null);
          setLoading(false);
          return;
        }
        setUser(firebaseUser);
        setStaff({ uid: firebaseUser.uid, email: firebaseUser.email, role: role as StaffRole });
      } catch {
        setNotStaffMessage("This account is not registered as staff. Contact an owner or manager to be added to staffUsers.");
        await firebaseSignOut(auth);
        setUser(null);
        setStaff(null);
      } finally {
        setLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      staff,
      loading,
      notStaffMessage,
      async signIn(email: string, password: string) {
        setNotStaffMessage(null);
        await signInWithEmailAndPassword(auth, email, password);
      },
      async signOut() {
        await firebaseSignOut(auth);
      }
    }),
    [user, staff, loading, notStaffMessage]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider.");
  return ctx;
}

export function canWrite(role: StaffRole | undefined): boolean {
  return role === "owner" || role === "manager" || role === "staff";
}

export function canManage(role: StaffRole | undefined): boolean {
  return role === "owner" || role === "manager";
}

export function canOwn(role: StaffRole | undefined): boolean {
  return role === "owner";
}
