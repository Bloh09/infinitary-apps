// Lab: does a click sent soon after a page loads reach it in the built-in task browser?
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, BrowserWindow } from "electron";
import { createTaskBrowserHost } from "@labroot/src/main/host/taskBrowser";

const OUT = process.env.LAB_OUT ?? "lab-out";
const LABEL = process.env.LAB_LABEL ?? "run";
mkdirSync(OUT, { recursive: true });
const log = (text: string) => {
  appendFileSync(join(OUT, `${LABEL}.log`), `${text}\n`);
  process.stdout.write(`${text}\n`);
};
app.setPath("userData", join(OUT, `userdata-${LABEL}`));
app.on("window-all-closed", () => {});
const PAGE = `<!doctype html><title>Page</title><style>body{font:18px sans-serif}</style><button id="b">Buy</button><script>window.got=0;window.first=0;requestAnimationFrame(()=>{first=performance.now()});b.onclick=()=>{got++}</script>`;
const serve = async (page: string) => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as { port: number }).port;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const port = await serve(PAGE);
  const guard = await serve("");
  const noop = () => undefined;
  const page = await createTaskBrowserHost().open({
    viewport: { width: 1280, height: 800 }, allow: () => true,
    proxy: { host: "127.0.0.1", port: guard, username: "lab", password: "lab" },
    onRefused: noop, onDownload: noop, onNavigated: noop, onLoadFailed: noop, onDialog: noop, onFileChooser: noop, onPicker: noop,
    onPopup: noop, onPageError: noop, onConsole: noop, onNetwork: noop, onGone: (r: string) => log(`gone ${r}`), onClosed: noop, onAsk: async () => false,
  } as never);
  const win = BrowserWindow.getAllWindows().at(-1);
  if (!win) throw new Error("no window");
  const rounds = Number(process.env.LAB_ROUNDS ?? 20);
  const say = (js: string) => win.webContents.executeJavaScript(js);
  // Chromium slows a window that is never shown once its page has drawn many frames that change it.
  const slow = async () => {
    await say("window.gap=0;let last=0,n=0;const draw=(now)=>{document.body.style.opacity=n++%2?1:.9;if(last)gap=now-last;last=now;requestAnimationFrame(draw)};requestAnimationFrame(draw);0");
    const end = Date.now() + 25_000;
    while (Date.now() < end && !((await say("gap")) > 500)) await sleep(200);
    return Math.round(await say("gap"));
  };
  for (const pace of ["full", "slowed"] as const) {
    for (const wait of [0, 25, 100, 300, 600, 1500]) {
      let lost = 0;
      let slowedPages = 0;
      const took: number[] = [];
      const firsts: number[] = [];
      for (let i = 0; i < rounds; i++) {
        if (pace === "slowed" && (await slow()) > 500) slowedPages++;
        const loaded = await page.load(`http://127.0.0.1:${port}/${pace}-${wait}-${i}`);
        if (!loaded.ok) throw new Error(`load failed ${JSON.stringify(loaded)}`);
        const node = (await page.nodes()).find((n) => n.name === "Buy" && n.target);
        if (!node?.target) throw new Error("no button");
        if (wait) await sleep(wait);
        const box = await page.box(node.target);
        if (!box) throw new Error("no box");
        const started = performance.now();
        await page.click({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        took.push(performance.now() - started);
        await sleep(pace === "slowed" ? 1200 : 150);
        if ((await say("got")) !== 1) lost++;
        firsts.push(await say("first"));
      }
      const mid = (list: number[]) => [...list].sort((x, y) => x - y)[Math.floor(rounds / 2)]?.toFixed(0);
      log(`CLICKLAB ${LABEL} pace=${pace} wait=${wait} lost=${lost}/${rounds} click median=${mid(took)}ms first frame median=${mid(firsts)}ms slowed before the load=${slowedPages}`);
    }
  }
  page.close();
  log("done");
  app.exit(0);
}
void app.whenReady().then(main).catch((error) => { log(`lab failed ${error?.stack ?? error}`); app.exit(2); });
setTimeout(() => { log("lab over its limit"); app.exit(3); }, 780_000);
