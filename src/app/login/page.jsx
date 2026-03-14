"use client";

import React, { useEffect, useState } from "react";
import { signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useRouter } from "next/navigation";
import BrandLogo from "@/src/components/BrandLogo";
import { APP_NAME } from "@/src/lib/constants";

export default function LoginPage() {
  const router = useRouter();
  const { user, profile, loading } = useAuth();

  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!loading && user && profile?.active) {
      router.replace("/inicio");
    }
  }, [loading, user, profile, router]);

  async function onSubmit(e) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), pass);
    } catch {
      setErr("No se pudo iniciar sesión. Revisa tu correo y contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-bay-bg2 flex items-center justify-center p-4">
      <div className="card w-full max-w-md p-6">
        <div className="flex flex-col items-center justify-center gap-2 py-2">
          {/* Logo centrado */}
          <BrandLogo size={96} />
          <div className="text-xl font-extrabold tracking-tight">{APP_NAME}</div>
          <div className="text-sm text-bay-text2">Acceso a plataforma</div>
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <div className="label">Correo</div>
            <input
              className="input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="tu@correo.com"
              required
            />
          </div>

          <div>
            <div className="label">Contraseña</div>
            <input
              className="input"
              type="password"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              placeholder="••••••••"
              required
            />
          </div>

          {err ? (
            <div className="rounded-lg border border-action-danger/30 bg-action-danger/10 p-3 text-sm text-action-danger">
              {err}
            </div>
          ) : null}

          {/* Botón más estrecho y misma altura que inputs */}
          <button
            disabled={busy}
            className="
              btn-primary
              h-[48px]
              px-10
              rounded-xl
              mx-auto
              block
              text-base
              font-semibold
            "
          >
            {busy ? "Entrando..." : "Iniciar sesión"}
          </button>

          
        </form>
      </div>
    </div>
  );
}
