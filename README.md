# Baku Breeze

Breathe in Baku. A close-to-real 3D city in the browser: walk the Boulevard, bike through the Old City, drive beneath the Flame Towers.

A hobby project built with Claude. No missions, no scores. Just the city.

**Try it:** https://baku.tmalikov.com (every push to the `production` branch rebuilds and publishes it through GitHub Pages).

## Goal

- **Close to reality where it matters.** A few hero areas get accurate shapes, textures from real photos, trees, lamps, and benches.
- **Recognizable everywhere else.** Real streets, real building footprints and heights, and facades in Baku's own styles.
- **Beautiful through light.** Golden hour on the Boulevard, haze over the Caspian, the Flame Towers burning at night.
- **Easy to share.** Anyone can open it from a link. It can be wrapped as a desktop app later (Electron or Tauri) without a rewrite.

## Stack

- three.js + Vite + TypeScript
- Node.js (LTS) for the dev server and data scripts
- OpenStreetMap data from the Overpass API, processed into compact files in `public/data/`

## Area A (first build)

Bounding box (south, west, north, east): `40.354, 49.820, 40.375, 49.848`, about 2.3 × 2.4 km.

It covers the central Boulevard, Icherisheher (the Old City) with the Maiden Tower and the Palace of the Shirvanshahs, Fountain Square and the start of Nizami Street, and the Flame Towers hill.

| Reference point | Lat | Lon |
|---|---|---|
| Maiden Tower (world origin) | 40.3661 | 49.8372 |
| Palace of the Shirvanshahs | 40.3661 | 49.8334 |
| Flame Towers | 40.3594 | 49.8267 |
| Nizami Street | 40.3729 | 49.8404 |

More boxes extend the map (M6 and after):

- **Bayil cape** `40.338, 49.832, 40.354, 49.857`: State Flag Square and Baku Crystal Hall.
- **East seafront** `40.366, 49.848, 40.381, 49.869`: Port Baku and the Crescent development.
- **Victory Park** `40.372, 49.869, 40.379, 49.8742`: the strip east of the seafront box that holds the rest of Victory Park.

Later areas: Heydar Aliyev Center (40.3953, 49.8669).

## Roadmap

Each milestone ends with something you can open in a browser, plus a pull request that says what changed, how to look at it, and what's next.

- [x] **M0: Skeleton.** Vite + three.js + TypeScript app with a full-screen canvas, sky, sun, and ground. `npm run dev` and `npm run build` work. Add `.gitignore`.
- [x] **M1: Gray-box Area A.** A script fetches Area A from Overpass (buildings, roads, water and coastline, parks) and writes compact JSON to `public/data/`. The app extrudes buildings to real heights (`height`, then `building:levels`, then a fallback by building type), draws roads and the sea, and lets you fly around or walk in first person with building collision.
- [x] **M2: Getting around.** Walk and run, bike, car. Arcade handling, not a simulator. One key switches modes.
- [x] **M3: Light and atmosphere.** Real sun position for Baku with a time-of-day slider, shadows, sky, sea haze, tone mapping, and bloom. Presets for golden hour, blue hour, and night. Real terrain so the Flame Towers sit on their hill.
- [x] **M4: Landmarks.** Flame Towers (with the LED fire facade at night), Maiden Tower, Old City walls and gates, Palace of the Shirvanshahs. Each one is sourced with a checked license or modeled, and listed in `CREDITS.md`.
- [x] **M5: Baku-style detail.** Facade styles by area (Old City limestone, oil-boom mansions, Soviet blocks, modern glass), the Boulevard promenade, trees, lamps, benches, fountains.
- [x] **M6: More landmarks.** The map grows past Area A to the Bayil cape and the east seafront. New hand-built landmarks: State Flag Square (the 195 m pole with a waving flag, the star-shaped museum), Baku Crystal Hall (faceted, with an LED show at night), the Crescent Hotel arch, Crescent City, the Port Baku Towers, and Highland Park with the Eternal Flame and Martyrs' Lane, plus Government House and the JW Marriott next to it. The Flame Towers are reshaped after photos and get a finer glass facade and their white podium; the Boulevard gets stepped terraces down to the water; the Old City's unmapped gaps fill with houses, and its mosques get domes and minarets. A "Go to" menu flies you to the landmarks, and flying speeds up with height.
- [ ] **M7: Performance and growth.** Level of detail, tiling, and streaming, then expand further.

Ideas for later: photoreal Gaussian-splat captures of hero spots, AI-generated facade textures, a GitHub Pages deploy, a desktop build.

## Look and feel

The city is the hero. The interface stays small and quiet: time of day, movement mode, and little else.

Visual references: pale Absheron limestone in the Old City, the Caspian's haze, the Boulevard at golden hour, the Flame Towers' fire against a night sky.

## Rules

- **No Google Maps, Google Earth, or Street View content.** No tracing their imagery, no extracting 3D tiles, no screenshots as textures. Their terms forbid it.
- **Every outside asset is credited.** Models, textures, HDRIs, and fonts go in `CREDITS.md` with source and license before they're committed.
- **Map attribution stays in the app:** "© OpenStreetMap contributors", one click away behind the ⓘ in the bottom-right corner.

## Run it locally

```bash
npm install
npm run dev
```

The processed map and terrain data are committed, so this is all you need. To rebuild them, run `npm run data:fetch`: it downloads OpenStreetMap data (the city, the Old City walls and landmarks, and mapped trees, benches and fountains) and elevation tiles into `data/raw/` (only what's missing; add `-- --force` to refresh), then processes them. `npm run data:process` reprocesses what's already downloaded.

## Controls

Click the view to look around with the mouse (Esc frees it). **Tab** switches to the next mode, or press **1** walk, **2** bike, **3** car, **4** fly.

- **Walk**: WASD or arrow keys to move, **Shift** to run, **Space** to jump.
- **Bike** and **car**: **W** to go, **S** to brake and reverse, **A**/**D** to steer, **Shift** for a burst of speed, **Space** for the brake (handbrake in the car). **V** switches between the chase camera and first person; the mouse looks around and the camera drifts back behind you.
- **Fly**: WASD or arrow keys to move, **E**/**Space** up, **Q** down, **Shift** four times faster, mouse wheel to change speed. Flying gets faster the higher you are, so climb to cross the city quickly.

The car is a white four-door sedan with real curves, glass, lamps, alloy wheels, an Azerbaijani number plate, and a dashboard for the first-person view. The bike is a city bike with a rider whose legs follow the pedals and whose arms follow the handlebar; the cranks freewheel when you coast. Both are built in code.

The streets are busy. Around 600 cars drive the road network around you: they keep to the right in the lanes painted on the road (as many as OpenStreetMap's `lanes` tag says), obey one-way streets, keep their distance, slow down for turns, stop at red lights, wait at the stop line clear of a junction for their turn to cross it, zip together where roads merge, turn only into a lane with room, and stop for you if you're in the road ahead. They come in Baku's mix of twelve kinds, each with its own shape even far away: compact, mid-size and executive sedans, the odd boxy old saloon with chrome bumpers, big body-on-frame SUVs with roof rails and side steps, crossovers, hatchbacks, minivans, pickups, delivery vans, white box trucks, and the aubergine London-style cabs with their round lamps and roof signs. They're mostly white, black, silver and grey, with some dark blue, red, beige, green and brown, in metallic clearcoat that mirrors the sky, with shaped headlamps and tail lamps, grilles, mirrors, door lines, Azerbaijani number plates and six styles of wheels. On the main roads run BakuBus's crimson city buses and its newer green electric ones (twelve meters long, three glazed doors, a black window band with the silver swoosh below it, amber route displays front, side and rear, gas tanks in a pod on the roof, windows lit from inside after dark), keeping a bus's length from the car ahead and waiting for room before they turn. BakuBus stops line the main roads: glass-and-steel shelters with curved smoked roofs, lit ad boxes and the blue BUS sign on its pole. Buses pull in to the curb, open their doors for a few seconds and pull out again, while the cars behind wait or pass on the next lane. Their headlights and tail lights come on after dark. Around 700 people are out: walking the footways, squares, pedestrian streets and the sidewalks along the streets, alone or in twos and threes, busiest around Fountain Square, Nizami Street, the Maiden Tower and the Boulevard and thinner after dark, or staying put, sitting on benches, leaning on the sea balustrade, waiting at bus stops, photographing the landmarks, reading their phones and standing about in groups to talk. They keep out of buildings and the landmarks' walls. Each is built differently: men and women, children with bigger heads, older people with a slight stoop, taller, shorter and broader, with shoulders, hands, shoes and shaped heads with painted faces (beards and stubble on some men) and hair with real hairlines, partings, ponytails and buns. They're dressed for a Baku December, mostly in black, charcoal, navy and brown with some camel, beige, grey, burgundy and olive: quilted down jackets with a nylon sheen, matte wool coats with lapels, glossy leather jackets and ribbed knits, from hip to calf length; faded jeans, creased trousers, leggings and skirts; leather shoes, white sneakers and knee boots; hoods, headscarves, beanies, flat caps and baseball caps, scarves, gloves, backpacks, shoulder and sling bags, shopping bags and lit phones. They walk with a heel-to-toe step, swinging arms and counter-turning shoulders, each at their own pace, and their shadows walk with them. Both live around the camera: anyone left far behind reappears ahead.

**On a phone or tablet** the city works like a map: drag with one finger to move over it (drag the sky to look around), pinch to zoom toward your fingers, twist two fingers to turn, slide two fingers up or down to tilt (all the way up brings you down to street level), and double-tap to zoom in on a spot. Tap the clock to open the time of day, and hold a finger still on the city for the menu. Phones and tablets get a lighter version of the city so it stays smooth: fewer pixels, smaller shadow maps, a simpler sea, and fewer cars and people. Everything the city draws is prepared behind the loading message, so moving around doesn't stall the first time something new comes into view. Add `?quality=high` or `?quality=low` to the address to choose.

**Right-click** (or hold a finger on a phone) anywhere on the city for the menu: **Go to** flies the camera to a landmark on its own (any movement key takes over again), **Mode** switches between walking, cycling, driving and flying, **Fly speed** steps the speed, and **Controls** lists the keys. Nothing else stays on screen: a short message fades in at the bottom when you change mode or speed. Flying, the mouse wheel or a touchpad scroll sets the speed smoothly, and + and − step it. The logo, three flames in Caspian blue running up into sunset orange, marks the browser tab, the phone home-screen icon and the loading screen.

Buildings and the shoreline block you in every mode except flying. The address bar stays clean while you move. To share the exact spot and moment, pick **Copy link to this view** from the right-click menu; that link opens at the same place, view and time of day.

**Time of day** (top right, a frosted-glass card with a sun or moon by the clock and a slider whose track shows that day's sky from midnight to midnight): the clock is Baku local time and the sun, moon, and stars are where they really are for that date and time. Buildings cast sharp shadows near you and softer ones across the rest of the city out to about 3 km, and distance fades into the coastal haze. It opens at 1 pm today in Baku (a link with a time in it opens at that time instead). Drag the slider, pick a date, or use the presets: **Now**, **Golden hour** (sun 4° up), **Blue hour** (5° below the horizon), and **Night**. **[** and **]** step the clock by 10 minutes.

**Landmarks:** the Flame Towers (by day their deep-blue glass mirrors the sky above, the city and the bay around them, and each other, banded floor by floor with the dark plant-floor lines still showing from across the bay; their LED facade runs a 140-second show after dark: flames, the flag, then water filling the towers), the Maiden Tower, the Old City walls with their towers and the Double Gates, and the Palace of the Shirvanshahs. All four are modeled in code from their OpenStreetMap footprints and published measurements, with no downloaded models; they are floodlit at night.

**The Flame Towers** are refit to photos: each rises steeply on its inner face and rolls over into a full, rounded head with a sharp tip, in deep blue mirror glass banded floor by floor, with each tower's own dark plant-floor lines and dark lobby floors under a white canopy. They stand on a white terraced podium with a glass-vaulted atrium, a curving pool on the roof deck and the red-clad block between the towers. After dark every floor becomes a line of LEDs, and the three towers play one show together: rising flames, the flame colors glowing white to red, the waving flag, a giant figure waving the flag on each tower, the towers filling with water, and blue light sweeping up them.

**State Flag Square** stands on a fortress of dark split-face stone: three stepped tiers of retaining wall with pale coping around the square's real outline and rounded bastions, the two blocks beside the main stairs (one with **DÖVLƏT BAYRAĞI MEYDANI** in big white letters), and the square's double lamps with their heart-shaped loops. The State Flag is now a real cloth: heavy fabric in a gusty wind, with folds running out to a fluttering fly end. It droops and sags when the breeze drops, and glows when the sun is behind it. It flies from the 201 m pole above its white octagonal base, and floodlights pick it out at night. The flag casts its shadow and streams southeast on a slowly shifting northwest wind, so it shows broadside from the city. Two white lattice masts floodlight it at night with soft beams, the square is paved in pale granite with lamp-lit pools, the grand stairs climb through the terraces from the east, and a gold emblem sits on the pole's base.

**The Boulevard** looks like the real promenade: granite steps run down to a walkway at the water with LED lights in the risers, the stone balustrade sits on top, and the broad paved walk has its gray rhombus pattern. It is lined with the tall curved double-arm LED lamps, black four-globe lanterns in the central part, wooden flower planters, bins in stone rings, benches and clipped thujas. The walkway at the water ends in a bank of rough boulders piled into the sea, wet and weedy at the waterline, and is paved in big, quiet granite slabs. The balustrade stays pale after dark and opens where the piers and stairs start, clipped hedges line the central lawns, and the newer stretches have white stone benches with teak seats.

**Government House** is rebuilt from photos: sandstone towers with a columned arcade, stepped pointed loggias, a blind-arch attic and melon-ball finials, over galleried wings with obelisk pinnacles. In front are the raised terrace with its iron-grilled gates, broad steps, the flag pylon and a waving state flag. At night amber lights wash up the walls and columns and the loggias glow, and Azadliq Square is open again without the race garages.

**The Baku City Circuit district** comes from DriveAtBaku, a friend's driving game (credited in `CREDITS.md`): its roads, curbs, pavements and buildings all along the game's Formula 1 circuit (Neftchilar Avenue from the Old City to Government House, the blocks round Government House and Azadliq Square, the city streets of the circuit's northern loop, and the streets round the Old City's walls), fitted onto our map so the traffic drives on its roads and the city carries on past its edges. Its carriageways are often wider than the mapped streets, so our trees, lamps, benches, bus stops and people move back onto its pavements. Our own landmarks stay: the Old City and its walls, the Maiden Tower, Fountain Square, the Boulevard park, the hotels by Government House, and Government House itself, which stands on the game's asphalt Azadliq Square. Add `?dab-gh=1` to the address to see the game's Government House instead, or `?dab=0` to turn the district off. Phones load only the blocks round Government House, in a lighter copy.

**The Maiden Tower** is rebuilt from photos: a slightly tapering limestone drum laid in alternating set-back and projecting courses, so it reads striped from afar, with the wedge-shaped east buttress and its rounded shoulders, slit windows, the arched window and the doorway with its steps, and a roof terrace with a railing and a small flag. The round bastion and the wall stretch stand beside it, and at night flush ground lights wash it warm.

**The Palace of the Shirvanshahs** is rebuilt from photos: the palace block under its big dome, the Divankhana with its arcade and faceted dome, the Shah Mosque and its slim minaret with an iron-railed balcony, the burial vault with its star-patterned dome, Murad's Gate, the lane gate with its dark wooden doors, the arcade of carved Bayil stones and ram tombstones, the bathhouse ruins and the garden pool, with tall cypresses by the minaret and walls with lanterns stepping down the hill.

**Deniz Mall** stands on its pier on the Boulevard: eight white petal shells around blue-green glass, the copper bud with its lantern on top, and the dark base with its curved glass shopfront and grand stairs. At night the petals glow from below, fading toward their tips, and the floors light up behind the glass. "Go to" has a view of it from the sea.

**The Crescent Hotel** stands as it was finished in 2024: a glass disc on edge with an arch cut from its lower half, framed in pale metal, with two glass towers carrying its crown. It sits on a terraced podium with a broad stepped plaza leading up to a glass hall under a wavy canopy. After dark, blue LED lines trace its rim, the arch and the canopy's edge, and the podium's halls glow a warm, dim amber. Its glass mirrors the sea and the city as well as the sky, banded floor by floor, so it reads as blue-gray glass from above and from across the bay. In front lies its plaza: striped granite with garden lamps, planted beds between zigzag paths, and a fountain pool whose jets dance all day and glow violet, blue and magenta at night. The approach bridge rises on twin round piers to the podium deck. Next door stand the Crescent Mall, clad in a barcode of chocolate, bronze and khaki panels over a band of shop glass, and the rounded City Tower, its crown sliced at a slant toward the sea.

**Highland Park's slope** is built after photos: the grand staircase climbs the hill from Gulustan Street in pale limestone flights between stepped parapets, with a light under every step's nosing after dark and tall lamp posts with five white globes at the landings; beside its top a curved balcony on corbels stands out from a carved retaining wall, with twin curved stairs climbing either side of it to the terrace. The funicular runs its two dark blue cars up and down the hill all day, passing on the loop halfway, in a cutting between rusticated limestone walls with stairs beside the track, through a tunnel under two streets, between its two glass-vaulted stations: the tall swept one at the foot facing the Boulevard and the low one at the top. You can walk the stairs and the cuttings. By the Old City's west wall, the Icherisheher metro entrance is its low glass pyramid in a white steel grid on a limestone plinth, with the entrance under a canopy hung from two masts.

**The new skyline's glass:** the Port Baku Towers wear seamless, blue mirror glass with faint mullions, and every pane is tilted a hair off true, so the reflected sky and city break up the way real curtain walls do instead of mirroring like one flat sheet. Crescent City gets the same softer treatment. All the towers' glass reflects the sky at its real brightness rather than as dull gray-blue. At night, mostly dim rooms with a few bright and a few under cool LEDs speckle the glass, still speckled from across the bay rather than glowing as one slab.

**Victory Park** (Zəfər Parkı, on the east seafront) is built after photos. The Victory Arch's two white pylons, 44 m tall at the entrance and stepping down along the park, are pleated with a fin for every column, with twisted blades inside and a pierced canopy of branches and leaves between their tops; at night the blades glow amber and the canopy gold. Beside it the round museum carries a tilted lawn on its roof, painted with a pale stone ornament and crowned by the chrome figure-of-eight Victory Monument, over a white ribbed ring and glass. Cascade pools, terraces with white seats, round plazas and the flag at the east end fill the park, among open lawns and rows of young trees.

**The crossroads** are laid out from OpenStreetMap's crossings and signals: lane lines stop short of the junction, kerbs round off at the corners, and the zebras (in worn off-white paint) have lowered kerbs and yellow tactile paving. Signalled junctions get stop lines, lane arrows and black traffic lights on poles or mast arms, with visored three-lens heads, a green and red countdown, and pedestrian figures that flash before red. They change on a real cycle and the cars obey them. Blue crossing signs stand at the zebras without lights, no-entry and one-way signs where one-way streets meet a junction, and slate-blue street name plates ("... küçəsi") on the corner buildings. Phones skip the crossroads, so they stay as light as before.

**The city's colors** are measured against photos of Baku: the limestone, the paving and asphalt, the winter lawns, the slate blue-gray Caspian, the sky by day and the near-black sky at night. A filmic tone curve (AgX) keeps the shade on a sunlit street reading as gray stone rather than dark brown and the sky a clear blue. After dark the sea goes near black, the limestone buildings are floodlit amber, the old lanterns glow sodium orange and the newer lamps warm white. The flags are the real sky blue, red and green, in satin.

**The city's look:** every building gets one of five facade styles, chosen from where it stands and how tall it is: rubble-stone Old City houses with wooden shah-nishin balconies and green shutters, oil-boom limestone mansions with arched shopfronts and balustrades in the center, Soviet blocks with glazed loggias, stone-clad modern buildings, and glass towers. Real ledges stand out of the walls and throw shadow lines down them (the mansions' corniced eaves and the band over their shopfronts, the Old City's stone copings, the Soviet blocks' roof edges), the mansions' stone balconies, the Old City's wooden shah-nishins and the Soviet blocks' balconies (glazed in, in stacks up the wall, or open on their slabs) stand out in 3D on the bays their facades paint them (near the camera; farther off the painted facade alone looks the same), and windows sit back in the wall: walk past and you see the reveal at the side, with the sun casting the lintel's shadow into the window. After dark the windows light up in many shades (warm bulbs, cooler LEDs, the odd television, many only dimly lit), each with a room behind the glass that shifts as you walk past, and most of the center's limestone buildings are floodlit gold from below. Walls are weathered (soot and rain streaks under the cornices, darker splashed bases, stains, each building aged a little differently) and darker low down where the street's buildings hide the sky; shaded streets and walls get the warm light bounced off the sunlit city around them, so shade reads as gray stone rather than deep blue; flat roofs are patched. Roofs carry water tanks, air conditioners, satellite dishes and stair huts. Streets are asphalt with lane markings (the two halves of a divided avenue meet along the middle), the Old City lanes are cobbled, paths and plazas are paved in limestone slabs, and the lawns are grass you can see the blades of close up (a map of blade strokes painted in code), with clover patches and dry spots, turning paler when you look low across them. About 43,000 trees and bushes of eight kinds (plane trees, mulberries, acacias, Eldar pines, cypresses, olives, fan palms on stretches of the seafront, and oleander and boxwood bushes) line the streets and fill the parks: a street gets one species at one spacing, standing in cast-iron grates, curbed soil pits or limestone planters, while the Old City's lanes stay bare; park paths get alleys of one species and the lawns between them groves. They're drawn from 19 tree models built in code after photos of Baku's own trees, several per species and mixed so that no two neighbours match: plane trees as forked domes, tall street leaders and old spreading giants with peeling olive-and-cream bark; round and pollarded mulberries; black locusts, umbrella-shaped silk trees and pagoda trees; young, old and forked Eldar pines with flat needle pads on bare trunks; slender and broad cypresses; three-stemmed and gnarled silver olives; skirted and trimmed fan palms; clipped boxwood and oleander. Each has a trunk and curving limbs, branches and twigs carrying leaf clusters painted for its species, and every tree is turned, scaled, leaned, bent and tinted a little differently, with its own gaps in the crown and a shadow that matches it. Leaves glow when the sun is behind them, and the lamps light the crowns from below at night. Farther away the trees simplify in two steps, so the city stays smooth. Around 5,400 street lamps (cast-iron lanterns in the center and along the sea wall, tall poles on the avenues and elsewhere) each throw their own pool of light at night onto the streets, the lower floors, the trees above and the people and cars passing underneath, and the Boulevard has benches, fountains, broad stepped terraces down to a walkway at the water's edge, guarded by the Boulevard's sea balustrade (a pale stone plinth, square stone piers with caps and three steel rails between them, with benches facing the sea along the walkway and white drum bins beside them) above the rocks (an iron railing on the jagged stretches), the yacht club's pontoons and the other jetties standing on concrete posts over the water (with only the odd person strolling out on them), and a choppy Caspian with crossing waves, rough and calm wind patches, and whitecaps where the wind is strong. Mapped trees, benches and fountains come from OpenStreetMap; the rest are placed by rule along streets, paths and parks.

## Notes

- **Cloud sessions:** `npm run data:fetch` needs `overpass-api.de` and `s3.amazonaws.com` (elevation tiles) in the cloud environment's allowed domains.
- **Sharing by link:** GitHub Pages works on private repos only with a paid GitHub plan. Students can get GitHub Pro free through GitHub Education. Otherwise, make the repo public when you're ready.

## Credits

Map data © OpenStreetMap contributors, available under the Open Database License (ODbL). Terrain from SRTM, courtesy of the U.S. Geological Survey, via the Terrain Tiles open dataset. Full list in `CREDITS.md`.
