export interface IncomingCallAlertInfo {
  id: number;
  callerName: string;
  callerPhone: string;
  status: string;
  summary?: string;
}

/**
 * Finds the most recent active or newly arrived inbound call from call history
 * so any authenticated workspace page displays live incoming calls and AI answers automatically.
 */
export function selectIncomingCallAlert(
  calls: any[],
  dismissedIds: number[]
): IncomingCallAlertInfo | null {
  if (!Array.isArray(calls) || calls.length === 0) return null;
  const nowMs = Date.now();
  const match = calls.find((c) => {
    if (!c || dismissedIds.includes(c.id)) return false;
    const isInb =
      String(c.direction || "").toUpperCase() === "INBOUND" ||
      c.telephony_provider === "twilio_inbound";
    if (!isInb) return false;
    const st = String(c.status || "").toUpperCase();
    const outcome = String(c.call_outcome || "").toUpperCase();
    if (st === "IN_PROGRESS" || st === "INITIATING" || st === "RINGING") return true;
    const createdMs = c.created_at ? new Date(c.created_at).getTime() : 0;
    const windowMs = outcome === "AI_AUTO_ANSWERED" ? 60000 : 45000;
    return createdMs > 0 && nowMs - createdMs <= windowMs;
  });
  if (!match) return null;

  const st = String(match.status || "").toUpperCase();
  const outcome = String(match.call_outcome || "").toUpperCase();
  let statusLabel = outcome || st || "INBOUND";
  if (outcome === "AI_AUTO_ANSWERED") {
    statusLabel = "Unanswered — AI Assistant Speaking";
  } else if (st === "IN_PROGRESS" || st === "RINGING") {
    statusLabel = "Live Incoming Call";
  } else {
    statusLabel = statusLabel.replace(/_/g, " ");
  }

  return {
    id: match.id,
    callerName: match.contact?.name || match.recipient_phone || "Incoming Caller",
    callerPhone: match.contact?.phone || match.recipient_phone || "",
    status: statusLabel,
    summary: match.summary || match.call_purpose || "Incoming call handled on your CallMate line",
  };
}
