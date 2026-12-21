# Crystal Hall rebuild: handover (paused 2026-12-21, usage window)

Branch `worktree-agent-ad7e3010dd15a89fb`, base 8ad71b5. WIP commits: f03ca60, bc19290, 70e88e7, plus this handover.
Harness and shots: C:/Users/ROG/AppData/Local/Temp/claude/baku-tools/crystal12/ (views.mjs, perf.mjs, smoke.mjs, sheet.mjs, fetchref.mjs, ref/, shots/). Dev port 5178.

## Done
- The hall is rebuilt as a crown of 32 folded membrane diamonds round a flat-roofed box, with red walls and glass doors in the arches, a roof with a grid of units, a "CRYSTAL HALL" sign, a granite apron, and the modern annex (OSM rings) in place of the cream houses. Files: crystalHall.ts, crystalHallKit.ts, crystalHallShell.ts, crystalHallMaterial.ts, crystalHallSite.ts. Shared file: city.ts (skip list += CRYSTAL_REPLACED).
- There is an LED show shader with 4 scenes on a 120 s loop.
- Phone version: 714 tris / 134 KB, 1 mesh. Scene geometry 338.84 -> 338.59 MB.
- Intel FPS A/B (after vs before, 2 rounds): goto 30.6/29.4 vs 27.9/26.4; entrance 44.1/44.5 vs 47.3/47.0; flag 43.5/44.0 vs 44.5/44.4. Desktop hall 11,152 tris / 1.8 MB (2 meshes).

## Next (decided after a close look at the references, not yet coded)
1. Proportions. Peaks are too tall. The OSM height (24 m) should be the peaks, not the roof (Baku8423 front crops give peak about 1.4 x pitch). New PROFILE: bulge 7.8, corner 8.4, valley 19.4, peak 24.0, back 20.4. WALL top 18.3, red 8.2. Update the comment in crystalHallShell.ts.
2. Day battens: chevrons sloping about 30 deg down and away from each diamond's center ridge (not parallel to the outer edges). Pass a vertex normal varying (not flat). H = normalize(n.z,0,-n.x), V = cross(n,H), across = dot(p - center, normalize(V + sigma*0.577*H)). sigma (-1 left facets, +1 right facets, V facets descend toward the valley) goes in info.y, replacing `along` in CrystalBuilder.tri.
3. Night LEDs (Commons "Crystal Hall.jpg", CC BY-SA 4.0, is the best reference): dark panels; horizontal rows of discrete dots (rows about 1.5 m apart on world height, dots about 1.6 m apart along dot(p,H)); white-blue cores with soft blue halos; no line stage; size clamped to about 1 px with energy-conserving falloff, fading to the average glow far off. Downward-facing lower facets (n.y < -0.15) get a pale lavender uplight wash. Door glass glow 0.9 -> about 0.35 (they read as white blocks at night). Tone down the uplight on footings.
4. Then the remaining checks: before-night shots and smoke (by file swap to 8ad71b5), after smoke desktop + MOBILE=1 (CDP_GPU=nvidia), NaN sweep C="1107,15,2436" at 13:00 and 21:00, the contact sheet (sheet.mjs), a re-check of images/new, `git merge main`, the locked build, the final report (licences are in crystal12/ref/u.txt and fetchref output).
