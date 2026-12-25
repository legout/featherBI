export async function countHashWrites(page) {
  await page.addInitScript(() => {
    window.rangeChanges = [];
    const replace = history.replaceState;
    history.replaceState = function (...args) {
      const before = location.hash;
      const result = replace.apply(this, args);
      if (location.hash !== before) window.rangeChanges.push(location.hash);
      return result;
    };
  });
}
export const hashWrites = page => page.evaluate(() => window.rangeChanges.length);

export const pageHash = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(location.hash)))));
