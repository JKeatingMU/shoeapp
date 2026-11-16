# Shoe Catalogue PWA

Offline iPhone web app for browsing a shoe inventory kept in Excel. The `app/` folder is the whole app: plain HTML, CSS and JavaScript with no libraries and no shoe data in it.

## Getting the shoes in

Tap **Import spreadsheet…** (or Filters → Catalogue data → Import a new spreadsheet…) and pick the `.xlsx` from Files or iCloud Drive. The page reads it on the device, shrinks the photos, and stores everything in the browser's storage (IndexedDB, about 25 MB for 176 pairs). Re-importing replaces the catalogue. A failed import leaves the existing one untouched.

The spreadsheet must follow `ShoeTemplate.xlsx`: row 1 is the header, column A holds a picture placed in the cell (Insert → Picture → Place in Cell), other columns are text. Formula-only columns (the combined Style-Colour-… key) are ignored. Column names come from the header row, so columns can be added or renamed.

## Running it

Locally: `python3 -m http.server 8765 --bind 127.0.0.1 --directory app`, then open http://localhost:8765.

On the iPhone the folder must be served once over HTTPS (any static host). Open it in Safari → Share → Add to Home Screen, then import. After that it works offline. Data imported in Safari and data in the Home Screen app are stored separately, so import from the Home Screen app.
