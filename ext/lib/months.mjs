// The months the Dashboard counts by: local time, "2026-12", and how far back they are kept.
export const MONTHS_KEPT = 12;
export const monthOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
export const oldestMonth = (now) => monthOf(new Date(now.getFullYear(), now.getMonth() - (MONTHS_KEPT - 1), 1));
