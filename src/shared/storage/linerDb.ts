import type { Track } from "@/shared/types";
import { bestEffort, bestEffortAsync } from "@/shared/lib/bestEffort";

import type {
  CachedAnalysisRecord,
  CachedArtistRecord,
  CachedAudioEntry,
  CachedAudioRecord,
  CachedJoinLogRecord,
  CachedLyricsRecord,
  CachedPlayEventRecord,
  CachedTrackRecord,
} from "./linerDbTypes";
import {
  DB_NAME,
  DB_VERSION,
  rememberLimited,
  upgradeLinerDb,
} from "./linerDbSchema";
export type * from "./linerDbTypes";

/**
 * The record id the join log persists under in the `joins` store.
 * Its shared home is here, beside the store itself: the engine's
 * joinHistory writes the log under it and the statistics reader
 * reads it — neither side keeps a private copy of the string.
 */
export const JOINS_LOG_RECORD_ID = "join-log";

/**
 * The bound on a single database open. An unblocked open settles in
 * well under a second; 5 s leaves generous headroom for a slow
 * device while keeping a blocked open (an older window/instance
 * still holding the previous DB version) a named failure inside
 * the same attempt instead of a promise that never settles —
 * preparation awaits this database for cached audio and analyses,
 * so a hung open used to hang DJ start with it.
 */
export const LINER_DB_OPEN_TIMEOUT_MS = 5_000;

const MEM_AUDIO_LIMIT = 3;
const MEM_TRACK_LIMIT = 500;
const MEM_LYRICS_LIMIT = 100;
const MEM_ARTIST_LIMIT = 100;
const MEM_ANALYSIS_LIMIT = 50;
// the play log's memory copy only fronts indexeddb (and is the whole
// store where indexeddb is absent): it keeps the statistics bound's
// worth of most recent events — older ones live only on disk.
const MEM_PLAY_LIMIT = 2000;

class LinerDb {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private isSupported = typeof indexedDB !== "undefined";

  private memTracks = new Map<string, CachedTrackRecord>();
  private memAudio = new Map<string, CachedAudioRecord>();
  private memLyrics = new Map<string, CachedLyricsRecord>();
  private memArtists = new Map<string, CachedArtistRecord>();
  private memAnalyses = new Map<string, CachedAnalysisRecord>();
  private memJoins = new Map<string, CachedJoinLogRecord>();
  private memPlays: CachedPlayEventRecord[] = [];

  private handleDbError() {
    this.dbPromise = null;
  }

  private open(): Promise<IDBDatabase> {
    if (!this.isSupported) {
      return Promise.reject(new Error("IndexedDB is not available"));
    }

    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout>;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // Never cache a failed open: the next caller retries
        // against whatever connections exist then — the blocker
        // may be gone (e.g. the old window has since closed).
        this.dbPromise = null;
        reject(error instanceof Error ? error : new Error(String(error)));
      };
      timer = setTimeout(() => {
        fail(
          new Error(
            `opening ${DB_NAME} timed out after ${LINER_DB_OPEN_TIMEOUT_MS} ms`,
          ),
        );
      }, LINER_DB_OPEN_TIMEOUT_MS);

      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        fail(err);
        return;
      }

      request.onupgradeneeded = (event) =>
        upgradeLinerDb(request, event.oldVersion);

      request.onsuccess = () => {
        if (settled) {
          // The open already failed (blocked / timed out) and the
          // caller moved on; do not leak the late handle.
          try {
            request.result.close();
          } catch {}
          return;
        }
        settled = true;
        clearTimeout(timer);
        const db = request.result;
        db.onclose = () => {
          this.dbPromise = null;
        };
        // If a newer instance ever needs a version change, this
        // connection releases the DB instead of blocking that
        // open indefinitely. The cached promise is dropped with
        // it so later calls re-open rather than use a closed
        // handle.
        db.onversionchange = () => {
          bestEffort(() => db.close());
          this.dbPromise = null;
        };
        db.onerror = () => {
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        fail(request.error);
      };

      request.onblocked = () => {
        fail(
          new Error(`opening ${DB_NAME} is blocked by another open connection`),
        );
      };
    });

    return this.dbPromise;
  }

  private async runTransaction<T>(
    storeName:
      | "tracks"
      | "audio"
      | "lyrics"
      | "artists"
      | "analyses"
      | "joins"
      | "plays",
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T | null> {
    if (!this.isSupported) return null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const db = await this.open();
        return await new Promise<T>((resolve, reject) => {
          try {
            const tx = db.transaction(storeName, mode);
            const store = tx.objectStore(storeName);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(new Error("tx aborted"));
            operation(store).then(resolve, reject);
          } catch (err) {
            reject(err);
          }
        });
      } catch {
        this.handleDbError();
        if (attempt === 0) {
          continue;
        }
      }
    }
    return null;
  }

  async getTrack(id: string): Promise<CachedTrackRecord | null> {
    const mem = this.memTracks.get(id);
    if (mem) return mem;

    const result = await this.runTransaction("tracks", "readonly", (store) => {
      return new Promise<CachedTrackRecord | null>((resolve) => {
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    });

    if (result) {
      rememberLimited(this.memTracks, id, result, MEM_TRACK_LIMIT);
      return result;
    }
    return this.memTracks.get(id) || null;
  }

  async putTrack(track: Track): Promise<void> {
    const record: CachedTrackRecord = {
      id: track.id,
      title: track.title,
      artists: track.artists,
      artistId: track.artistId,
      artistList: track.artistList?.map(({ id, name }) => ({ id, name })),
      albumTitle: track.album?.title,
      albumId: track.album?.id,
      coverUrl: track.coverUrl,
      durationMs: track.durationMs,
      savedAt: Date.now(),
    };
    rememberLimited(this.memTracks, track.id, record, MEM_TRACK_LIMIT);

    await this.runTransaction("tracks", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  async getTotalTrackBytes(): Promise<number> {
    const result = await this.runTransaction("tracks", "readonly", (store) => {
      return new Promise<number>((resolve) => {
        let total = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as CachedTrackRecord;
            total += JSON.stringify(val || {}).length * 2;
            cursor.continue();
          } else {
            resolve(total);
          }
        };
        req.onerror = () => resolve(0);
      });
    });

    if (result !== null && result !== undefined) {
      return result;
    }

    let total = 0;
    for (const item of this.memTracks.values()) {
      total += JSON.stringify(item || {}).length * 2;
    }
    return total;
  }

  private rememberAudio(trackId: string, record: CachedAudioRecord): void {
    rememberLimited(this.memAudio, trackId, record, MEM_AUDIO_LIMIT);
  }

  async getAudio(trackId: string): Promise<CachedAudioRecord | null> {
    const mem = this.memAudio.get(trackId);
    if (mem) {
      this.rememberAudio(trackId, mem);
      return mem;
    }

    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<CachedAudioRecord | null>((resolve) => {
        const req = store.get(trackId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    });

    if (result) {
      this.rememberAudio(trackId, result);
      return result;
    }
    return this.memAudio.get(trackId) || null;
  }

  async putAudio(
    trackId: string,
    blob: Blob,
    mimeType: string,
    lastPlayedAt?: number,
  ): Promise<void> {
    const existing = this.memAudio.get(trackId);
    const now = Date.now();
    const record: CachedAudioRecord = {
      trackId,
      blob,
      mimeType,
      byteSize: blob.size,
      savedAt: existing?.savedAt ?? now,
      lastPlayedAt: lastPlayedAt ?? now,
    };
    this.rememberAudio(trackId, record);

    await this.runTransaction("audio", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  async touchAudio(trackId: string): Promise<void> {
    const record = await this.getAudio(trackId);
    if (!record) return;
    record.lastPlayedAt = Date.now();
    this.rememberAudio(trackId, record);

    await this.runTransaction("audio", "readwrite", (store) => {
      return new Promise<void>((resolve) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    });
  }

  async getOldestAudioRecords(): Promise<CachedAudioRecord[]> {
    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<CachedAudioRecord[]>((resolve) => {
        const records: CachedAudioRecord[] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            records.push(cursor.value as CachedAudioRecord);
            cursor.continue();
          } else {
            records.sort(
              (a, b) =>
                (a.lastPlayedAt ?? a.savedAt) - (b.lastPlayedAt ?? b.savedAt),
            );
            resolve(records);
          }
        };
        req.onerror = () => resolve([]);
      });
    });

    if (result && result.length > 0) {
      return result;
    }

    const memList = Array.from(this.memAudio.values());
    memList.sort(
      (a, b) => (a.lastPlayedAt ?? a.savedAt) - (b.lastPlayedAt ?? b.savedAt),
    );
    return memList;
  }

  async listAudioEntries(): Promise<CachedAudioEntry[]> {
    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<CachedAudioEntry[]>((resolve) => {
        const entries: CachedAudioEntry[] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const record = cursor.value as CachedAudioRecord;
            entries.push({
              trackId: record.trackId,
              byteSize: record.byteSize,
              savedAt: record.savedAt,
              lastPlayedAt: record.lastPlayedAt,
            });
            cursor.continue();
          } else {
            resolve(entries);
          }
        };
        req.onerror = () => resolve([]);
      });
    });

    return result ?? [];
  }

  async hasAudio(trackId: string): Promise<boolean> {
    if (this.memAudio.has(trackId)) return true;

    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<boolean>((resolve) => {
        const req = store.count(IDBKeyRange.only(trackId));
        req.onsuccess = () => resolve(req.result > 0);
        req.onerror = () => resolve(false);
      });
    });

    return result ?? this.memAudio.has(trackId);
  }

  async deleteAudio(trackId: string): Promise<void> {
    this.memAudio.delete(trackId);

    await this.runTransaction("audio", "readwrite", (store) => {
      return new Promise<void>((resolve) => {
        const req = store.delete(trackId);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    });
  }

  async listAudioIds(): Promise<string[]> {
    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<string[]>((resolve) => {
        const req = store.getAllKeys();
        req.onsuccess = () => resolve(req.result.map((key) => String(key)));
        req.onerror = () => resolve([]);
      });
    });

    return result ?? Array.from(this.memAudio.keys());
  }

  async deleteLyrics(trackId: string): Promise<void> {
    this.memLyrics.delete(trackId);

    await this.runTransaction("lyrics", "readwrite", (store) => {
      return new Promise<void>((resolve) => {
        const req = store.delete(trackId);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    });
  }

  async getTotalAudioBytes(): Promise<number> {
    const result = await this.runTransaction("audio", "readonly", (store) => {
      return new Promise<number>((resolve) => {
        let total = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as CachedAudioRecord;
            total += val.byteSize || val.blob?.size || 0;
            cursor.continue();
          } else {
            resolve(total);
          }
        };
        req.onerror = () => resolve(0);
      });
    });

    if (result !== null && result !== undefined) {
      return result;
    }

    let total = 0;
    for (const item of this.memAudio.values()) {
      total += item.byteSize || 0;
    }
    return total;
  }

  async getLyrics(trackId: string): Promise<CachedLyricsRecord | null> {
    const mem = this.memLyrics.get(trackId);
    if (mem) return mem;

    const result = await this.runTransaction("lyrics", "readonly", (store) => {
      return new Promise<CachedLyricsRecord | null>((resolve) => {
        const req = store.get(trackId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    });

    if (result) {
      if (!result.providers) {
        result.providers = {};
        if (result.candidate) {
          result.providers[result.candidate.provider.toLowerCase().trim()] =
            result.candidate;
        }
        if (result.availableProviders) {
          for (const opt of result.availableProviders) {
            if (opt.candidate) {
              result.providers[opt.provider.toLowerCase().trim()] =
                opt.candidate;
            }
          }
        }
      }
      rememberLimited(this.memLyrics, trackId, result, MEM_LYRICS_LIMIT);
      return result;
    }
    return this.memLyrics.get(trackId) || null;
  }

  async putLyrics(record: CachedLyricsRecord): Promise<void> {
    rememberLimited(this.memLyrics, record.trackId, record, MEM_LYRICS_LIMIT);

    await this.runTransaction("lyrics", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  async updateLyricsChecked(trackId: string): Promise<void> {
    const existing = await this.getLyrics(trackId);
    if (!existing) return;
    existing.lastCheckedAt = Date.now();
    delete existing.stale;
    await this.putLyrics(existing);
  }

  async markLyricsStale(trackIds: string[]): Promise<void> {
    for (const trackId of trackIds) {
      const existing = await this.getLyrics(trackId);
      if (!existing || existing.stale) continue;
      await this.putLyrics({ ...existing, stale: true, lastCheckedAt: 1 });
    }
  }

  async markAllLyricsStale(): Promise<void> {
    const keys = await this.runTransaction("lyrics", "readonly", (store) => {
      return new Promise<string[]>((resolve) => {
        const req = store.getAllKeys();
        req.onsuccess = () => resolve(req.result.map(String));
        req.onerror = () => resolve([]);
      });
    });
    await this.markLyricsStale(keys ?? Array.from(this.memLyrics.keys()));
  }

  async getTotalLyricsBytes(): Promise<number> {
    const result = await this.runTransaction("lyrics", "readonly", (store) => {
      return new Promise<number>((resolve) => {
        let total = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as CachedLyricsRecord;
            let recordBytes = 0;
            if (val.providers) {
              for (const cand of Object.values(val.providers)) {
                recordBytes += (cand.lyrics?.content?.length || 0) * 2;
              }
            } else {
              recordBytes = (val.rawLyrics?.length || 0) * 2;
            }
            total += recordBytes;
            cursor.continue();
          } else {
            resolve(total);
          }
        };
        req.onerror = () => resolve(0);
      });
    });

    if (result !== null && result !== undefined) {
      return result;
    }

    let total = 0;
    for (const item of this.memLyrics.values()) {
      let recordBytes = 0;
      if (item.providers) {
        for (const cand of Object.values(item.providers)) {
          recordBytes += (cand.lyrics?.content?.length || 0) * 2;
        }
      } else {
        recordBytes = (item.rawLyrics?.length || 0) * 2;
      }
      total += recordBytes;
    }
    return total;
  }

  async getArtist(id: string): Promise<CachedArtistRecord | null> {
    const mem = this.memArtists.get(id);
    if (mem) return mem;

    const result = await this.runTransaction("artists", "readonly", (store) => {
      return new Promise<CachedArtistRecord | null>((resolve) => {
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    });

    if (result) {
      rememberLimited(this.memArtists, id, result, MEM_ARTIST_LIMIT);
      return result;
    }
    return this.memArtists.get(id) || null;
  }

  async putArtist(record: CachedArtistRecord): Promise<void> {
    rememberLimited(this.memArtists, record.id, record, MEM_ARTIST_LIMIT);

    await this.runTransaction("artists", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  async updateArtistChecked(id: string): Promise<void> {
    const existing = await this.getArtist(id);
    if (!existing) return;
    existing.lastCheckedAt = Date.now();
    await this.putArtist(existing);
  }

  async getAnalysis(trackId: string): Promise<CachedAnalysisRecord | null> {
    const mem = this.memAnalyses.get(trackId);
    if (mem) return mem;

    const result = await this.runTransaction(
      "analyses",
      "readonly",
      (store) => {
        return new Promise<CachedAnalysisRecord | null>((resolve) => {
          const req = store.get(trackId);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        });
      },
    );

    if (result) {
      rememberLimited(this.memAnalyses, trackId, result, MEM_ANALYSIS_LIMIT);
      return result;
    }
    return this.memAnalyses.get(trackId) || null;
  }

  async putAnalysis(record: CachedAnalysisRecord): Promise<void> {
    rememberLimited(
      this.memAnalyses,
      record.trackId,
      record,
      MEM_ANALYSIS_LIMIT,
    );

    await this.runTransaction("analyses", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  async deleteAnalysis(trackId: string): Promise<void> {
    this.memAnalyses.delete(trackId);

    await this.runTransaction("analyses", "readwrite", (store) => {
      return new Promise<void>((resolve) => {
        const req = store.delete(trackId);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    });
  }

  async getJoinLog(id: string): Promise<CachedJoinLogRecord | null> {
    const mem = this.memJoins.get(id);
    if (mem) return mem;

    const result = await this.runTransaction("joins", "readonly", (store) => {
      return new Promise<CachedJoinLogRecord | null>((resolve) => {
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    });

    if (result) {
      this.memJoins.set(id, result);
      return result;
    }
    return this.memJoins.get(id) || null;
  }

  async putJoinLog(record: CachedJoinLogRecord): Promise<void> {
    this.memJoins.set(record.id, record);

    await this.runTransaction("joins", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  private rememberPlay(record: CachedPlayEventRecord): void {
    const existing = this.memPlays.findIndex((p) => p.id === record.id);
    if (existing >= 0) this.memPlays.splice(existing, 1);
    this.memPlays.push(record);
    if (this.memPlays.length > MEM_PLAY_LIMIT) {
      this.memPlays.splice(0, this.memPlays.length - MEM_PLAY_LIMIT);
    }
  }

  async putPlayEvent(record: CachedPlayEventRecord): Promise<void> {
    this.rememberPlay(record);

    await this.runTransaction("plays", "readwrite", (store) => {
      return new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    });
  }

  /**
   * The whole on-device play log, oldest first. Reads walk the
   * listenedAtMs index; where indexeddb is absent the memory copy
   * answers (it is the store there, session-scoped).
   */
  async getPlayEvents(): Promise<CachedPlayEventRecord[]> {
    const result = await this.runTransaction("plays", "readonly", (store) => {
      return new Promise<CachedPlayEventRecord[]>((resolve) => {
        const records: CachedPlayEventRecord[] = [];
        const req = store.index("listenedAtMs").openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            records.push(cursor.value as CachedPlayEventRecord);
            cursor.continue();
          } else {
            resolve(records);
          }
        };
        req.onerror = () => resolve([]);
      });
    });

    if (result !== null && result !== undefined) {
      return result;
    }

    return [...this.memPlays].sort((a, b) => a.listenedAtMs - b.listenedAtMs);
  }

  async getTotalArtistBytes(): Promise<number> {
    const result = await this.runTransaction("artists", "readonly", (store) => {
      return new Promise<number>((resolve) => {
        let total = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as CachedArtistRecord;
            total += JSON.stringify(val.data || {}).length * 2;
            cursor.continue();
          } else {
            resolve(total);
          }
        };
        req.onerror = () => resolve(0);
      });
    });

    if (result !== null && result !== undefined) {
      return result;
    }

    let total = 0;
    for (const item of this.memArtists.values()) {
      total += JSON.stringify(item.data || {}).length * 2;
    }
    return total;
  }

  async clearStore(
    storeName:
      | "tracks"
      | "audio"
      | "lyrics"
      | "artists"
      | "analyses"
      | "joins"
      | "plays",
  ): Promise<void> {
    if (storeName === "tracks") this.memTracks.clear();
    if (storeName === "audio") this.memAudio.clear();
    if (storeName === "lyrics") this.memLyrics.clear();
    if (storeName === "artists") this.memArtists.clear();
    if (storeName === "analyses") this.memAnalyses.clear();
    if (storeName === "joins") this.memJoins.clear();
    if (storeName === "plays") this.memPlays = [];

    await this.runTransaction(storeName, "readwrite", (store) => {
      return new Promise<void>((resolve) => {
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      await bestEffortAsync(async () => {
        const db = await this.dbPromise;
        db?.close();
      });
      this.dbPromise = null;
    }
  }

  async clearAll(): Promise<void> {
    this.memTracks.clear();
    this.memAudio.clear();
    this.memLyrics.clear();
    this.memArtists.clear();
    this.memAnalyses.clear();
    this.memJoins.clear();
    this.memPlays = [];
    await this.clearStore("audio");
    await this.clearStore("tracks");
    await this.clearStore("lyrics");
    await this.clearStore("artists");
    await this.clearStore("analyses");
    await this.clearStore("joins");
    await this.clearStore("plays");
  }
}

export const linerDb = new LinerDb();
