import { useEffect, useMemo, useState } from "react";
import type { MiaMenu, MiaSelection, MiaSide } from "@/lib/pizza-mia";
import { bases, composition, summary } from "./mia-composition";

export function MiaPizza({
  menu,
  selection,
  side = "whole",
  small = false,
}: {
  menu: MiaMenu;
  selection: MiaSelection;
  side?: MiaSide;
  small?: boolean;
}) {
  const pieces = useMemo(
    () => composition(menu, selection),
    [menu, selection.toppings],
  );
  const [last, setLast] = useState(pieces);
  const removed = useMemo(() => {
    if (last === pieces) return [];
    const current = new Set(pieces.map((piece) => piece.id));
    return last.filter((old) => !current.has(old.id));
  }, [last, pieces]);
  useEffect(() => {
    if (!removed.length) {
      setLast(pieces);
      return;
    }
    const timer = setTimeout(() => setLast(pieces), 190);
    return () => clearTimeout(timer);
  }, [pieces, removed.length]);
  return (
    <div
      className={"mia-pizza" + (small ? " mia-mini" : "")}
      data-side={side}
      role="img"
      aria-label={["Pizza artesanal", ...selection.toppings.map(summary)].join(
        ", ",
      )}
    >
      {bases(menu, selection).map((src) => (
        <img
          className="mia-layer"
          key={src}
          src={src}
          srcSet={
            /^\/media\/mia\/(rim|cheese|plant)\.webp$/.test(src)
              ? src.replace(".webp", "-560.webp") + " 560w, " + src + " 912w"
              : undefined
          }
          sizes="(max-width: 600px) 73vw, 576px"
          alt=""
          width={912}
          height={912}
          fetchPriority={small ? "auto" : "high"}
          draggable={false}
        />
      ))}
      {[...pieces, ...removed].map((p, i) => (
        <span
          className={"mia-piece" + (i >= pieces.length ? " mia-exit" : "")}
          key={p.id}
          style={{
            width: p.width + "%",
            left: p.x + "%",
            top: p.y + "%",
            zIndex: p.z,
            transform: "translate(-50%,-50%) rotate(" + p.rotate + "deg)",
          }}
        >
          <img
            alt=""
            src={p.src}
            decoding="async"
            width={190}
            height={190}
            draggable={false}
            style={{
              animationDelay: i >= pieces.length ? "0ms" : p.delay + "ms",
            }}
          />
        </span>
      ))}
      {side !== "whole" && <i aria-hidden="true" />}
    </div>
  );
}
