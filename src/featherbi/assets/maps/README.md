# Map geometries

Three GeoJSON files for the free ECharts tile's `map:` (spec 0012 §3). The build embeds one only when a tile names it.

Source: [Natural Earth](https://www.naturalearthdata.com/), public domain, via github.com/nvkelso/natural-earth-vector **v5.1.2**. Each file keeps only `properties.name` and the geometry, with coordinates rounded to 2 decimals (`germany`: 3) and repeated points dropped.

| `map:` | Natural Earth file | Regions | Region names |
|---|---|---|---|
| `world` | `ne_110m_admin_0_countries`, without Antarctica | 176 countries | `NAME` of Natural Earth, English: `United States of America`, `Germany`, `Bosnia and Herz.` … |
| `europe` | `ne_50m_admin_0_countries`, `CONTINENT = Europe`, without Russia | 49 countries | `NAME`, English: `Czechia`, `Faeroe Is.`, `Åland` … |
| `germany` | `ne_10m_admin_1_states_provinces`, `admin = Germany` | 16 states | `name`, German: `Bayern`, `Nordrhein-Westfalen`, `Thüringen` … |

The region names are those of the files, not translated: the data's `name` column has to match them, or that region stays empty.
