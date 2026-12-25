// Hold DuckDB worker messages in order, as in sections.spec.mjs, until the test releases them.
export async function holdWorker(page, initially = false) {
  await page.addInitScript(initially => {
    const post = Worker.prototype.postMessage;
    const held = [];
    window.holdQueries = initially;
    Worker.prototype.postMessage = function (...args) {
      if (window.holdQueries) return void held.push([this, args]);
      return post.apply(this, args);
    };
    window.pendingQueries = () => held.length;
    window.releaseQueries = () => {
      window.holdQueries = false;
      for (const [worker, args] of held.splice(0)) post.apply(worker, args);
    };
  }, initially);
}
