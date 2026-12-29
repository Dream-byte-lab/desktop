// Runtime smoke test: render the real liveRave planner/mixer through Chromium
// Web Audio using original diagnostic tones (not music or downloaded media).
// Run: CHROMIUM_PATH=/path/to/chromium node scripts/verify-liverave-web-audio.mjs
// Requires Chromium and Node with node:module.stripTypeScriptTypes (tested Node 24).
// This is NOT an Electron, full DjSession, hardware, or musical-quality test.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";

const engine = fileURLToPath(
  new URL("../src/features/mixer/engine/", import.meta.url),
);
const profile = await mkdtemp(join(tmpdir(), "liverave-web-audio-"));
const browserModule = String.raw`
const report = {};
try {
  const { TwoDeckMixer } = await import("/engine/twoDeckMixer.js");
  const { authorRecipe } = await import("/engine/transitionPlanner.js");
  const { analyseTrack } = await import("/engine/analyseTrack.js");
  const sampleRate = 48000;
  const frequencyA = 440, frequencyB = 880;
  const analysis = (hash, drops = [], bpm = 120) => ({
    beatMap: { bpm, firstBeatSec: 0, beatsPerBar: 4, durationSec: 90 },
    tempoConfidence: 0.95, energyCurve: [], drops,
    key: { tonic: "C", mode: "major", pitchClass: 0, camelot: "8B", confidence: 0.9 },
    vocalRanges: [], loudness: 0.2, analysisVersion: 2, audioHash: hash,
  });
  const outgoing = analysis("synthetic-a");
  const incoming = analysis("synthetic-b", [{timeSec: 16, beat: 32, strength: 2}]);
  const recipe = authorRecipe({outgoing, outgoingPositionSec: 60, incoming});
  if (!recipe || recipe.overlap.durationMs <= 0) throw new Error("no authored blend for clean fixture");

  function tone(ctx, hz, seconds) {
    const buffer = ctx.createBuffer(1, Math.ceil(seconds * sampleRate), sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = 0.12 * Math.sin(2 * Math.PI * hz * i / sampleRate);
    return buffer;
  }
  function amplitude(samples, from, to, frequency) {
    const start = Math.floor(from * sampleRate), end = Math.floor(to * sampleRate);
    let sine = 0, cosine = 0, squares = 0, peak = 0;
    for (let i = start; i < end; i++) {
      const x = samples[i], phase = 2 * Math.PI * frequency * i / sampleRate;
      sine += x * Math.sin(phase); cosine += x * Math.cos(phase);
      squares += x * x; peak = Math.max(peak, Math.abs(x));
    }
    return { amplitude: 2 * Math.hypot(sine, cosine) / (end - start),
             rms: Math.sqrt(squares / (end - start)), peak };
  }
  async function render(fader = 0, trimB = 1, incomingAnalysis = incoming, authored = recipe) {
    const ctx = new OfflineAudioContext(1, sampleRate * 20, sampleRate);
    const mixer = new TwoDeckMixer(ctx);
    mixer.master.gain.value = 0.7;
    mixer.setCrossfade(fader);
    mixer.setDeckTrim(1, trimB);
    const first = mixer.playNow(tone(ctx, frequencyA, 90), 60);
    const times = mixer.performRecipe(tone(ctx, frequencyB, 40), authored, {outgoing, incoming: incomingAnalysis});
    const start = times.blendStartCtxTime, end = times.blendEndCtxTime;
    if (!(end > start && start > first && end + 5 < 20)) throw new Error("unexpected overlap timing");
    const rendered = await ctx.startRendering();
    const samples = rendered.getChannelData(0);
    const measure = (time, targetB = frequencyB) => ({
      A: amplitude(samples, time - 0.10, time + 0.10, frequencyA).amplitude,
      B: amplitude(samples, time - 0.10, time + 0.10, targetB).amplitude,
      rms: amplitude(samples, time - 0.10, time + 0.10, frequencyA).rms,
    });
    let minimumRms = Infinity, peak = 0;
    for (let t = first + 0.2; t + 0.10 < end + 0.5; t += 0.10) {
      const window = amplitude(samples, t, t + 0.10, frequencyA);
      minimumRms = Math.min(minimumRms, window.rms); peak = Math.max(peak, window.peak);
    }
    const bRate = authored.overlap.bpmA / authored.overlap.bpmB;
    return {first, start, end, before: measure(start - 0.5), middle: measure((start + end) / 2, frequencyB * bRate),
            after: measure(end + 4.5), minimumRms, peak, expectedBRate: bRate};
  }
  const center = await render(), left = await render(-1), right = await render(1), trimmed = await render(0, 0.5);
  const incoming125 = analysis("synthetic-125", [{timeSec: 15.36, beat: 32, strength: 2}], 125);
  const recipe125 = authorRecipe({outgoing, outgoingPositionSec: 60, incoming: incoming125});
  if (!recipe125 || recipe125.overlap.durationMs <= 0) throw new Error("no blend for 120 to 125 BPM");
  const matched = await render(0, 1, incoming125, recipe125);
  report.tempoMatchedRender = matched;

  function pulseTrain(bpm, firstBeatSec, subdivisions = 1) {
    const rate = 44100, samples = new Float32Array(rate * 40), step = 60 / bpm / subdivisions;
    for (let beat = 0, t = firstBeatSec; t < 40; beat++, t = firstBeatSec + beat * step) {
      const at = Math.round(t * rate), amp = beat % (4 * subdivisions) === 0 ? 0.9
        : beat % subdivisions === 0 ? 0.6 : 0.4;
      for (let n = 0; n < 512 && at + n < samples.length; n++) {
        samples[at + n] += amp * Math.exp(-n / 60) * Math.sin(2 * Math.PI * 180 * n / rate);
      }
    }
    const detected = analyseTrack(samples, rate, {depth: "fast"});
    const map = detected?.beatMap;
    const interval = 60 / bpm;
    const phaseError = map ? Math.abs((map.firstBeatSec - firstBeatSec) -
      Math.round((map.firstBeatSec - firstBeatSec) / interval) * interval) : null;
    const anchors = map?.grid?.anchors ?? [];
    return {expectedBpm: bpm, subdivisions, detectedBpm: map?.bpm ?? null,
      detectedFirstBeatSec: map?.firstBeatSec ?? null, phaseError, anchors: anchors.length,
      gridConfidence: map?.grid?.confidence ?? null, tempoConfidence: detected?.tempoConfidence ?? null};
  }
  // The subdivided 90 BPM case is deliberately observational. A detector can
  // select double time, so report its tempo/grid rather than hiding it or
  // pretending the clean-fixture checks establish general accuracy.
  report.beatDetection = [pulseTrain(120, 0.25), pulseTrain(126, 0.10), pulseTrain(90, 0.25, 2)];
  report.recipe = { preset: recipe.preset, overlapMs: recipe.overlap.durationMs,
    leadInSec: recipe.leadInSec, rateA: recipe.overlap.rateA, bpmA: recipe.overlap.bpmA,
    bpmB: recipe.overlap.bpmB, beatmatched: recipe.overlap.beatmatched };
  report.center = center; report.left = left; report.right = right; report.trimmed = trimmed;
  const heard = 0.005, silent = 0.001;
  report.checks = {
    authoredOverlap: center.end > center.start,
    outgoingDeckBefore: center.before.A > heard && center.before.B < silent,
    bothDecksDuring: center.middle.A > heard && center.middle.B > heard,
    incomingDeckAfter: center.after.B > heard && center.after.A < silent,
    noSilentWindow: center.minimumRms > 0.005,
    peakBelowClipping: center.peak < 0.99,
    crossfaderLeft: left.middle.A > heard && left.middle.B < silent,
    crossfaderRight: right.middle.B > heard && right.middle.A < silent,
    incomingTrimEffective: trimmed.middle.B > heard && trimmed.middle.B < center.middle.B * 0.75,
    tempoMatchedRender: Math.abs(matched.expectedBRate - 0.96) < 0.001 &&
      matched.middle.A > heard && matched.middle.B > heard && matched.after.B > heard,
    cleanBeatDetection: report.beatDetection.slice(0, 2).every((case_) =>
      case_.detectedBpm !== null && Math.abs(case_.detectedBpm - case_.expectedBpm) < 2 &&
      case_.phaseError !== null && case_.phaseError < 0.1 && case_.anchors > 0),
  };
  report.passed = Object.values(report.checks).every(Boolean);
} catch (error) {
  report.passed = false;
  report.error = String(error && error.stack || error);
}
report.engine = navigator.userAgent;
await fetch("/result", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(report)});
`;

let settle;
const result = new Promise((resolve) => {
  settle = resolve;
});
const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><meta charset=utf-8><script type=module src=/harness.js></script>",
      );
    } else if (request.method === "GET" && request.url === "/harness.js") {
      response.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
      });
      response.end(browserModule);
    } else if (
      request.method === "GET" &&
      /^\/engine\/[A-Za-z0-9_.-]+\.js$/.test(request.url ?? "")
    ) {
      const name = request.url.slice("/engine/".length).replace(/\.js$/, ".ts");
      const source = await readFile(join(engine, name), "utf8");
      const js = stripTypeScriptTypes(source, { mode: "transform" }).replace(
        /(\bfrom\s*|\bimport\s*)(["'])(\.\/[A-Za-z0-9_.-]+)\2/g,
        (_, keyword, quote, dependency) =>
          keyword + quote + dependency + ".js" + quote,
      );
      response.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
      });
      response.end(js);
    } else if (request.method === "POST" && request.url === "/result") {
      let body = "";
      for await (const chunk of request) body += chunk;
      response.writeHead(200);
      response.end("ok");
      settle(JSON.parse(body));
    } else {
      response.writeHead(404);
      response.end();
    }
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
    settle({ passed: false, error: String(error) });
  }
});

let browser;
let timeout;
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  browser = spawn(
    process.env.CHROMIUM_PATH || "chromium",
    [
      "--headless",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required",
      "--mute-audio",
      "--user-data-dir=" + profile,
      "http://127.0.0.1:" + server.address().port,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  let stderr = "";
  browser.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  browser.once("error", (error) =>
    settle({ passed: false, error: String(error) }),
  );
  browser.once("exit", (code) =>
    settle({ passed: false, error: "Chromium exited " + code, stderr }),
  );
  timeout = setTimeout(
    () =>
      settle({
        passed: false,
        error: "browser verification timed out",
        stderr,
      }),
    90000,
  );
  const report = await result;
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.passed ? 0 : 1;
} finally {
  clearTimeout(timeout);
  browser?.kill();
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
