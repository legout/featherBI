// The default shell's dimension control (spec 0007 §5), driven as a viewer drives it: a button named after the dimension
// opens a listbox of its options.
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The control's button; its accessible name is the dimension and what the button shows, e.g. `region EU, US`.
export const filterButton = (page, name) => page.getByRole("button", { name: new RegExp(`^${escape(name)} `) });

// Sets the dimension to exactly `values` (none: All), one option click at a time, adding before removing.
export async function setFilter(page, name, ...values) {
  await filterButton(page, name).click();
  const list = page.getByRole("listbox", { name, exact: true });
  const option = value => list.getByRole("option", { name: value, exact: true });
  for (const value of values) if ((await option(value).getAttribute("aria-selected")) !== "true") await option(value).click();
  for (const value of await list.locator('[aria-selected="true"]').allTextContents()) if (!values.includes(value)) await option(value).click();
  await page.keyboard.press("Escape");
}

// The control's options, also while its list is closed.
export const filterOptions = (page, name) => page.getByRole("listbox", { name, exact: true, includeHidden: true }).getByRole("option", { includeHidden: true });
