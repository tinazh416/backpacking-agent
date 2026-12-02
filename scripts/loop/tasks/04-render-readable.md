model: fable

Make the 3D render on the conditions page readable at a glance.

- Render from a three-quarter angle with perspective so the depth shows.
- Labels at least twice their current size; nothing smaller than what reads
  at 1440 px wide.
- One headline in the scene stating what the trip is missing on the ski
  days, computed from the same coverage data as the coverage page summary.
- A small legend in the scene: covered, gap, provided on site, estimated
  snow line.
- Crop empty space so the mountains fill the frame.
- Re-render with npm run render:3d trip-learn-french-and-ski and check that
  the page shows the new image.
- Keep every shape and number data-driven, as before.
