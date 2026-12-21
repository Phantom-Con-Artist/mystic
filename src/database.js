// The pinned transaction engine owns request ordering, schema upgrades and rollback.
// Keep only committed stores in the disk snapshot, since disjoint writes can overlap.
import * as api from "fake-indexeddb";
import clone, { serialize, deserialize } from "@ungap/structured-clone";
import Database from "idb-internals/Database.js";
import ObjectStore from "idb-internals/ObjectStore.js";
import Index from "idb-internals/Index.js";
const { indexedDB } = api;
for (const [key, value] of Object.entries(api))
  if (key.startsWith("IDB")) window[key] = value;
Object.assign(window, { indexedDB, structuredClone: clone });
let snapshot = new Map(),
  writable = true;
function encodeStore(store) {
  const indexes = Array.from(store.rawIndexes.values(), (i) => [
    i.name,
    i.keyPath,
    i.multiEntry,
    i.unique,
  ]);
  const records = Array.from(store.records.values(), (r) => [r.key, r.value]);
  return [
    store.keyPath,
    store.autoIncrement,
    store.keyGenerator?.num,
    indexes,
    serialize(records),
  ];
}
function restore() {
  snapshot = new Map(JSON.parse(databaseInitial));
  for (const [name, [version, stores]] of snapshot) {
    const db = new Database(name, version);
    for (const [key, [path, auto, counter, indexes, records]] of stores) {
      const store = new ObjectStore(db, key, path, auto);
      db.rawObjectStores.set(key, store);
      if (auto) store.keyGenerator.num = counter;
      for (const args of indexes) {
        const index = new Index(store, ...args);
        index.initialized = true;
        store.rawIndexes.set(index.name, index);
      }
      for (const [key, value] of deserialize(records)) {
        const record = { key, value };
        store.records.put(record);
        for (const idx of store.rawIndexes.values()) idx.storeRecord(record);
      }
    }
    indexedDB._databases.set(name, db);
  }
}
try {
  restore();
} catch (error) {
  writable = false;
  indexedDB._databases.clear();
  console.error("IndexedDB profile unreadable. Writes disabled.", error);
}
function persist(next) {
  if (!writable || !commitDatabase(JSON.stringify([...next]))) return false;
  snapshot = next;
  return true;
}
window.persistTransaction = (tx) => {
  if (
    tx.mode === "readonly" ||
    tx.db._rawDatabase !== indexedDB._databases.get(tx.db.name)
  )
    return true;
  try {
    const db = tx.db._rawDatabase,
      upgrade = tx.mode === "versionchange";
    const stores = new Map(upgrade ? [] : snapshot.get(db.name)?.[1]);
    for (const [key, store] of db.rawObjectStores) {
      if (upgrade || tx._scope.has(key)) stores.set(key, encodeStore(store));
    }
    return persist(new Map(snapshot).set(db.name, [db.version, [...stores]]));
  } catch (e) {
    console.error("IndexedDB commit failed", e);
    return false;
  }
};
window.persistDelete = (databases, name) => {
  if (databases !== indexedDB._databases) return true;
  const next = new Map(snapshot);
  next.delete(name);
  return persist(next);
};
