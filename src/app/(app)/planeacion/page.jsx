"use client";

import React, { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";

const RequisicionesPage = dynamic(() => import("./requisiciones/page.jsx"), { ssr: false });
const ReportesPage = dynamic(() => import("./reportes/page.jsx"), { ssr: false });

export default function PlaneacionPage() {
  const sp = useSearchParams();
  const tab = (sp.get("tab") || "requisiciones").toLowerCase();

  const View = useMemo(() => {
    if (tab === "requisiciones") return <RequisicionesPage />;
    if (tab === "reportes") return <ReportesPage />;
    return <RequisicionesPage />;
  }, [tab]);

  return <div className="space-y-4">{View}</div>;
}
