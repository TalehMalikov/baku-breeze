# Baku Eye agent: handover (WIP, paused for the usage window)

Delete this file before the final commit.

## Status
- Built: src/world/landmarks/bakuEye.ts (wheel, cabins, mesh, update), bakuEyeBase.ts (legs, station, canopy, fence, kiosk),
  bakuEyeKit.ts (EYE constants, EyeBuilder), bakuEyeMaterial.ts (one patched material, turn in vertex shader, LED show),
  bakuEyePlaza.ts (10 tulip lamps, desktop only). Registered in landmarks/index.ts.
- Shared-file edits: propClearings.ts ('promenade' flag), boulevard.ts (promenade place() skips cleared spots),
  ui/placesMenu.ts (Go-to 'Baku Eye' at x -70, z 1288, eye 10, yaw -78, pitch 11; not yet rendered to check).
- Day, night (21:00) and blue hour (17:50, incl. intro train views) renders look right. Shots: baku-tools/eye12/shots (a3-*, n1-*, b1-*, g1-*).
- Dev server port 5177 was stopped.

## Next steps
1. Optional: add the Eye to `sights` in src/world/peoplePlaces.ts (~line 841), e.g. [29.3, 1267.4, 40, 80, 8].
2. Render the Go-to view to confirm it. Render a rotation frame pair (PAIR env in eye12/views.mjs).
3. MOBILE=1: check phone tris and draws (low path: no lamps, simpler wheel). It must not be heavier than main.
4. NaN sweep at C="29,20,1267", 13:00 and 21:00 (bad 0).
5. Smoke `/` against main (desktop and MOBILE=1, CDP_GPU=nvidia). FPS A/B on Intel at 2 views.
6. Night "before" shots (detach to main, render, switch back). Before/after day+night sheet.
7. git merge main, locked build, re-check. Final report via SubagentHandback (with the CREDITS text: the Commons photos are listed in eye12/ref/list.txt).
