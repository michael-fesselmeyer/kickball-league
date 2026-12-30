import { expect, test } from "@playwright/test";
import { pageAs } from "../support/personas";

/**
 * A season change expires the public pages that show it. The first visitor
 * who then follows a link to one, instead of opening it directly, gets the
 * page and not "That didn't load" (ADR 0029).
 */
test("a visitor who follows a link right after a season change gets the page", async ({
  browser,
}) => {
  const admin = await pageAs(browser, "Admin");
  await admin.goto("/app/admin/seasons/spring-2027");
  await admin.getByRole("button", { name: "Save changes" }).click();
  await expect(
    admin.getByRole("status").filter({ hasText: "Saved." }),
  ).toBeVisible();

  const visitor = await (await browser.newContext()).newPage();
  for (const [link, heading] of [
    ["Rules", /^League rules$/],
    ["Schedules", /^Seasons$/],
  ] as const) {
    await visitor.goto("/faq");
    await visitor
      .getByRole("contentinfo")
      .getByRole("link", { name: link, exact: true })
      .click();
    await expect(
      visitor.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
  }
  await visitor.context().close();
  await admin.context().close();
});
