/**
 * End-to-end sync test against the Firestore and Auth emulators, with the real
 * security rules: two devices signed in to the same account must see each
 * other's changes, also after a dropped connection and with a wrong clock.
 * Run by .github/workflows/sync-test.yml.
 */
import { afterAll, beforeAll, expect, test } from "vitest";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { connectFirestoreEmulator, disableNetwork, enableNetwork, initializeFirestore, memoryLocalCache, type Firestore } from "firebase/firestore";
import { FirestoreBackend } from "../src/data/firestore";
import { Store } from "../src/data/store";

type Device = { app: FirebaseApp; db: Firestore; store: Store };
const devices: Device[] = [];

async function device(name: string, create: boolean, clockOffset = 0): Promise<Device> {
  const app = initializeApp({ apiKey: "fake", projectId: "my-tasks-32155", appId: "1:1:web:1" }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const cred = create
    ? await createUserWithEmailAndPassword(auth, "test@example.com", "password1")
    : await signInWithEmailAndPassword(auth, "test@example.com", "password1");
  const db = initializeFirestore(app, { localCache: memoryLocalCache() });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  const store = new Store(new FirestoreBackend(db, cred.user.uid), name, () => Date.now() + clockOffset);
  store.start();
  const d = { app, db, store };
  devices.push(d);
  return d;
}

async function until(what: string, check: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Timed out waiting for: " + what);
}

let phone: Device, pc: Device;

beforeAll(async () => {
  phone = await device("phone", true);
  pc = await device("pc", false, -60 * 60 * 1000); // PC clock an hour behind
  await until("both loaded", () => phone.store.getState().ready && pc.store.getState().ready);
}, 30000);

afterAll(async () => {
  for (const d of devices) {
    d.store.stop?.();
    await deleteApp(d.app);
  }
});

test("a new list, sub-list and task reach the other device", async () => {
  const list = phone.store.addList("To do", 0xff2196f3);
  const sub = phone.store.addSubList(list.id, "Monday");
  phone.store.addTask(sub, "Tut sheet 6", false);
  await until("task on PC", () => pc.store.getState().tasks.some((t) => t.title === "Tut sheet 6"));
});

test("ticking on the PC (clock an hour behind) reaches the phone", async () => {
  const task = pc.store.getState().tasks.find((t) => t.title === "Tut sheet 6")!;
  pc.store.toggleCompleted(task.id);
  await until("ticked on phone", () => phone.store.getState().tasks.find((t) => t.id === task.id)?.completed === true);
});

test("unticking on the phone reaches the PC", async () => {
  const task = phone.store.getState().tasks.find((t) => t.title === "Tut sheet 6")!;
  phone.store.toggleCompleted(task.id);
  await until("unticked on PC", () => pc.store.getState().tasks.find((t) => t.id === task.id)?.completed === false);
});

test("changes made while the PC was offline arrive when it reconnects, both ways", async () => {
  await disableNetwork(pc.db);
  const sub = phone.store.getState().subLists[0]!;
  phone.store.addTask(sub, "Made while PC offline", false);
  pc.store.addTask(pc.store.getState().subLists[0]!, "Made on PC offline", false);
  await new Promise((r) => setTimeout(r, 1500));
  await enableNetwork(pc.db);
  await until("phone task on PC", () => pc.store.getState().tasks.some((t) => t.title === "Made while PC offline"));
  await until("PC task on phone", () => phone.store.getState().tasks.some((t) => t.title === "Made on PC offline"));
});

test("deleting on one device removes it on the other", async () => {
  const task = pc.store.getState().tasks.find((t) => t.title === "Made while PC offline")!;
  pc.store.deleteTask(task.id);
  await until("gone on phone", () => phone.store.getState().tasks.find((t) => t.id === task.id)?.deletedAt != null
    || !phone.store.getState().tasks.some((t) => t.id === task.id && t.deletedAt == null));
});

test("a third device that starts later gets everything", async () => {
  const late = await device("late", false);
  await until("loaded", () => late.store.getState().ready);
  await until("has tasks", () => late.store.getState().tasks.filter((t) => t.deletedAt == null).length >= 2);
});
