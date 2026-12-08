import { type NativeChatTurn } from '../../../../shared/types/native-chat'

const DB = 'pixelsky.native-chat.history'
const STORE = 'turns'
const legacyKey = (key: string) => 'pixelsky.native-chat.' + key

async function historyTransaction<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = action(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error ?? request.error)
      tx.onerror = () => reject(tx.error ?? request.error)
    })
  } finally {
    db.close()
  }
}

export async function loadChatHistory(key: string): Promise<NativeChatTurn[]> {
  const saved = await historyTransaction('readonly', store => store.get(key)).catch(() => undefined)
  if (Array.isArray(saved)) return saved
  // Older builds stored the transcript in localStorage. Move to IndexedDB on the next successful send.
  try { return JSON.parse(localStorage.getItem(legacyKey(key)) ?? '[]') as NativeChatTurn[] }
  catch { return [] }
}

export async function saveChatHistory(key: string, turns: NativeChatTurn[]): Promise<void> {
  await historyTransaction('readwrite', store => store.put(turns, key))
  try { localStorage.removeItem(legacyKey(key)) } catch { /* IndexedDB already committed. */ }
}
