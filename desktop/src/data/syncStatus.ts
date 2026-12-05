/**
 * What is currently stopping sync, if anything, keyed by where it happened (a
 * collection's listener, or "write"). Shown as a bar in the app and the widget
 * so a problem is visible instead of tasks silently going stale.
 */
type Listener = () => void;
let problems: Record<string, string> = {};
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const syncStatus = {
  get: () => problems,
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
