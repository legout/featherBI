// A second module of the tile's import graph. It is embedded with the entry; no file is loaded at runtime.
export const euro = cents => `€${(cents / 100).toFixed(2)}`;
