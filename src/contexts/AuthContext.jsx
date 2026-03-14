"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "@/src/lib/firebase";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [loading, setLoading] = useState(true);
  const [fbUser, setFbUser] = useState(null);
  const [profile, setProfile] = useState(null); // users/{uid}

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFbUser(u || null);

      if (!u) {
        setProfile(null);
        setLoading(false);
        return;
      }

      try {
        const snap = await getDoc(doc(db, "users", u.uid));
        const data = snap.exists() ? snap.data() : null;

        if (!data || data.active !== true) {
          setProfile({ role: "NO_ACCESS", active: false });
        } else {
          setProfile(data);
        }
      } catch {
        setProfile({ role: "NO_ACCESS", active: false });
      } finally {
        setLoading(false);
      }
    });

    return () => unsub();
  }, []);

  const value = useMemo(() => {
    return {
      loading,
      user: fbUser,
      profile,
      role: profile?.role || null,
      active: !!profile?.active,
      logout: async () => signOut(auth),
    };
  }, [loading, fbUser, profile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de AuthProvider");
  return ctx;
}
