model: fable

Replace the schematic mountain in the 3D model with real terrain.

- Download elevation data for about 10 km x 10 km around each matched resort
  from AWS Terrain Tiles (s3.amazonaws.com/elevation-tiles-prod, terrarium
  PNG format, free, no key). Use curl. Decode heights with the pngjs package
  that is already installed.
- Store raw tiles in data/raw/terrain/ (gitignored). Record source, tile ids,
  zoom and download date in data/SOURCES.md and a dataset card in
  data/cards/, like the Kaggle sources.
- Export the height grid with the scene JSON (scripts/export-3d.ts), and in
  scripts/blender/build_scene.py build a terrain mesh from it at true
  horizontal scale. Vertical exaggeration up to 1.5x is fine but must be
  labelled in the scene.
- Shade terrain above the snow line white and below it bare. Draw the snow
  line as a contour, dashed when it is an estimate. Mark the village, and
  the lowest and highest lift points from dim_resort.
- Every value still comes from the data. No invented trees, buildings or
  textures.
- If the download fails or a resort has no tiles, keep the current
  schematic for that resort and say so in the scene and on the page.
  Never fake terrain.
- Render with npm run render:3d trip-learn-french-and-ski and check the PNG
  exists and is not blank.
