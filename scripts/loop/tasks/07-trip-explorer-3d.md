model: fable

Build an interactive 3D trip explorer on the conditions page, replacing
the still image as the main visual (keep the Blender render below it as
the offline version).

- Use three.js with @react-three/fiber and @react-three/drei, loaded only
  on this page (dynamic import, no server rendering).
- Terrain: real elevation for each matched resort. Reuse the tiles from
  data/raw/terrain/ if task 03 produced them; otherwise download AWS
  Terrain Tiles (terrarium PNG, free, no key) with the same recording of
  source and date in data/SOURCES.md and a dataset card. Serve the height
  grid to the page from a route that reads it from disk. If a resort has
  no terrain, show its schematic elevation band and label it so.
- Snow: shade terrain above the snow line white for the selected month,
  with the snow line drawn as a contour, dashed when estimated.
- Timeline: a slider under the scene with one stop per trip day, and
  play / pause. Moving it flies the camera to that day's resort and
  updates the month. Ski legs only; days elsewhere show the leg name and
  no terrain.
- Day markers on the slopes, coloured with the app's status colours.
  Clicking one opens a side panel: that day's needs, what covers them,
  what is missing, and which stage wrote it, from the same coverage
  function the grid uses.
- Orbit controls, a reset-view button, and a legend. Label any vertical
  exaggeration.
- Every shape and number comes from the data. No invented trees,
  buildings or textures. Unmatched resorts (Chamonix) show a clear
  "not matched, nothing drawn" card instead of terrain.
- Performance: downsample heights to keep it smooth on a laptop; it must
  load in a few seconds.
- Tests for the data route and the day-to-resort mapping. Then open the
  page in the running app, use the slider and click a marker yourself.
