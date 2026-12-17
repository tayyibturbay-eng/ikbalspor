"use client";

import React from "react";
import "./globals.css";

/**
 * Kök layout'un kendisi patlarsa devreye girer (error.tsx yetersiz kalır).
 * <html>/<body> burada elle kurulur; global-error kök layout'u REPLASE eder.
 */
export default function KureselHataEkrani({ reset }: { reset: () => void }) {
  return (
    <html lang="tr" suppressHydrationWarning>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "16px",
          padding: "20px",
          textAlign: "center",
          background: "#f6f7f9",
          color: "#02274c",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        }}
      >
        <div
          style={{
            fontSize: 10,
            fontWeight: 900,
            letterSpacing: "0.08em",
            color: "#a60514",
          }}
        >
          ÇORUM İKBAL SPOR KULÜBÜ
        </div>
        <h1 style={{ margin: 0, fontSize: 28, fontWeight: 900 }}>
          OYUN DURDU
        </h1>
        <p style={{ margin: 0, maxWidth: 420, fontSize: 14, fontWeight: 600 }}>
          Sayfayı kurarken bir sorun oldu. Birazdan yeniden dene; sorun
          sürerse kulüp yönetimine haber ver.
        </p>
        <button
          type="button"
          onClick={reset}
          style={{
            padding: "10px 20px",
            borderRadius: 12,
            border: "none",
            background: "#02274c",
            color: "#fff",
            fontSize: 12,
            fontWeight: 800,
            cursor: "pointer",
          }}
        >
          Yeniden dene
        </button>
      </body>
    </html>
  );
}
