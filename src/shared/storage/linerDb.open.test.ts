import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// The bounded database open (0.1.21 fix, ported from the preview
// line's engine storage): a blocked or never-settling IndexedDB
// open rejects, named, inside LINER_DB_OPEN_TIMEOUT_MS instead of
// hanging every caller that awaits the database — DJ preparation
// among them. A failed open is never cached, and an established
// connection releases itself on versionchange instead of blocking
// the next instance's open.
//
// linerDb captures `typeof indexedDB` at construction, so the
// global is stubbed before the module is imported, with the fake
// open delegating to whichever script the running test installed.
// Every test leaves dbPromise null (failed opens and the
// versionchange release both drop it), so the singleton is clean
// for the next test.

interface FakeOpenRequest {
  result: unknown;
  error: unknown;
  onupgradeneeded: ((event: { oldVersion: number }) => void) | null;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onblocked: (() => void) | null;
}

function fakeRequest(): FakeOpenRequest {
  return {
    result: null,
    error: null,
    onupgradeneeded: null,
    onsuccess: null,
    onerror: null,
    onblocked: null,
  };
}

const harness = vi.hoisted(() => ({
  open: null as null | (() => unknown),
}));

vi.stubGlobal("indexedDB", {
  open: () => {
    if (!harness.open) throw new Error("no fake open scripted");
    return harness.open();
  },
});

const { linerDb, LINER_DB_OPEN_TIMEOUT_MS } = await import("./linerDb");

function openDb(): Promise<unknown> {
  return (linerDb as unknown as { open: () => Promise<unknown> }).open();
}

afterEach(() => {
  vi.useRealTimers();
  harness.open = null;
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("linerDb — the IndexedDB open is bounded and surfaces blocks", () => {
  it("rejects, named, when another connection blocks the open — and a later call retries", async () => {
    let opens = 0;
    harness.open = () => {
      opens += 1;
      const request = fakeRequest();
      queueMicrotask(() => request.onblocked?.());
      return request;
    };

    await expect(openDb()).rejects.toThrow(
      /blocked by another open connection/,
    );
    // The failed open was not cached: the next caller asks again,
    // against whatever connections exist then.
    await expect(openDb()).rejects.toThrow(/blocked/);
    expect(opens).toBe(2);
  });

  it("rejects, named, when the open never settles inside the bound — and closes a late handle", async () => {
    const request = fakeRequest();
    harness.open = () => request;

    vi.useFakeTimers();
    const pending = openDb();
    const assertion = expect(pending).rejects.toThrow(
      new RegExp(`timed out after ${LINER_DB_OPEN_TIMEOUT_MS} ms`),
    );
    await vi.advanceTimersByTimeAsync(LINER_DB_OPEN_TIMEOUT_MS);
    await assertion;

    // The open finally lands after the caller moved on: the late
    // handle is closed, not leaked.
    const close = vi.fn();
    request.result = { close };
    request.onsuccess?.();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("an established connection closes itself on versionchange and the next call re-opens", async () => {
    let opens = 0;
    const close = vi.fn();
    const db: Record<string, unknown> = { close };
    harness.open = () => {
      opens += 1;
      const request = fakeRequest();
      request.result = db;
      queueMicrotask(() => request.onsuccess?.());
      return request;
    };

    await expect(openDb()).resolves.toBe(db);
    (db.onversionchange as () => void)();
    expect(close).toHaveBeenCalledTimes(1);

    await expect(openDb()).resolves.toBe(db);
    expect(opens).toBe(2);
    // Leave the singleton clean for anything after this file.
    (db.onversionchange as () => void)();
  });
});
