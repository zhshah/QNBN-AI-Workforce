import { useEffect, useState } from "react";

/** Minutes after midnight on the hotel clock, ticking locally between server snapshots. */
export function useHotelMinutes(clock) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  if (!clock) return null;
  return Math.min(23 * 60 + 59, clock.minutes + (Date.now() - clock.at) / 60_000);
}

export const clockText = (minutes) => (minutes == null ? "--:--" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(Math.floor(minutes % 60)).padStart(2, "0")}`);
