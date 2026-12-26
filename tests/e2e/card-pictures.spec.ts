import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { FIRSTMATE_FAILURE_TITLE } from "../../src/core/orchestrator/hostCards";
import { waitForFirstmateIdle } from "./crew";
import { resizeWindow } from "./layout";
import { launchApp } from "./launch";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { regionShot } from "./pictures";
import { promptInput } from "./prompt";
import {
  REFUSED_MODEL,
  REFUSED_MODEL_MARKER,
  refusedModel,
  SERVED_MODEL,
} from "./scenarios/refusedModel";
import { shownCard, shownEntry } from "./stack";
import { setThemeViaSettings } from "./theme";

test("photographs the first mate's failure card after three refusals", async () => {
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [refusedModel],
    modelsJson: (port) => {
      const config = JSON.parse(mockModelsJson(port));
      Object.assign(config.providers[MOCK_PROVIDER_ID], {
        name: "Codex",
        models: [REFUSED_MODEL, SERVED_MODEL].map((model) => ({
          ...model,
          input: ["text", "image"],
        })),
      });
      return JSON.stringify(config);
    },
  });
  const { page, app } = launched;
  try {
    await resizeWindow(app, page, { width: 1280, height: 800 });
    await page.evaluate((model) => window.infinitary.settings.setFirstmateModel(model), {
      provider: MOCK_PROVIDER_ID,
      id: REFUSED_MODEL.id,
    });
    await waitForFirstmateIdle(page);
    for (const [at, words] of ["which tasks are open?", "are you there?", "hello?"].entries()) {
      await promptInput(page).fill(`${REFUSED_MODEL_MARKER}: ${words}`);
      await promptInput(page).press("Enter");
      await expect
        .poll(
          () =>
            (launched.mockProvider?.requestBodies() ?? []).filter((body) =>
              body.includes(REFUSED_MODEL_MARKER),
            ).length,
        )
        .toBe(at + 1);
      await expect(shownCard(page, FIRSTMATE_FAILURE_TITLE)).toBeVisible();
    }
    await waitForFirstmateIdle(page);
    const dir = test.info().outputPath("pictures");
    mkdirSync(dir, { recursive: true });
    for (const theme of ["light", "dark"] as const) {
      await setThemeViaSettings(page, theme);
      await expect(shownCard(page, FIRSTMATE_FAILURE_TITLE)).toBeVisible();
      await regionShot(shownEntry(page), `${dir}/refused-card-${theme}.png`);
    }
  } finally {
    await launched.close();
  }
  // Only a failed run's output is kept as an artifact, and this run is for its pictures.
  throw new Error("pictures taken");
});
