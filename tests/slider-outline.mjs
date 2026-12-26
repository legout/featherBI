// What the page's zoom slider paints (spec 0022 §3), read from the chart's canvas: the columns between 60% and 90% of its width,
// clear of the window's handles on the whole axis and on its last days, inside the band: the library draws it below its move
// handle, and what lies below the canvas is not painted. A column of the outline holds the surface above its line and the area
// below, so `flat`, the columns of one colour, is 0 where the whole series is painted and none of it is cut off. `shapes` counts
// the different columns: a peak is not a trough.
export const sliderOutline = image => image.evaluate(async node => {
  const { charts } = JSON.parse(document.getElementById("dashboard").textContent);
  const parts = (await import(charts.url)).getInstanceByDom(node).getOption().dataZoom.filter(part => part.type === "slider");
  const { height, bottom, moveHandleSize } = parts[0];
  const canvas = node.querySelector("canvas");
  const scale = canvas.width / canvas.clientWidth;
  const [left, top] = [Math.round(canvas.width * 0.6), Math.round((canvas.clientHeight - bottom - height + moveHandleSize + 2) * scale)];
  const [wide, high] = [Math.round(canvas.width * 0.3), Math.min(Math.round((height - 4) * scale), canvas.height - top)];
  const { data } = canvas.getContext("2d").getImageData(left, top, wide, high);
  const columns = Array.from({ length: wide }, (_, x) => Array.from({ length: high }, (_, y) => data.slice((y * wide + x) * 4, (y * wide + x) * 4 + 4).join()));
  return { sliders: parts.length, flat: columns.filter(column => new Set(column).size === 1).length, shapes: new Set(columns.map(column => column.join(" "))).size };
});
