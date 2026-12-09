# Card Grader

Grade Pokémon cards with your phone camera. The web app measures **centering, corners, edges and
surface** against PSA's published grading standards, predicts the PSA grade, and gives a
**certainty score from 0–100**: the probability that PSA gives exactly that grade.

A 3D-printable **photo stand** holds the phone parallel to the card at a fixed height and puts the
card in the same spot every time, so every photo is taken the same way.

Everything runs on the phone. Photos are never uploaded, and nothing needs to be installed.

**Open the app:** <https://theodorjanzon-glitch.github.io/cardgrader/>  
**Build the stand (3D preview, STL downloads):** <https://theodorjanzon-glitch.github.io/cardgrader/jig.html>

```
CardGrader/
├─ start.cmd           Double-click: starts the app for your phone (HTTPS on your Wi-Fi)
├─ serve.ps1           The zero-install web server behind start.cmd (Windows PowerShell)
├─ webapp/             The app (static files, published to GitHub Pages)
│  ├─ index.html       Grading app
│  ├─ jig.html         "Build the stand": 3D preview, camera-height options, STL downloads
│  ├─ js/core/         Image analysis + grading model (no dependencies)
│  ├─ js/jig/          Parametric stand geometry, STL export, WebGL preview
│  └─ tests/           Synthetic-card test bench (open /tests/ in a browser)
└─ jig/stl/            Ready-to-print STL files (110 mm camera height + extra column lengths)
```

## 1. Open the app on your phone

Open **<https://theodorjanzon-glitch.github.io/cardgrader/>** on the phone and allow camera access.
Optional: *Share → Add to Home Screen* (iPhone) or *⋮ → Add to Home screen* (Android) to use it like
an app. The page only delivers the app; the photos are analyzed on the phone and never leave it.

### Running it from this PC instead

Useful while changing the code, or when the phone has no internet access:

1. Double-click **`start.cmd`**. The window prints an address like `https://192.168.1.23:8443/`.
   If Windows asks whether PowerShell may use the network, allow **private networks**.
2. Connect the phone to the same network as the PC and open that address.
3. The phone warns that the connection is not private (the certificate is self-signed). Accept once:
   - **iPhone (Safari):** *Show Details* → *visit this website* → *Visit Website*.
   - **Android (Chrome):** *Advanced* → *Proceed to …*.
4. Allow camera access. Optional: *Share → Add to Home Screen* to use it like an app.

Browsers only allow the camera on `https://` pages, which is why the server uses HTTPS. On the PC,
`http://localhost:8080/` works too (handy for photos from the gallery). To stop the server, press
Ctrl+C in its window. The self-signed certificate is stored in your personal certificate store as
"CardGrader local server"; remove it at any time with:

```powershell
Get-ChildItem Cert:\CurrentUser\My | Where-Object FriendlyName -eq 'CardGrader local server' | Remove-Item
```

**Updating the hosted app:** every push to `main` republishes `webapp/` through
`.github/workflows/pages.yml` (about a minute; progress shows in the repository's *Actions* tab).
Phones may keep the old files for up to 10 minutes, so reload if a change doesn't show up right away.

## 2. Grade a card

1. Put the card face up on the stand's pedestal, pushed against the three ribs (two left, one bottom).
2. Tap **Grade a card**. The live view shows four checks: **Card** (found, fully visible), **Focus**
   (edge sharpness measured on the real camera pixels), **Glare** and **Steady**. When all are green
   the app captures automatically (or tap the shutter; a 2-second timer avoids shaking the phone).
3. Check the review screen. The dashed blue lines should sit on the inner edge of the printed border.
   Drag any line that's off; centering updates live.
4. Flip the card **left-to-right** (like a book page) and photograph the back. The back's blue border
   shows edge and corner whitening best.
5. Answer the short **surface checklist** (tilt the card under one lamp). Photos can't reliably show
   dents or holo scratches, so this raises the certainty.
6. Read the result: the predicted grade, certainty, the chance of every grade, sub-grades, what holds
   the card back, why the certainty isn't higher, and zoomed corner views. Save it to the history, and
   when the card comes back from PSA, enter the real grade there to see how the estimates compare.

No stand? **Use photos from the gallery** works with any sharp, straight-on photo of the card on a
plain dark background with a small gap around it.

## 3. How the grade and certainty work

**Measurements.** The card outline is traced to a fraction of a pixel and the perspective is
removed, giving a straightened image in millimetres. Then:

| Area | Measured |
|---|---|
| Centering | Inner border edge traced on all four sides of front and back → ratios such as 55/45 |
| Corners | Fit of the die-cut corner radius (extra rounding = wear), chips/fraying, whitening area (mm²) |
| Edges | Outline traced for nicks; whitening in a 0.45 mm band inside the edge (mm²) |
| Surface | Spots, scratches and print lines in the uniform border; glare; your checklist answers |
| Photo quality | Resolution (px/mm), edge sharpness, glare, exposure, camera tilt |

**PSA rules used** (from psacard.com/gradingstandards): centering limits of about 55/45 front and
75/25 back for a 10, 60/40 for a 9, 65/35 for an 8, 70/30 for a 7, 80/20 for a 6, 85/15 for a 5–4 and
90/10 below that (back: 90/10 for 9 and lower); a PSA 9 allows only one minor flaw; half points
(2.5–8.5) are discretionary and focus on centering; there is no 9.5. The worst area dominates the grade.

**Certainty.** Instead of pretending to know the grade, the app simulates 5,000 versions of the card
and of a PSA grader. In each one, the measurements vary within their error bars, PSA's
"approximately" limits flex slightly, the grader varies by a fraction of a grade, and there is a
chance of a flaw the photos couldn't show (higher with soft or low-resolution photos, without the
back photo, or without the checklist). The predicted grade is the most common outcome; the
**certainty is how often exactly that grade came out**. The app also shows which uncertainty costs
the most points, for example centering sitting right on a limit.

For a card that looks flawless in sharp photos of both sides with a clean checklist, a PSA 10
prediction lands around 70% certainty. Even pristine-looking cards can hide micro-scratches.

**Calibration caveat.** Defect thresholds come from PSA's written descriptions ("slightest fraying",
"very minor rounding", …) rather than from a dataset of graded cards. Centering is the most precise
measurement: on the synthetic test bench, ratios come out within 0.2 percentage points of the truth.
Real photos are less precise than that. Treat everything as an estimate, and use the history
comparison to see how it tracks your own submissions.

## 4. The 3D-printed stand

Open **`jig.html`** in the app ("Build the stand" link) for a 3D preview, a custom camera height and
STL downloads (single files or a zip). Pre-built files are in `jig/stl/`:

| File | Qty | Notes |
|---|---|---|
| `base.stl` | 1 | **Print in matte black** — the dark background lets the app see edges and whitening. Raised card pedestal, 3 locating ribs, 4 column sockets, arrow marking the top. Enable *ironing* if your slicer has it. |
| `top_plate.stl` | 1 | Pegboard (10 mm grid) with a 50 × 50 mm camera window. Flat side down; the sockets underneath bridge without supports. |
| `column_110mm.stl` | 4 | Sets the lens-to-card distance to 110 mm. Printed lying down. |
| `column_150mm.stl` / `column_200mm.stl` | 4 | Alternatives for 150 / 200 mm (see below). The 200 mm column is 199 mm long; on a 180 mm bed, place it diagonally. |
| `phone_pad.stl` | 4 | Pegs into the board and lifts the phone 6 mm so the camera bump never touches anything. |
| `phone_stop.stl` | 3 | End stops: the phone drops into the same position every time. |

**Choosing the height.** The camera must be at least its minimum focus distance from the card.
- **110 mm:** most Android phones, and iPhones up to the 12/13 non-Pro.
- **150 mm:** phones that blur at 110 mm.
- **200 mm:** iPhone 13 Pro and newer Pro models (main camera focuses from about 20 cm). At this
  height, use the zoom slider in the camera settings if your phone offers it.

Test with your camera app: move toward a card until it stops being sharp, then choose the next
height up. The app's **Focus** check confirms it.

**Print settings:** PLA or PETG, 0.2 mm layers, 3 walls, 15–20% infill, no supports. Files are
pre-oriented. Every part fits a 180 × 180 mm bed. All meshes are verified watertight and manifold.
In total it uses roughly 220 g of filament (250 g with 200 mm columns). Pegs are 4.9 mm and holes 5.4 mm; if the columns are too
tight or too loose, change *Fit clearance* on the stand page and re-download.

**Assembly:** push the columns into the base and press the top plate on (sockets down). Lay the
phone screen-up with the main camera over the window and its top toward the arrow on the base. Put
pads under flat parts of the phone, open the app and slide the phone until the card sits in the
guide, then push the stops against the phone's edges. **Lighting:** two lamps at about 45° from the
left and right. A lamp straight above reflects into the camera.

## 5. Development

- `webapp/tests/` renders synthetic cards with known border widths, corner radii, whitening, notches
  and scratches, "photographs" them with perspective, blur and noise, runs the real analysis
  pipeline, and runs grading scenarios. Open `http://localhost:8080/tests/` while the server runs.
- `serve.ps1 -Dev` enables a localhost-only `POST /__save/<name>.stl` endpoint. With it running,
  `exportStandSTLs()` in the console of `jig.html` rewrites `jig/stl/`.
- No build step and no dependencies: plain ES modules, a Web Worker for the analysis, WebGL for
  the stand preview.

*Card Grader is an independent tool, not affiliated with PSA or The Pokémon Company. PSA's graders
decide actual grades.*
