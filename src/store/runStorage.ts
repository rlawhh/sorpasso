import type {
  KenneyAccessory,
  KenneyCharacter,
  Outfit,
} from '../outfit/kenneyOutfit';
import type { UploadedRecord } from '../ui/upload/records';

export interface RunAppearance {
  characterId: KenneyCharacter;
  outfit: Outfit;
  accessory?: KenneyAccessory;
}

/** Existing uploaded record with optional appearance data for that run. */
export interface StoredRun extends UploadedRecord {
  appearance?: RunAppearance;
}

export class RunStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunStorageError';
  }
}

const DATABASE_NAME = 'sorpasso-runs';
const DATABASE_VERSION = 1;
const RUNS_STORE = 'runs';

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
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const database = await this.open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const message =
          mode === 'readonly'
            ? '저장된 러닝 기록을 읽을 수 없습니다.'
            : '러닝 기록의 저장 또는 삭제를 완료하지 못했습니다.';
        let transaction: IDBTransaction;
        try {
          transaction = database.transaction(RUNS_STORE, mode);
        } catch {
          reject(new RunStorageError(message));
          return;
        }

        transaction.onabort = () => reject(new RunStorageError(message));
        try {
          const request = operation(transaction.objectStore(RUNS_STORE));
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
    await this.transaction('readwrite', (store) => {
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
      'readonly',
      (store) => store.get(id),
    );
    return record ?? null;
  }

  /** Return records newest first, with a stable order for equal start times. */
  async listRuns(): Promise<StoredRun[]> {
    const records: StoredRun[] = await this.transaction('readonly', (store) =>
      store.getAll(),
    );
    return records.sort(
      (a, b) => b.startMs - a.startMs || a.id.localeCompare(b.id),
    );
  }

  /** Delete only the requested local record. Missing records are harmless. */
  async deleteRun(id: string): Promise<void> {
    await this.transaction('readwrite', (store) => store.delete(id));
  }
}
