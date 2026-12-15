# Sales District Atlas

A 3D map of every Nucor Building Systems sales district, with each district sales manager's photo, phone and email. It ships as one file, `index.html`, which opens in any current version of Chrome, Edge or Safari. It needs no install and no internet connection.

This is an internal navigation aid built from the public find-a-rep pages at nucorbuildingsystems.com. It is not an official Nucor Building Systems page.

## What it does

- **Hover** a county to raise and outline its whole district and see who manages it.
- **Click** a district to zoom in and open the manager's card. The card shows a one-tap call button, email, contact-card download, the official Nucor page and every county the district covers.
- **Search** (press `/`) by manager name, district code, state, county, city or ZIP code. For example, "Rock Hill", "29730", "Ohio", "Ewart" or "S05E".
- **Managers** lists all 43 managers by division, with phone numbers and a filter.
- **States** show every manager working in a state and how many counties each covers.
- **Divisions** recolors the map by plant (Utah, Texas, Indiana, South Carolina) and draws each plant's districts.
- **Spreadsheets**: the Managers list can download every manager, or every county with its manager, as a CSV for Excel or Google Sheets.
- Works on phones: tap a district or a face in the strip under the map.
- If a computer can't draw 3D, search and the Managers list still work.

## Data

All of it comes from the official pages, retrieved December 15, 2026:

- **County assignments:** the find-a-rep map at `/find-a-rep/usa/`.
- **Names, titles, phones, emails and photos:** each district's page at `/reps/your-local-contact-<code>/`.

Each district page's "Counties included" list was checked against the map assignments. The only differences are spelling variants, a few counties that no longer exist, and two typos on the site ("Donough", "Grand Treverse").

Two notes worth knowing:

- **No headshots.** Five managers have no photo on the site, so the atlas shows their initials: Cole Neville (U18J), Spencer Miller (U11L), Ryan Dorety (T02B), Amy Burton (T12M) and Josh Schaeffer (S08H).
- **Norfolk.** The find-a-rep map marks the City of Norfolk, Virginia as open territory. The S02B page (Chad Hearn) lists "Norfolk Co" among its counties. The atlas shows Norfolk as open and points to S02B as the nearest rep.

## Rebuilding

```bash
npm install
npm run build
```

`npm run build` regenerates the map and place data, then writes `index.html`. To refresh the roster, update `data/reps.json` and `data/photos/` from the district pages, then rebuild.

| Path | What it is |
|---|---|
| `src/` | App (`app.js`), 3D map engine (`map3d.js`), styles and page template |
| `scripts/` | Data preparation and the single-file build |
| `data/reps.json` | The roster: one entry per manager with their district codes |
| `data/source/` | County-to-district assignments read from the find-a-rep map |
| `data/photos/`, `data/brand/` | Headshots and the logo badge |
| `fonts/` | Archivo (SIL Open Font License), inlined at build time |
