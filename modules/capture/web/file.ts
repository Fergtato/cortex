/* Filing a capture: send it somewhere, then mark it filed, never the other way round. */

export type Sent = { label: string; open?: () => void };
export type FileResult = { ok: true; label: string; open?: () => void } | { ok: false; error: string } | { ok: false; cancelled: true };

const FAILED = "That didn't go through. It's still in your inbox.";

/** Runs `send` (null = the person cancelled); marks the capture filed only when it succeeded. */
export async function fileCapture(send: () => Promise<Sent | null>, markFiled: () => Promise<void>): Promise<FileResult> {
  let sent: Sent | null;
  try {
    sent = await send();
  } catch (e) {
    return { ok: false, error: (e instanceof Error && e.message) || FAILED };
  }
  if (!sent) return { ok: false, cancelled: true };
  try {
    await markFiled();
  } catch {
    return { ok: false, error: `Added to ${sent.label}, but it's still in your inbox.` };
  }
  return { ok: true, label: sent.label, open: sent.open };
}
