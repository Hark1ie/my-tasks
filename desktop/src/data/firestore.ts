/**
 * Firestore as the app's database, with its offline cache: every read and
 * write works without a connection and syncs when one comes back. Listeners
 * fire at once for local writes and again when another device changes data.
 */
import type { FirebaseApp } from "firebase/app";
import {
  type Firestore,
  type Unsubscribe,
  collection,
  doc,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  memoryLocalCache,
  persistentSingleTabManager,
  disableNetwork,
  enableNetwork,
  setDoc,
} from "firebase/firestore";
import { syncStatus } from "./syncStatus";
import { type Backend, type Doc, Collections } from "./store";

let db: Firestore | null = null;

export function firestore(app: FirebaseApp): Firestore {
  if (!db) {
    // Each window keeps its own connection to the server. The main window keeps
    // the offline copy on disk; the widget keeps it in memory. Sharing one disk
    // copy between windows made the widget depend on the (often hidden) main
    // window passing changes along, which stalled sync.
    const isWidget = new URLSearchParams(location.search).has("widget");
    db = initializeFirestore(app, {
      localCache: isWidget
        ? memoryLocalCache()
        : persistentLocalCache({ tabManager: persistentSingleTabManager({ forceOwnership: true }) }),
    });
  }
  return db;
}

export class FirestoreBackend implements Backend {
  private unsubs = new Map<string, Unsubscribe>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private stopped = false;
  private readonly reconnect = () => void this.kick();

  constructor(
    private readonly db: Firestore,
    private readonly uid: string,
  ) {}

  start(onSnapshotFn: (c: string, d: Map<string, Doc>, fromServer: boolean) => void) {
    this.stopped = false;
    syncStatus.started();
    for (const name of Object.values(Collections)) this.listen(name, onSnapshotFn, 0);
    // After the PC wakes up or gets its connection back, reconnect at once
    // instead of waiting for the old connection to time out.
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.reconnect);
      window.addEventListener("focus", this.reconnect);
      document.addEventListener("visibilitychange", this.reconnect);
    }
  }

  /**
   * A Firestore listener that hits an error stops for good, which used to
   * leave the app showing stale tasks until it was restarted. Each listener is
   * therefore started again after a pause (5 s, doubling up to 5 min).
   */
  private listen(name: string, onSnapshotFn: (c: string, d: Map<string, Doc>, fromServer: boolean) => void, attempt: number) {
    this.unsubs.get(name)?.();
    this.unsubs.set(
      name,
      onSnapshot(
        collection(this.db, "users", this.uid, name),
        { includeMetadataChanges: true },
        (snap) => {
          const docs = new Map<string, Doc>();
          snap.forEach((d) => docs.set(d.id, d.data() as Doc));
          if (!snap.metadata.fromCache) {
            syncStatus.clear(name);
            syncStatus.heardFromServer();
          }
          onSnapshotFn(name, docs, !snap.metadata.fromCache);
        },
        (err) => {
          console.warn("Sync stopped on", name, err);
          syncStatus.report(name, err);
          this.unsubs.delete(name);
          const wait = Math.min(5000 * 2 ** Math.min(attempt, 6), 300000);
          const t = setTimeout(() => {
            this.timers.delete(t);
            if (!this.stopped) this.listen(name, onSnapshotFn, attempt + 1);
          }, wait);
          this.timers.add(t);
        },
      ),
    );
  }

  private kicking = false;
  private async kick() {
    if (this.stopped || this.kicking || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    this.kicking = true;
    try {
      await disableNetwork(this.db);
      await enableNetwork(this.db);
    } catch {
      /* the next event tries again */
    } finally {
      this.kicking = false;
    }
  }

  put(name: string, id: string, data: Doc) {
    // If the server already has a newer edit, the security rules reject this
    // write and Firestore restores the newer copy here.
    const key = `${name}/${id}/${Math.random()}`;
    syncStatus.writeStarted(key);
    setDoc(doc(this.db, "users", this.uid, name, id), data).then(
      () => {
        syncStatus.writeDone(key);
        syncStatus.clear("write");
        syncStatus.heardFromServer();
      },
      (err) => {
        syncStatus.writeDone(key);
        console.warn("Write rejected", name, id, err);
        syncStatus.report("write", err);
      },
    );
  }

  stop() {
    this.stopped = true;
    this.timers.forEach((t) => clearTimeout(t));
    this.timers.clear();
    this.unsubs.forEach((u) => u());
    this.unsubs.clear();
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.reconnect);
      window.removeEventListener("focus", this.reconnect);
      document.removeEventListener("visibilitychange", this.reconnect);
    }
    syncStatus.clearAll();
  }
}
