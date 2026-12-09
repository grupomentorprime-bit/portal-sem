"use client";

import { useEffect, useState } from "react";

export function EscritorioReturn({ href }: { href: string | null }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!href) return;
    let gone = false;
    fetch("/api/connect/session")
      .then((res) => {
        if (!gone && res.ok) setShow(true);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [href]);

  if (!href || !show) return null;
  return (
    <a
      href={href}
      className="fixed left-3 top-3 z-[70] rounded-full bg-white/90 px-3 py-1 text-[13px] font-medium text-stone-900 shadow"
    >
      Escritorio
    </a>
  );
}
