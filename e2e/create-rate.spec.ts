import { devices, expect, test, type Page, type TestInfo } from "@playwright/test";

const alloyRecipe = "create:mixing/andesite_alloy";

function screenshot(page: Page, testInfo: TestInfo, name: string) {
  return page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
}

function itemRow(page: Page, id: string) {
  return page.locator(".item-option").filter({ has: page.locator(`[data-item-id="${id}"]`) });
}

async function openChainTarget(page: Page, name: string, id: string, touch = false) {
  const open = page.getByRole("button", { name: "Plan chain" });
  if (touch) await open.tap();
  else await open.click();
  const picker = page.locator("#item-picker");
  await expect(picker.getByText("Choose a target item or fluid")).toBeVisible();
  await picker.getByPlaceholder("Search items").fill(name);
  const select = itemRow(page, id).getByRole("button", { name: "Select" });
  if (touch) await select.tap();
  else await select.click();
  const target = page.getByRole("dialog", { name: "Plan recipe chain" });
  await expect(target.getByText(id, { exact: true })).toBeVisible();
  await expect(target.getByRole("button", { name: "Expand chain" })).toBeEnabled();
  return target;
}

async function findAlloyRecipe(page: Page) {
  await page.getByRole("button", { name: "Add process" }).click();
  const picker = page.locator("#recipe-picker");
  await picker.getByPlaceholder("Search recipes or items").fill(alloyRecipe);
  return picker.locator(`[data-recipe="${alloyRecipe}"]`);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Plan chain" })).toBeEnabled();
});

test("plans an alloy chain and opens the generated plan", async ({ page }, testInfo) => {
  const target = await openChainTarget(page, "andesite alloy", "create:andesite_alloy");
  await expect(target.getByText(`Automatic · ${alloyRecipe}`)).toBeVisible();
  await target.getByLabel("Target rate (items/min)").fill("120");
  await screenshot(page, testInfo, "01-chain-target");
  await target.getByRole("button", { name: "Expand chain" }).click();
  await expect(target).toBeHidden();
  await expect(page.locator("#status")).toHaveText("Recipe chain expanded");
  await expect(page.locator("g.process").first()).toBeVisible();
  await screenshot(page, testInfo, "02-expanded-chain");

  await page.getByRole("button", { name: "Plan", exact: true }).click();
  const plan = page.getByRole("region", { name: "Plan", exact: true });
  const processes = plan.getByRole("table", { name: "Processes" });
  await expect(processes.getByRole("row", { name: /^Andesite alloy / })).toContainText("120 items/min");
  await screenshot(page, testInfo, "03-generated-plan");
});

test("searches the item and recipe pickers and adds both", async ({ page }, testInfo) => {
  await page.getByRole("button", { name: "Add item" }).click();
  const picker = page.locator("#item-picker");
  const search = picker.getByPlaceholder("Search items");
  await search.fill("no-such-create-rate-item");
  await expect(picker.getByText("No matching items")).toBeVisible();
  await search.fill("redstone");
  const source = itemRow(page, "minecraft:redstone").getByRole("button", { name: "Source" });
  await expect(source).toBeVisible();
  await screenshot(page, testInfo, "01-item-picker");
  await source.click();
  await expect(picker).toBeHidden();
  await expect(page.locator("#status")).toHaveText("Infinite input added: minecraft:redstone");

  const recipe = await findAlloyRecipe(page);
  await recipe.hover();
  await expect(page.getByRole("img", { name: `${alloyRecipe} preview` })).toBeVisible();
  await screenshot(page, testInfo, "02-recipe-preview");
  await recipe.click();
  await expect(page.locator("#recipe-picker")).toBeHidden();
  await expect(page.locator("#world g.process")).toHaveCount(1);
  await expect(page.locator("#status")).toHaveText("Process added");
});

test("applies an advanced RPM constraint and reopens it", async ({ page }, testInfo) => {
  await (await findAlloyRecipe(page)).click();
  const process = page.locator("#world g.process");
  const body = process.locator(".process-body");
  const openSelection = () => body.click({ button: "right", position: { x: 16, y: 16 } });
  await openSelection();
  const selection = page.locator("#selection-info");
  const advanced = selection.getByRole("button", { name: "Advanced constraints: RPM" });
  await advanced.click();
  const editor = page.locator("#constraint-editor");
  await expect(editor.getByText("Set RPM constraint")).toBeVisible();
  await editor.locator("#constraint-equals").fill("64");
  await editor.getByRole("button", { name: "Apply" }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator("#status")).toHaveText("Constraints saved");
  await expect(process.getByText(/RPM = 64/)).toBeVisible();

  await openSelection();
  await advanced.click();
  await expect(editor.locator("#constraint-equals")).toHaveValue("64");
  await screenshot(page, testInfo, "01-saved-rpm-constraint");
});

test.describe("mobile portrait", () => {
  const { viewport, deviceScaleFactor, isMobile, hasTouch } = devices["Pixel 7"];
  test.use({ viewport, deviceScaleFactor, isMobile, hasTouch });

  test("plans a milk bucket chain using touch controls", async ({ page }, testInfo) => {
    expect(await page.evaluate(() => matchMedia("(orientation: portrait) and (pointer: coarse)").matches)).toBe(true);
    const target = await openChainTarget(page, "milk bucket", "minecraft:milk_bucket", true);
    await expect(target.getByText("Automatic · createrate:natural/cow_milking")).toBeVisible();
    await screenshot(page, testInfo, "01-portrait-chain-target");
    await target.getByRole("button", { name: "Expand chain" }).tap();
    await expect(page.locator("#status")).toHaveText("Recipe chain expanded");
    await page.getByRole("button", { name: "Fit view" }).tap();
    await expect(page.locator("g.process").first()).toBeInViewport();
    await screenshot(page, testInfo, "02-portrait-canvas");
  });
});
