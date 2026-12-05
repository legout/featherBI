// A custom tile: a list of channels with their revenue. Clicking a channel filters the dashboard by it.
export const manifest = { customTile: 1 };

export function mount(host, api) {
  const list = host.appendChild(document.createElement("ul"));
  return {
    update({ results, filters }) {
      const selected = filters.dims.channel ?? [];
      list.replaceChildren(...results.byChannel.rows.map(row => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.textContent = `${row.channel}: ${row.total}`;
        // A second click on the selected channel clears the filter.
        button.onclick = () => api.dim("channel", selected.includes(row.channel) ? [] : [row.channel]);
        item.append(button);
        return item;
      }));
    },
  };
}
