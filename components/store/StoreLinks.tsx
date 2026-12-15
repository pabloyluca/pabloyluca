"use client";

import { useEffect } from "react";

// Los enlaces anteriores se compartían con un fragmento, que no llega al servidor.
export function StoreLinks() {
  useEffect(() => {
    function follow() {
      const { hash, search } = window.location;
      if (hash.startsWith("#mia-") || ["#pizza-mia", "#menu", "#le-dolci", "#inicio"].includes(hash))
        window.location.replace("/pizza-mia" + search + hash);
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  return null;
}
