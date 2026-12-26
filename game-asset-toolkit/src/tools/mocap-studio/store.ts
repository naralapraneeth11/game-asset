// Takes live in this browser (IndexedDB). Raw tracking is always kept, so old takes improve when the engine does.
export interface Edit { a: number; b: number; joints: number[]; root: boolean }
/** The tracker frame layout inside `raw` (FRAME in engine.ts). Raise it, and convert old takes in `allTakes`, if that layout changes. */
export const RAW_FORMAT = 1;
export interface Take {
  format?: number;
  id: string; name: string; created: number; duration: number; raw: Float32Array; profile: Float32Array; aspect: number;
  fps: number; smooth: number; lock: boolean; tin: number; tout: number; edits: Edit[];
  face: { names: string[]; t: number[]; v: Float32Array[] } | null; video: Blob | null; voff?: number; frames?: Float32Array;
}
const open = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('mocap-studio', 1); r.onupgradeneeded = () => r.result.createObjectStore('takes', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
/** Resolves once the transaction has committed, so "saved" means saved. */
const run = async <T>(m: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const d = await open(); try { return await new Promise<T>((ok, no) => { const tx = d.transaction('takes', m), r = f(tx.objectStore('takes')); tx.oncomplete = () => ok(r.result); tx.onerror = tx.onabort = () => no(tx.error ?? r.error); }); } finally { d.close(); } };
export const allTakes = () => run<Take[]>('readonly', (s) => s.getAll());
export const saveTake = (t: Take) => { const keep = { ...t }; delete keep.frames; return run('readwrite', (s) => s.put(keep)); };
/** Ask the browser not to clear takes when disk space runs low. Chrome decides quietly; Firefox asks. */
export const keepTakes = () => navigator.storage?.persist?.().catch(() => false);
export const dropTake = (id: string) => run('readwrite', (s) => s.delete(id));
