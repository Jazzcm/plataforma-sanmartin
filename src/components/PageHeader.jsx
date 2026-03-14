"use client";

import { useSeason } from "@/src/contexts/SeasonContext";

export default function PageHeader({
  title,
  subtitle,
  rightActions,
  showExcel = true,
  onExcel,
}) {
  const { seasonId } = useSeason();

  return (
    <div className="card" style={{ padding: 18 }}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div style={{ fontSize: 22, fontWeight: 900 }}>{title}</div>
          <div style={{ color: "#4B5563", marginTop: 4 }}>
            {subtitle ? subtitle : <>Temporada: <b>{seasonId}</b></>}
          </div>
        </div>


      </div>
    </div>
  );
}
