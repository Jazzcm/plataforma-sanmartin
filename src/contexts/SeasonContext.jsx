"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/src/lib/firebase";

const SeasonContext = createContext(null);
const DEFAULT_SEASON = "2026-1";

export function SeasonProvider({ children }) {
  const [seasonId, setSeasonIdState] = useState(DEFAULT_SEASON);
  const [seasons, setSeasons] = useState([]);
  const [ready, setReady] = useState(false);

  function persistSeason(next) {
    setSeasonIdState(next);
    try {
      localStorage.setItem("sm_season", next);
    } catch {}
  }

  useEffect(() => {
    let saved = "";
    try {
      saved = localStorage.getItem("sm_season") || "";
    } catch {}

    const ref = collection(db, "seasons");
    const qy = query(ref, orderBy("seasonId", "desc"));

    const unsub = onSnapshot(
      qy,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));

        setSeasons(list);

        const availableIds = list.map((x) => String(x.seasonId || x.id || "").trim()).filter(Boolean);

        if (availableIds.length === 0) {
          if (saved) {
            setSeasonIdState(saved);
          } else {
            setSeasonIdState(DEFAULT_SEASON);
          }
          setReady(true);
          return;
        }

        if (saved && availableIds.includes(saved)) {
          setSeasonIdState(saved);
        } else if (availableIds.includes(seasonId)) {
          setSeasonIdState(seasonId);
        } else {
          const fallback = availableIds[0] || DEFAULT_SEASON;
          setSeasonIdState(fallback);
          try {
            localStorage.setItem("sm_season", fallback);
          } catch {}
        }

        setReady(true);
      },
      () => {
        // fallback seguro si Firestore falla
        let savedLocal = "";
        try {
          savedLocal = localStorage.getItem("sm_season") || "";
        } catch {}

        setSeasons([]);
        setSeasonIdState(savedLocal || DEFAULT_SEASON);
        setReady(true);
      }
    );

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(
    () => ({
      seasonId,
      seasons,
      ready,
      setSeasonId: persistSeason,
      refreshSeasons: () => {}, // reservado por si luego quieres exponer recarga manual
    }),
    [seasonId, seasons, ready]
  );

  return <SeasonContext.Provider value={value}>{children}</SeasonContext.Provider>;
}

export function useSeason() {
  const ctx = useContext(SeasonContext);
  if (!ctx) throw new Error("useSeason debe usarse dentro de SeasonProvider");
  return ctx;
}