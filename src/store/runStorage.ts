import type {
  KenneyAccessory,
  KenneyCharacter,
  Outfit,
} from '../outfit/kenneyOutfit';
import type { UploadedRecord } from '../ui/upload/records';
import { parseTwinFile, type TwinFile } from '../parse/twinFile';

export interface RunAppearance {
  characterId: KenneyCharacter;
  outfit: Outfit;
  accessory?: KenneyAccessory;
}

/** Existing uploaded record with optional appearance data for that run. */
export interface StoredRun extends UploadedRecord {
  appearance?: RunAppearance;
}

/** A validated friend's file and local-only receiving information. */
export interface ReceivedTwin {
  id: string;
  file: TwinFile;
  receivedAtMs: number;
  displayName?: string;
}

export class RunStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunStorageError';
  }
}

const DATABASE_NAME = 'sorpasso-runs';
const DATABASE_VERSION = 2;
const RUNS_STORE = 'runs';
const RECEIVED_TWINS_STORE = 'receivedTwins';

async function twinId(file: TwinFile): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(file));
  try {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  } catch {
    throw new RunStorageError('분신 파일의 저장 ID를 생성하지 못했습니다.');
  }
}

/** Personal records stay in the current browser origin. No network calls are made. */
export class RunStorage {
  constructor(private readonly databaseName = DATABASE_NAME) {}

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(this.databaseName, DATABASE_VERSION);
      } catch {
        reject(
          new RunStorageError('브라우저 기록 저장소를 사용할 수 없습니다.'),
        );
        return;
      }

      let blocked = false;
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(RUNS_STORE)) {
          database.createObjectStore(RUNS_STORE, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(RECEIVED_TWINS_STORE)) {
          database.createObjectStore(RECEIVED_TWINS_STORE, { keyPath: 'id' });
        }
      };
      request.onblocked = () => {
        blocked = true;
        reject(new RunStorageError('다른 탭에서 기록 저장소를 사용 중입니다.'));
      };
      request.onerror = () => {
        reject(new RunStorageError('기록 저장소를 열 수 없습니다.'));
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        if (blocked) database.close();
        else resolve(database);
      };
    });
  }

  private async transaction<T>(
    storeName: string,
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const database = await this.open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const item =
          storeName === RECEIVED_TWINS_STORE ? '받은 분신' : '러닝 기록';
        const message =
          mode === 'readonly'
            ? `저장된 ${item}을 읽을 수 없습니다.`
            : `${item}의 저장 또는 삭제를 완료하지 못했습니다.`;
        let transaction: IDBTransaction;
        try {
          transaction = database.transaction(storeName, mode);
        } catch {
          reject(new RunStorageError(message));
          return;
        }

        transaction.onabort = () => reject(new RunStorageError(message));
        try {
          const request = operation(transaction.objectStore(storeName));
          // A successful request is not enough: wait for the transaction commit.
          transaction.oncomplete = () => resolve(request.result);
        } catch {
          transaction.abort();
          reject(new RunStorageError(message));
        }
      });
    } finally {
      database.close();
    }
  }

  /** Update an existing record by id, keeping its appearance when omitted. */
  async saveRun(record: StoredRun): Promise<void> {
    if (!record.id.trim()) {
      throw new RunStorageError('기록 ID가 필요합니다.');
    }
    await this.transaction(RUNS_STORE, 'readwrite', (store) => {
      if (record.appearance) return store.put(record);

      const request = store.get(record.id);
      request.onsuccess = () => {
        const existing: StoredRun | undefined = request.result;
        try {
          store.put({ ...record, appearance: existing?.appearance });
        } catch {
          store.transaction.abort();
        }
      };
      return request;
    });
  }

  async getRun(id: string): Promise<StoredRun | null> {
    const record: StoredRun | undefined = await this.transaction(
      RUNS_STORE,
      'readonly',
      (store) => store.get(id),
    );
    return record ?? null;
  }

  /** Return records newest first, with a stable order for equal start times. */
  async listRuns(): Promise<StoredRun[]> {
    const records: StoredRun[] = await this.transaction(
      RUNS_STORE,
      'readonly',
      (store) => store.getAll(),
    );
    return records.sort(
      (a, b) => b.startMs - a.startMs || a.id.localeCompare(b.id),
    );
  }

  /** Delete only the requested local record. Missing records are harmless. */
  async deleteRun(id: string): Promise<void> {
    await this.transaction(RUNS_STORE, 'readwrite', (store) =>
      store.delete(id),
    );
  }

  /** Validate the file before saving. Store the local name outside the shared file. */
  async saveReceivedTwin(
    json: string,
    displayName?: string,
  ): Promise<ReceivedTwin> {
    const file = parseTwinFile(json);
    const id = await twinId(file);
    const name = displayName?.trim();
    let saved: ReceivedTwin = { id, file, receivedAtMs: Date.now() };
    await this.transaction(RECEIVED_TWINS_STORE, 'readwrite', (store) => {
      const request = store.get(id);
      request.onsuccess = () => {
        const existing: ReceivedTwin | undefined = request.result;
        saved = {
          ...saved,
          receivedAtMs: existing?.receivedAtMs ?? saved.receivedAtMs,
          displayName:
            displayName === undefined
              ? existing?.displayName
              : name || undefined,
        };
        try {
          store.put(saved);
        } catch {
          store.transaction.abort();
        }
      };
      return request;
    });
    return saved;
  }

  async getReceivedTwin(id: string): Promise<ReceivedTwin | null> {
    const record: ReceivedTwin | undefined = await this.transaction(
      RECEIVED_TWINS_STORE,
      'readonly',
      (store) => store.get(id),
    );
    return record ?? null;
  }

  async listReceivedTwins(): Promise<ReceivedTwin[]> {
    const records: ReceivedTwin[] = await this.transaction(
      RECEIVED_TWINS_STORE,
      'readonly',
      (store) => store.getAll(),
    );
    return records.sort(
      (a, b) => b.receivedAtMs - a.receivedAtMs || a.id.localeCompare(b.id),
    );
  }

  async deleteReceivedTwin(id: string): Promise<void> {
    await this.transaction(RECEIVED_TWINS_STORE, 'readwrite', (store) =>
      store.delete(id),
    );
  }
}
