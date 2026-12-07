export const fmtWhen = (d: Date, timezone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: timezone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
export const money = (c: number) => `$${(c / 100).toFixed(2)}`;
