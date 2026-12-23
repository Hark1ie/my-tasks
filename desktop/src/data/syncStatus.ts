/**
 * What is currently stopping sync, if anything, keyed by where it happened (a
 * collection's listener, or "write"). Shown as a bar in the app and the widget
 * so a problem is visible instead of tasks silently going stale.
 */
type Listener = () => void;
let problems: Record<string, string> = {};
let lastServer = 0;
let pending: Record<string, number> = {};
let startedAt = 0;
let snapshot = { problems, lastServer, pending };
const refresh = () => (snapshot = { problems, lastServer, pending });
const listeners = new Set<Listener>();
const emit = () => {
  refresh();
  listeners.forEach((l) => l());
};

export const syncStatus = {
  get: () => problems,
  /** Everything at once, for the Settings row and the offline warning. */
  full: () => snapshot,
  started() {
    startedAt = Date.now();
  },
  heardFromServer() {
    lastServer = Date.now();
    emit();
  },
  writeStarted(key: string) {
    pending = { ...pending, [key]: Date.now() };
    emit();
  },
  writeDone(key: string) {
    if (!(key in pending)) return;
    const { [key]: _, ...rest } = pending;
    pending = rest;
    emit();
  },
  /** A warning when cut off from the server without an error, or null. */
  offlineWarning(now: number): string | null {
    if (!startedAt) return null;
    const times = Object.values(pending);
    if (!lastServer && now - startedAt > 20000) return "can't reach the sync server from this network. Changes are kept on this PC and sent once it connects.";
    if (times.length && now - Math.min(...times) > 30000) return `${times.length} change(s) waiting to be sent: the sync server isn't answering from this network.`;
    return null;
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  report(where: string, err: unknown) {
    problems = { ...problems, [where]: describe(err) };
    emit();
  },
  clear(where: string) {
    if (!(where in problems)) return;
    const { [where]: _, ...rest } = problems;
    problems = rest;
    emit();
  },
  clearAll() {
    problems = {};
    pending = {};
    lastServer = 0;
    startedAt = 0;
    emit();
  },
};

function describe(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  if (code === "resource-exhausted") return "the free daily Firebase limit was reached. It resets at 1:30 PM India time.";
  if (code === "permission-denied") return "the server refused access. Try signing out and in again (Settings).";
  if (code === "unauthenticated") return "you are signed out. Sign in again (Settings).";
  return code ? `${code.replace(/-/g, " ")}. Retrying.` : String((err as Error)?.message ?? err);
}
