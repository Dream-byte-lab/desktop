import { describe, it, expect, beforeEach, vi } from "vitest";
import type { CachedLyricsRecord } from "@/shared/storage/linerDb";
import type {
  LyricsCandidate,
  LyricsSyncLevel,
} from "@/shared/contracts/lyrics";

// Wave 4 (wrong-lyrics remedy): the per-track provider pick and
// wrong-source mark that ride CachedLyricsItem, and the pure resolver
// the fetch uses to decide what to display.
//
// Architecture note: the pre-fold cache persisted its own items to
// localStorage; the held-lyrics architecture keeps the cache in memory
// and makes the linerDb lyrics record the durable store, so the
// round-trip test below goes through that record instead of a
// localStorage item. The pinned semantics are unchanged.

const db = vi.hoisted(() => ({
  records: new Map<string, CachedLyricsRecord>(),
}));

vi.mock("@/shared/storage/linerDb", () => ({
  linerDb: {
    getLyrics: async (id: string) => db.records.get(id) ?? null,
    putLyrics: async (record: CachedLyricsRecord) => {
      db.records.set(record.trackId, record);
    },
    deleteLyrics: async (id: string) => {
      db.records.delete(id);
    },
    updateLyricsChecked: async () => undefined,
    markLyricsStale: async () => undefined,
    markAllLyricsStale: async () => undefined,
  },
}));

import {
  lyricsCache,
  resolveDisplayedCachedCandidate,
} from "@/shared/lyrics/store/lyricsCache";
import { readHeldLyrics } from "@/shared/lyrics/store/lyricsLibrary";
import type { LyricsProviderOption } from "@/shared/lyrics/store/lyricsStore";

function makeCandidate(
  provider: string,
  syncLevel: LyricsSyncLevel,
  qualityTotal = 80,
  content = "[00:01.00] test lyrics",
): LyricsCandidate {
  return {
    provider,
    contentKind:
      syncLevel === "word_level" || syncLevel === "syllable_level"
        ? "word_synced"
        : syncLevel === "line_level"
          ? "line_synced"
          : "plain",
    syncLevel,
    quality: {
      total: qualityTotal,
      match: 20,
      content: 30,
      sync: 30,
      source: 0,
      reasons: [],
    },
    lyrics: {
      format: "lrc",
      content,
    },
  };
}

function opt(candidate: LyricsCandidate): LyricsProviderOption {
  return {
    provider: candidate.provider,
    syncLevel: candidate.syncLevel,
    quality: candidate.quality.total,
    candidate,
  };
}

const alpha = makeCandidate("Alpha", "word_level", 90, "[00:01.00] alpha");
const beta = makeCandidate("Beta", "line_level", 70, "[00:01.00] beta");

describe("lyricsCache pick / wrong-mark fields", () => {
  beforeEach(() => {
    db.records.clear();
    lyricsCache.clear();
  });

  it("rememberUserProvider stores the normalized key on the item", () => {
    lyricsCache.set("pick-1", alpha, [opt(alpha), opt(beta)]);
    lyricsCache.rememberUserProvider("pick-1", " Beta ");
    expect(lyricsCache.get("pick-1")?.userProvider).toBe("beta");
  });

  it("rememberUserProvider is a no-op without a cached item", () => {
    expect(() =>
      lyricsCache.rememberUserProvider("missing", "Beta"),
    ).not.toThrow();
    expect(lyricsCache.get("missing")).toBeNull();
  });

  it("the pick survives a later set() with a new best candidate", () => {
    lyricsCache.set("pick-2", alpha, [opt(alpha), opt(beta)]);
    lyricsCache.rememberUserProvider("pick-2", "Beta");
    const fresher = makeCandidate(
      "Alpha",
      "word_level",
      95,
      "[00:01.00] alpha v2",
    );
    lyricsCache.set("pick-2", fresher, [opt(fresher), opt(beta)]);
    expect(lyricsCache.get("pick-2")?.userProvider).toBe("beta");
  });

  it("the pick and the mark survive a later setProvider()", () => {
    lyricsCache.set("pick-3", alpha, [opt(alpha), opt(beta)]);
    lyricsCache.rememberUserProvider("pick-3", "Beta");
    lyricsCache.markWrongProvider("pick-3", "Alpha");
    lyricsCache.setProvider(
      "pick-3",
      makeCandidate("Gamma", "line_level", 60, "[00:01.00] gamma"),
    );
    const item = lyricsCache.get("pick-3");
    expect(item?.userProvider).toBe("beta");
    expect(item?.wrongProvider?.provider).toBe("alpha");
  });

  it("markWrongProvider records provider + time; a later mark replaces it", () => {
    lyricsCache.set("mark-1", alpha, [opt(alpha), opt(beta)]);
    lyricsCache.markWrongProvider("mark-1", "Alpha");
    const first = lyricsCache.get("mark-1")?.wrongProvider;
    expect(first?.provider).toBe("alpha");
    expect(typeof first?.markedAt).toBe("number");

    lyricsCache.markWrongProvider("mark-1", "Beta");
    expect(lyricsCache.get("mark-1")?.wrongProvider?.provider).toBe("beta");
  });

  it("clearWrongProvider removes the mark and is safe to repeat", () => {
    lyricsCache.set("mark-2", alpha, [opt(alpha), opt(beta)]);
    lyricsCache.markWrongProvider("mark-2", "Alpha");
    lyricsCache.clearWrongProvider("mark-2");
    expect(lyricsCache.get("mark-2")?.wrongProvider).toBeUndefined();
    expect(() => lyricsCache.clearWrongProvider("mark-2")).not.toThrow();
  });

  it("both fields survive a round-trip through the durable lyrics record", async () => {
    // a record written by an earlier session: this cache has never
    // held the track in memory, yet the held read must surface the
    // Wave 4 fields intact, and the resolver must honour them exactly
    // as it honours the in-memory fields
    db.records.set("stored-1", {
      trackId: "stored-1",
      syncLevel: alpha.syncLevel,
      quality: alpha.quality.total,
      activeProvider: alpha.provider,
      availableProviders: [opt(alpha), opt(beta)],
      rawLyrics: alpha.lyrics.content,
      rawFormat: alpha.lyrics.format,
      candidate: alpha,
      lastCheckedAt: Date.now(),
      updatedAt: Date.now(),
      userProvider: "beta",
      wrongProvider: { provider: "alpha", markedAt: 123 },
    });
    const held = await readHeldLyrics("stored-1");
    expect(held?.userProvider).toBe("beta");
    expect(held?.wrongProvider).toEqual({ provider: "alpha", markedAt: 123 });
    expect(
      resolveDisplayedCachedCandidate({
        candidate: held!.candidate,
        availableProviders: held!.availableProviders,
        userProvider: held!.userProvider,
        wrongProvider: held!.wrongProvider,
      }),
    ).toBe(beta);
  });
});

describe("resolveDisplayedCachedCandidate", () => {
  const options = [opt(alpha), opt(beta)];

  it("returns the stored candidate when neither field is set", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: options,
      }),
    ).toBe(alpha);
  });

  it("honours the pick over the stored best", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: options,
        userProvider: "beta",
      }),
    ).toBe(beta);
  });

  it("an explicit pick of the marked source still wins", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: options,
        userProvider: "alpha",
        wrongProvider: { provider: "alpha", markedAt: 1 },
      }),
    ).toBe(alpha);
  });

  it("a pick whose provider is absent from the assembly is inert", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: options,
        userProvider: "gamma",
      }),
    ).toBe(alpha);
  });

  it("passes over a marked stored candidate for the best unmarked option", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: options,
        wrongProvider: { provider: "alpha", markedAt: 1 },
      }),
    ).toBe(beta);
  });

  it("still returns the marked candidate when it is the sole source", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        availableProviders: [opt(alpha)],
        wrongProvider: { provider: "alpha", markedAt: 1 },
      }),
    ).toBe(alpha);
    expect(
      resolveDisplayedCachedCandidate({
        candidate: alpha,
        wrongProvider: { provider: "alpha", markedAt: 1 },
      }),
    ).toBe(alpha);
  });

  it("leaves an unmarked stored candidate alone even with a mark elsewhere", () => {
    expect(
      resolveDisplayedCachedCandidate({
        candidate: beta,
        availableProviders: options,
        wrongProvider: { provider: "alpha", markedAt: 1 },
      }),
    ).toBe(beta);
  });
});
