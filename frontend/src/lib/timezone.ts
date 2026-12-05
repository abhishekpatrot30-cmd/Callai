export function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(dtf.formatToParts(date).map((p) => [p.type, p.value]));
  const hourNum = Number(parts.hour === "24" ? 0 : parts.hour);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hourNum,
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - date.getTime();
}

export function zonedDateTimeToUtcIso(dateStr: string, timeStr: string, timeZone: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0);
  try {
    const offset1 = getTimeZoneOffsetMs(new Date(utcGuess), timeZone);
    const candidate = utcGuess - offset1;
    const offset2 = getTimeZoneOffsetMs(new Date(candidate), timeZone);
    return new Date(utcGuess - offset2).toISOString();
  } catch {
    return new Date(`${dateStr}T${timeStr}:00`).toISOString();
  }
}

export function formatDateInputInTz(dateInput: Date | string, timeZone: string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return "";
  try {
    const dtf = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return dtf.format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export function formatTimeInputInTz(dateInput: Date | string, timeZone: string): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return "09:00";
  try {
    const dtf = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    return dtf.format(d);
  } catch {
    return d.toTimeString().slice(0, 5);
  }
}

export function getSpeechLangTag(language?: string | null): string {
  const lang = (language || "en").toLowerCase();
  if (lang === "kn") return "kn-IN";
  if (lang === "hi") return "hi-IN";
  return "en-IN";
}
