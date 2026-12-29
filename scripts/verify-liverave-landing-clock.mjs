// Isolated clock regression for the actual DjSession methods, without
// importing the session, player stores, track sources or external services.
// Run: node scripts/verify-liverave-landing-clock.mjs (after dependency install).
// The VM models audio time and wall timer callbacks; it is not an Electron test.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(
  new URL("../src/features/mixer/engine/djSession.ts", import.meta.url),
  "utf8",
);
const parsed = ts.createSourceFile(
  "djSession.ts",
  source,
  ts.ScriptTarget.Latest,
  true,
);
const session = parsed.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === "DjSession",
);
const methods = ["beginBlendLanding", "pause", "resume"].map((name) => {
  const method = session?.members.find(
    (node) =>
      ts.isMethodDeclaration(node) && node.name.getText(parsed) === name,
  );
  if (!method) throw new Error("missing method " + name);
  return method.getText(parsed).replace(/^private /, "");
});
const fields = ["joinTokenCounter", "joinPauseGeneration"].map((name) => {
  const field = session?.members.find(
    (node) =>
      ts.isPropertyDeclaration(node) && node.name.getText(parsed) === name,
  );
  if (!field) throw new Error("missing field " + name);
  return field.getText(parsed).replace(/^private /, "");
});
const code = stripTypeScriptTypes(
  "class Probe {" + [...fields, ...methods].join("\n") + "}",
  { mode: "transform" },
);
const sandbox = vm.createContext(
  {},
  { codeGeneration: { strings: false, wasm: false } },
);
const results = vm.runInContext(
  code +
    String.raw`
  const TICK_MS = 250;
  const usePlayerStore = {getState: () => ({setStatus() {}})};
  function fixture() {
    const probe = new Probe();
    const context = {
      currentTime: 0, state: "running",
      suspend() { this.state = "suspended"; return Promise.resolve(); },
      resume() { this.state = "running"; return Promise.resolve(); },
    };
    probe.context = context;
    const timers = [];
    let landings = 0;
    probe.completeJoin = () => { landings++; probe.activeJoin = null; };
    probe.after = (delay, run) => { timers.push({delay, run}); };
    const begin = () => probe.beginBlendLanding({},1,{blendStartCtxTime:0, blendEndCtxTime:8},[],null,0);
    const fire = () => { const timer = timers.shift(); if (timer) timer.run(); return timer; };
    return {probe, context, timers, begin, fire, landings: () => landings};
  }
  function test(name, run) {
    try { run(); return {name, passed:true}; }
    catch(error) { return {name, passed:false, error:String(error.message)}; }
  }
  function expect(condition, message) { if (!condition) throw new Error(message); }
  [
    test("normal completion and stale callback land once", () => {
      const f=fixture(); f.begin(); f.context.currentTime=8;
      const first=f.fire(); expect(first.delay===8000,"wrong wall delay");
      expect(f.landings()===1,"did not land"); first.run();
      expect(f.landings()===1,"landed twice");
    }),
    test("pause remains suspended after the wall deadline", () => {
      const f=fixture(); f.begin(); f.context.currentTime=4; f.probe.pause(); f.fire();
      expect(f.landings()===0,"landed while the audio clock is suspended at 4 of 8 seconds");
      expect(f.timers.length===1,"did not keep a single pending completion");
      f.probe.resume(); f.fire(); expect(f.landings()===0,"landed immediately after resume");
      f.context.currentTime=8; f.fire(); expect(f.landings()===1,"did not land at the audio deadline");
    }),
    test("pause and resume before the initial wall deadline", () => {
      const f=fixture(); f.begin(); f.context.currentTime=2; f.probe.pause(); f.probe.resume();
      f.context.currentTime=4; f.fire();
      expect(f.landings()===0,"landed after resume before audio reached blend end");
      f.context.currentTime=8; f.fire(); expect(f.landings()===1,"did not land at the audio deadline");
    }),
    test("external suspension detected at completion", () => {
      const f=fixture(); f.begin(); f.context.currentTime=4; f.context.state="suspended"; f.fire();
      expect(f.landings()===0,"landed during external suspension");
      f.context.state="running"; f.fire(); expect(f.landings()===0,"landed before audio resumed to end");
      f.context.currentTime=8; f.fire(); expect(f.landings()===1,"did not land after resumed audio time");
    }),
    test("superseded join cannot land", () => {
      const f=fixture(); f.begin(); f.begin(); f.context.currentTime=8; f.fire();
      expect(f.landings()===0,"old token landed"); f.fire(); expect(f.landings()===1,"new token did not land");
    }),
    test("closed context does not land or rearm", () => {
      const f=fixture(); f.begin(); f.context.state="closed"; f.fire();
      expect(f.landings()===0 && f.timers.length===0,"closed context landed or rearmed");
    }),
  ];
`,
  sandbox,
  { timeout: 1000 },
);
console.log(
  JSON.stringify({ passed: results.every((r) => r.passed), results }, null, 2),
);
process.exitCode = results.every((r) => r.passed) ? 0 : 1;
