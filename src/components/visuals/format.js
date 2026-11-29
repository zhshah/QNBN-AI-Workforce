/** Figures in visual answers: compact money, percentages and units, the same in tiles, graphs and maps. */

export const nf = (v, d = 0) => Number(v).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

export function compact(v) {
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf(v / 1e9, 1)}B`;
  if (a >= 1e6) return `${nf(v / 1e6, a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e4) return `${nf(v / 1e3, 0)}k`;
  return nf(v, 0);
}

const decimalsOf = (item) => {
  if (item.format === "num1" || item.format === "ratio") return 1;
  if (item.format === "num2") return 2;
  if (item.format === "pct") return item.value >= 99 && item.value < 100 ? 2 : Number.isInteger(item.value) ? 0 : 1;
  return 0;
};

/** A tile's value in parts: a small prefix (QAR), the figure, a small unit. Decimals follow the final value. */
export function tileParts(item, value = item.value) {
  if (typeof value !== "number") return { main: String(value ?? "–"), unit: item.unit ?? null };
  const d = decimalsOf(item);
  switch (item.format) {
    case "qar":
      return { prefix: "QAR", main: compact(value) };
    case "pct":
      return { main: nf(value, d), unit: "%" };
    case "ratio":
      return { main: nf(value * 100, d), unit: "%" };
    default:
      return { main: nf(value, d), unit: item.unit ?? null };
  }
}

export const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
