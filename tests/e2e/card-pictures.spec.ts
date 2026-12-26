import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  FIRSTMATE_FAILURE_TITLE,
  firstmateFailureCard,
  firstmateRefusedCard,
} from "../../src/core/orchestrator/hostCards";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { starterFor } from "./starters";
import { scratchDir } from "../helpers/scratchDirs";
import { resizeWindow } from "./layout";
import { launchApp } from "./launch";
import { heroShot, regionShot } from "./pictures";
import { shownCard, shownEntry } from "./stack";
import { setThemeViaSettings } from "./theme";

const model = starterFor("openai-codex", "high");
const other = starterFor("openai-codex", "medium");
const error = `Codex ${model}: Codex error: The '${model}' model is not supported when using Codex with a ChatGPT account.`;
const named = (id: string) => {
  const [family = "", version = "", tier = ""] = id.split("-");
  return `${family.toUpperCase()}-${version} ${tier.charAt(0).toUpperCase()}${tier.slice(1)}`;
};
const cards = {
  before: firstmateFailureCard(error),
  after: firstmateRefusedCard({
    model: named(model),
    provider: "Codex",
    error,
    other: { provider: "openai-codex", id: other, name: named(other) },
  }),
};

test("photographs the card before and after", async () => {
  test.setTimeout(180_000);
  for (const [name, card] of Object.entries(cards)) {
    const userDataDir = scratchDir("infinitary-hero-");
    const db = openDatabase(userDataDir);
    new CardStore(db).upsert({ ...card, createdAt: Date.now() });
    db.close();
    const launched = await launchApp({ withMockProvider: true, userDataDir });
    const { page, app } = launched;
    try {
      await resizeWindow(app, page, { width: 1280, height: 800 });
      await expect(shownCard(page, FIRSTMATE_FAILURE_TITLE)).toBeVisible();
      const dir = test.info().outputPath("pictures");
      mkdirSync(dir, { recursive: true });
      for (const theme of ["light", "dark"] as const) {
        await setThemeViaSettings(page, theme);
        await expect(shownCard(page, FIRSTMATE_FAILURE_TITLE)).toBeVisible();
        await regionShot(shownEntry(page), `${dir}/${name}-${theme}.png`);
      }
      if (name === "after")
        await heroShot(app, page, {
          region: shownEntry(page),
          name: "refused-firstmate-model",
          dir,
        });
    } finally {
      await launched.close();
    }
  }
  throw new Error("pictures taken");
});
