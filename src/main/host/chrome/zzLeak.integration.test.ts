import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { chromiumTempEnv } from "../../../../tests/helpers/browserChromiumTemp";
import { chrome, engines, local, NO_CLIPBOARD, opening, serveChromeEngineSite, textOf, until } from "../../../../tests/helpers/chromeEngineSite";
import { createChromeEngine } from "./chromeEngine";
vi.setConfig({ testTimeout: 90_000 });
serveChromeEngineSite();
const say = (o: unknown) => process.stderr.write(`LEAK ${JSON.stringify(o)}\n`);
const ls = (d: string): string[] => { try { return (readdirSync(d, { recursive: true }) as string[]).map(String).sort(); } catch (e) { return [`!${(e as NodeJS.ErrnoException).code}`]; } };
const holders = (name: string) => { try { return execFileSync("/bin/ps", ["eww", "-axo", "pid,ppid,etime,command"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").filter((l) => l.includes(name) && !l.includes("/bin/ps")).map((l) => l.trim().replace(/\/Applications\/Google Chrome.app\/Contents\/(Frameworks\/Google Chrome Framework.framework\/Versions\/[\d.]+\/)?/, "").slice(0, 130)); } catch (e) { return [String(e).slice(0, 100)]; } };
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const burners = Number(process.env.LEAK_BURNERS ?? "0");
const running: ReturnType<typeof spawn>[] = [];
beforeAll(() => { for (let i = 0; i < burners; i++) running.push(spawn(process.execPath, ["-e", "const e=Date.now()+300000;while(Date.now()<e);"], { stdio: "ignore" })); });
afterAll(async () => { await Promise.all(running.map((c) => new Promise((r) => { c.once("exit", r); c.kill("SIGKILL"); }))); });
const rounds = Number(process.env.LEAK_ROUNDS ?? "10");
it.each(Array.from({ length: rounds }, (_, i) => i))("round %i", async (i) => {
  const base = mkdtempSync(join(tmpdir(), "zz-home-"));
  const tag = base.split("/").pop() as string;
  const home = join("/System/Volumes/Data", realpathSync(base));
  const data = join(home, "Library", "Application Support", "infinitary");
  const freshRound = i % 5 !== 0;
  let stop: () => void = () => undefined;
  const stopped = new Promise<void>((r) => { stop = r; });
  const engine = createChromeEngine({
    kept: true,
    ...(freshRound ? { fresh: { stopped: () => stop() }, policy: async () => ({ debugging: true, extensions: [] }) } : {}),
    executable: () => chrome, platform: process.platform,
    profileDir: join(data, freshRound ? "task-browser-profiles/chrome-1" : "task-browser-chrome-kept"),
    downloadsDir: join(data, "downloads"),
    env: () => ({ ...chromiumTempEnv(), CFFIXED_USER_HOME: home }),
    clipboard: NO_CLIPBOARD, log: () => undefined,
  });
  engines.push(engine);
  const { open } = await opening();
  const page = await engine.open(freshRound ? { ...open, installedOnly: true } : open);
  await page.load(local("/kept-an-hour"));
  expect(await until(() => textOf(page, "your account"))).toBe("your account");
  if (i === 0) say({ i, during: holders(tag) });
  page.close();
  if (freshRound) await stopped; else await engine.stop();
  // As tests/helpers/scratchDirs.ts removes it, at once.
  const t0 = performance.now(); let err: string | undefined;
  try { rmSync(base, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { err = String(e).slice(0, 160); }
  const ms = Math.round(performance.now() - t0);
  const left = existsSync(base) ? ls(base) : [];
  const live = holders(tag);
  say({ i, freshRound, ms, err, left: left.slice(0, 40), n: left.length, live });
  let last = left.join("\n"), alive = live.length;
  const until5 = performance.now() + 4000;
  while (performance.now() < until5) {
    const now = existsSync(base) ? ls(base) : [];
    if (now.join("\n") !== last) { say({ i, at: Math.round(performance.now() - t0), tree: now.slice(0, 40), n: now.length }); last = now.join("\n"); }
    if (alive) { const h = holders(tag); if (h.length !== alive) { say({ i, at: Math.round(performance.now() - t0), live: h }); alive = h.length; } }
    await nap(20);
  }
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 1000 });
});
