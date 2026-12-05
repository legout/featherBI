// A custom tile that uses several files: this module, ./format.mjs, ./mix.css and the declared image ./img/marker.svg.
import { euro } from "./format.mjs";

export const manifest = { customTile: 1 };

export function mount(host, api) {
  const marker = api.asset("marker"); // the embedded image, as a data: URL
  const list = host.appendChild(document.createElement("ul"));
  list.className = "mix";
  return {
    update({ results }) {
      list.replaceChildren(...results.byChannel.rows.map(row => {
        const item = document.createElement("li");
        const image = document.createElement("img");
        image.src = marker;
        image.width = 12;
        image.alt = "";
        item.append(image, `${row.channel} ${euro(row.total)}`);
        return item;
      }));
    },
  };
}
