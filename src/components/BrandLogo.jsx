"use client";

import Image from "next/image";
import { BRAND_LOGO_PATH } from "@/src/lib/constants";

export default function BrandLogo({ size = 44, className = "" }) {
  return (
    <div
      className={className}
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        overflow: "hidden",
        background: "#FFFFFF",
        border: "1px solid #E5E7EB",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
      title="San Martín - Grupo Bay"
    >
      <Image
        src={BRAND_LOGO_PATH}
        alt="San Martín - Grupo Bay"
        width={size}
        height={size}
        style={{ objectFit: "contain" }}
        priority
      />
    </div>
  );
}
