# StackCarve

StackCarve is a browser app that turns a photo, a 3D model or just an idea into CNC cut files for a sheet sculpture: thin slabs standing apart on rods like a sliced head, a portrait built up in painted layers, a stack of layers, or a wall panel of wave-cut fins. Everything runs client side. It is set up around a Sienci AltMill MK2 (48 × 48 in bed), Fusion 360 for CAM, and 4 × 8 ft sheet stock, with decimal inches throughout.

Live app: https://creekdawg12.github.io/stackcarve/

## How a project runs

The app is four steps across the top. Any step can be opened at any time; the main button at the bottom of the left panel always names the next thing to do.

1. **Plan.** A short brief on the left: what you are making (line-art slabs, wave wall, painted portrait, face plaque, solid slabs or statue), from a photo or a 3D model, how big on the wall, how far off the wall, stock thickness, sheet size, and optionally how many 4 × 8 sheets you have and what one costs. Beside it is the plan sheet, worked out before anything is loaded or cut:
   - **Front and side views** to scale, drawn the way the chosen style will cut the piece, plus the piece next to a 5 ft 8 in person.
   - **Quantities:** pieces, finished size, sheets to cut, 4 × 8 sheets to buy, rods and spacers or pins, weight, and cost if a price is set.
   - **Compare:** the same build at other thicknesses, gaps or styles, with pieces, sheets and weight. Tap a row to use it.
   - **Notes:** whether the largest part fits the sheet, whether the job fits the stock on hand (with one-tap fixes such as a size that fits), too many or too few pieces, and when the weight calls for a French cleat.

   The numbers start as a rough estimate for a typical portrait, tighten to an estimate measured off your photo or model once it is loaded, and are replaced by the generated figures (in ink, with the total cut length) after Generate. **Print this plan** gives a one-page sheet for the shop.

   Under **Depth off the wall**, slab builds offer quick depths: **Low relief**, **Deep** and **Half round** (15, 30 and 50 percent of the width) for a photo, and **Front third**, **Front half** and **Whole model** for a 3D model.
2. **Design** or **Model.** For a photo build, this is where the picture comes from: describe the piece and have ChatGPT draw it, bring your own photo, or take a view of a 3D scan. Each picture is shown as it would be cut and scored, and one is chosen (see Design, below). For a wave wall, the step opens on a picture of the panel and a gallery of looks, with an optional subject. For a painted portrait, it opens on the piece as it will look painted, with a sample until you add a photo. For a model: choose the file and turn it the right way up, or, with no model yet, follow the three steps there from a description to a 3D file (see Model, below).
3. **Slices.** Generate, then check the piece in 3D, as raw sheet, painted white or black, or a painted portrait in its own colors. The panel lists what came out and anything to check before cutting. The rod map, hollowing, rods or pins, and part numbers are tucked into folds here.
4. **Sheets.** The nested sheets, the **Before you cut** checklist, and the cut files.

The last brief is remembered in the browser, so the app reopens on your stock and sizes. **New project** in the menu at the top right clears it.

## Design: from an idea to the picture you cut

This part is for the styles cut by depth. A painted portrait goes by the light in a photo and skips all of it (see Painted portrait, below).

Wall art only needs a picture, because StackCarve works the depth out on the device. So the Design step gets a good picture and checks it before any wood is planned around it. It uses your own ChatGPT plan through the ordinary ChatGPT site: no API, no key, nothing to set up.

1. **Say what it should be**, for example "English bulldog face, grumpy, big jowls". **Open ChatGPT with the prompt** opens ChatGPT in a new tab with the whole prompt already in the box, and copies it as well in case the box comes up empty. Send it.
2. **Copy the picture** ChatGPT makes (press and hold, or right-click, then Copy image), come back and **Paste**. Ctrl+V, dropping a file and **Choose photos** work too.
3. The prompt asks for **four takes on one sheet**: true to life, simplified, exaggerated and geometric. StackCarve takes the sheet apart into four pictures, each cropped and cut out from the white background. If the designs touch, or the sheet comes in whole, **cut it into quarters** splits it by position instead.
4. **Judge** runs the depth model on each picture and shows it the way your plan would cut it, with two scores from 0 to 100:
   - **Detail kept:** how much of the shape survives at your slab spacing or layer thickness.
   - **Sturdy:** how few pieces come out loose from the main body or sliver-thin.

   Each picture gets a verdict (Good to cut, Worth a tweak, Needs rework) and the main button offers the top pick. The scores follow the plan: thicker stock or a smaller piece keeps less detail, so one picture can pass on one brief and fail on another. The large view shows the piece at about the size it looks from 10, 20 or 40 ft, and slab builds can be seen at an angle or dead on.
5. **Ask ChatGPT for changes** writes the follow-up: it names the design by its place on the sheet, lists what the checks call for (simplify fine detail, thicken thin parts, push the depth, show the whole subject) plus anything you type, and asks for that one design on its own. Paste it into the same ChatGPT chat, then paste the new picture back.
6. **Use this one** makes a picture the one the slicer works from. **Fine-tune** opens the cutout brush and the depth controls for it (see From a photo).

**Ask Claude** copies a numbered sheet of the pictures as cut and opens Claude with a short question, for a second opinion on which one reads best from across a room. Paste the sheet into the message.

**The prompt** fold shows the text that is sent and lets you edit it; `{idea}` marks where your idea goes. The built-in prompt asks for what the depth model and a router both need: one matte gray material under soft, even light (so shading reads as shape, not as paint or shadow), a straight-on view, deep rounded forms with a strong outline, no thin or floating parts, and a plain white background with space around each design (so the designs can be told apart and cut out).

Pictures wait in a tray of up to 12. The tray, the idea and any prompt edits are kept in this browser only, so leaving for ChatGPT and coming back loses nothing, even if a tablet drops the tab in the meantime. A project file saves the picture in use, with its depth and cutout, and not the rest of the tray.

## Model: from a description to a 3D file

A 3D model gives the truest piece, because it has real sides and undercuts where a picture only has a front. With no model file to hand, the Model step walks from a description to one in three steps. StackCarve writes the prompt and points the way; the drawing and the modelling happen on other sites, on your own accounts.

1. **Describe it.** Tap an idea (a man in sunglasses, a bulldog, a horse and others; a sitting bear or an owl for a statue) or type your own, then **Open ChatGPT with the prompt**. The prompt asks for one picture of the subject as a matte gray clay sculpture: a whole solid and not a relief, seen a little from one side so the depth can be read, with bold forms, nothing thin, and anything worn (glasses, a hat) thick and joined on. Save the picture ChatGPT makes. A photo you already have can go straight to step 2.
2. **Turn the picture into a 3D file.** Upload it to an image-to-3D site and download the model as GLB, OBJ or STL. The step links to Hunyuan 3D, Tripo and Meshy. Each is its own service with its own sign-in and limits, and what is free changes: in December 2026 Hunyuan 3D and Tripo had free tiers with limits, and Meshy let only paid plans download from its current engine. Only the shape is used, so skip the texture where a site lets you.
3. **Bring the file here.** **Choose the 3D file**, turn it to face you, and generate. If the shape is off, ask ChatGPT to change the picture and run it through again.

A picture first, and not a text-to-3D box, because the subject can be seen and put right before a 3D run is spent on it. The idea is the same one the Design step uses, and it is kept in this browser with a note that the prompt went out, so a phone that drops the tab while you are away comes back to the Model step with the idea still there.

With a key from a paid Meshy plan, **Make a model from a photo** in the same step does step 2 without leaving the app (see Meshy image-to-3D, below).

## Six ways to build

| Style | What it makes | What holds it | Where the numbers go |
|---|---|---|---|
| **Line-art slabs** | Thin slabs on edge with air between them, like a sliced sculpture: a head or a figure coming out of the wall in deep relief | Threaded rods through the body of the slabs, a spacer in every gap, nuts on the ends | In the strip along the back edge |
| **Wave wall** | A whole panel of fins on edge: waves on their own, or a subject rising out of them. Needs no picture | Tabs on each fin tapped into a slotted backer board | In the hidden strip along the back edge |
| **Painted portrait** | A photo as a stack of thin layers cut by its light and shade, each painted its own color, on a round, square or 4 × 5 board | Glue, each layer to the one below | Under the next layer, where one hides it |
| **Face plaque** (terraced) | Layers parallel to the wall, contour-map look. Layer 1 sits on the wall | Short pins between neighbours, only where the layer two steps up hides the hole | Under the next layer toward the viewer |
| **Solid slabs** | Slabs on edge, touching, with a flat back against the wall, for a solid carved look | Glue, lined up on two rods through a hidden strip along the back edge | In the back strip, under the next slab |
| **Statue** | Free-standing stack, slices across the axis you pick | Two pins at every layer joint | Anywhere the next layer covers |

A photo builds a plaque or slabs from a depth map (see below), and a painted portrait from its light and shade. A statue needs a 3D model. A 3D model also gives the truest slabs: the real shape all the way round, undercuts and all, where a photo only knows the front.

### Line-art slabs: a sliced sculpture on rods

This is the piece you see cut from a 3D head and hung on a wall: forty or so profiles of the face, each a thin plate standing on edge, with a gap between each and the next. Dead on it reads as fine lines; step to one side and the lines close up into the form.

- **Depth makes it.** A new piece opens half as deep as it is wide (20 in wide, 10 in off the wall), and that depth follows the width until you type one of your own. A real head cut off at the ears is a little over half as deep as it is wide. A depth you set is kept, also when you switch styles; the other styles open shallow.
- **The gap** opens one and a half slabs wide: 3/8 in for 1/4 in stock. Wider uses less wood and shows more wall.
- **Rods through the slabs.** Slabs that stand apart are held by their rods and nothing else, and a thin plate held only along its back edge bows, closing the gap at the front where it shows. So the rods run through the body of the slabs: two along the back edge that nearly every slab shares, then as many more as it takes for no part of a slab to be further than **Furthest from a rod** (Slices step, 4 in to start with) from one. A rod passes through a row of neighbouring slabs and stops where the next is too small to take a hole. Rods are kept 3/4 in or more back from the profile, the top and the bottom, so they sit in the shadow between the slabs; only a slab with no room for that gets a hole nearer its edge.
- **Hardware.** Holes are drawn 9/32 in for 1/4-20 threaded rod. Every rod takes a spacer in every gap it crosses (print them, or cut them from tube), and a washer and nut on each end, which clamp the stack into one rigid piece. A rod that ends inside the stack, against the next slab, takes a thin nut, which fits in the gap; with a gap too small for one (under 3/16 in for 1/4-20 rod), that end is cut flush and glued into its last slab with a drop of epoxy. The plan gives the count of rods, the feet of rod to buy and the spacers; the checklist gives each rod's cut length.
- **The rod map** (Slices step, and `rod-map.svg` in the download) draws every slab's outline over the others, seen from the side, with each rod marked and its cut length, the slabs it passes through and its spacers listed. It is the drawing to have at the bench.
- **Hanging.** Upright slabs hang by the upper rod along the back edge: two screw hooks in the wall under it, each in a gap. For a heavy piece, or for slabs that run side to side (whose rods stand upright), turn on **Add a backer plate to hang it by**: the flat backs glue to a plate cut to the outline, which takes a French cleat.
- **Pieces no rod can hold.** A sliver at the end of the stack, or the tip of an ear cut off from its slab, may be too small for a hole. With no backer plate there is nothing to hold it, so it is left out and the checks say how many were. With a backer plate it is cut, and listed for gluing to the plate.
- **Hollows sealed inside a model.** Scans and generated models often carry surfaces inside them: the inside of a mouth, an eyeball, a hollow shell. A hole that solid slabs close off at both ends is such a pocket and is cut solid. A hole that comes out into the open, like the loop of a handle or the space behind a pair of glasses, is kept.

Wall art from a model needs it oriented face toward you with the top up. The Model step shows that view, with the grid as the wall and an orange arrow for up. The rotation rings, the quick buttons (Stand it up, Turn it around) and the exact angles all work.

### Wave wall: fins in a slotted backer

This is how wave wall cladding is built: every fin has a straight back edge with tabs and a sculpted front edge, and a backer board has one slot for each tab. Screw the backer to the wall, tap the fins in, and the fronts add up to one flowing surface. There are no rods and no spacers. The 3D view on the Slices step opens with the panel as it will hang; **Pull apart** spreads the fins.

- **The panel.** Set its width and height on the Plan step, and that is the size it comes out: the backer is that wide and the fins are that long. The fins are spread evenly across it, so the gap you ask for opens by a hair (under 1/16 in) to fill the width; the plan and the checklist give the real figure. A gap about as wide as the fin looks right. **Deepest fin** and **Shallowest fin** are measured off the backer, and the waves are stretched to reach both. The depth off the wall in the plan adds the backer's thickness.
- **Looks.** The Design step opens on a large picture of your panel as it will hang, and a gallery of twelve looks to start from: Ocean swell, Slanted swell, Wind on sand, Lake ripple, Crossing seas, Current, Silk drape, Canyon layers, Ridges, River stones, Dunes and a flat field. Every tile is drawn at your size, in your stock and with your fin spacing, from the same heightmap the slicer cuts, so what you pick is what you get. **Shuffle** gives a new variation of the same look. The pictures are drawn in the browser with WebGL; where it is missing, the flat drawing from the plan sheet stands in.
- **The waves.** Ten patterns sit behind the looks (Swell, Ripple, Dunes, Wind on sand, Rings, Ridges, Terraces, Stones, Drape and Current), with the wave height as a share of the depth, how many cross the panel and, for the ones that travel, the direction. **Shuffle the waves** on the Plan step does the same as Shuffle in the gallery. **Flat** makes an even field of fins.
- **A subject.** A face, a figure or an animal can rise out of the waves. Tap an idea (a face in three-quarter view, a whale's tail, a horse's head and others) to fill in the ChatGPT prompt, paste or choose a picture, or bring a 3D scan. Once a subject is in use, drag it on the little panel to place it and set its size; the panel keeps the size you typed. The waves drop to 30 percent of the depth so the subject stands clear, and come back up if you remove it. On a panel, a subject is judged on its own at the size it is placed at, not with the waves around it.
- **3D scans.** **Bring a 3D scan** opens a scan (OBJ, GLB, STL or PLY, as exported by phone apps such as Polycam, Scaniverse or KIRI Engine) on a turntable. Turn it until it looks the way it should come out of the wall, then add that view to the tray; add a few sides and let the tiles say which carves best. A view carries the scan's measured depth and exact outline, so there is nothing to estimate or cut out. This works for the other photo styles too, and dropping a 3D file on a wave wall opens it the same way.
- **Tabs and slots.** Tabs sit in rows shared by every fin, no further apart than you set. A router leaves round inside corners, both in a slot and where a tab meets its fin, so each slot is drawn longer than its tab by two bit diameters: the tab and the small fillets at its root then land in the part of the slot that is cut to full width. Set the bit you will use. Cut one slot and one tab from scrap first and adjust the slot clearance until a tab goes in with a light tap.
- **The backer.** Cut from the same stock. A tab stops 1/32 in short of the board's back, so a fin always seats on its face whatever the wall is like. Its label and up arrow are etched on the face that goes against the wall. It stops just inside the fins' ends and reaches one gap (never less than 3/8 in) past the outer fins, so their slots stay closed and the board shows at the ends as it does between fins. A backer wider than the sheet is split into boards that meet behind a fin, whose tabs sit half in each board and hold the seam together.
- **Close-set fins.** With a gap under 1/4 in there is too little board left between neighbouring slots, so every other fin's tabs are stepped along the fin and the slots fall in two lines. The board keeps its strength, and fins can even touch.
- **Limits.** A fin cannot be longer than the sheet, so the panel height is limited by your bed (about 46 in on a 48 in bed). The width is not limited.

### Painted portrait: layers cut by light and shade

This is the layered portrait seen in shop videos: a dozen thin layers on a round board, dark at the bottom and bright on top, that read as a face from across the room. Height here is brightness, not depth. Layer 1 is the outline of the person, and every layer after it covers the parts of the photo that are at least so bright.

- **The photo.** A face lit from one side, filling most of the picture, comes out best. Old black and white prints work too. The person is cut out, the face is found and the picture is framed on the board, all on the device: two small models (about 400 KB) come with the app, so nothing is uploaded and nothing big is downloaded. With no person in the picture, the whole photo is used and can be cut out by hand.
- **Painted** shows the piece as it will hang: every layer in its paint, with the shadows that stock this thick throws. It is drawn from the very outlines that get cut. **Save picture** keeps it as a PNG.
- **Frame.** Drag the photo in the outline of the board, and pinch, scroll or use the slider to come closer. **Frame it for me** goes back to the automatic framing. The board can be round, square or 4 × 5.
- **Touch up.** Three brushes: **Cutout** for what is left out, **Held low** for what should stay in the darker layers, and **Fine detail** for where small pieces and sharp edges are kept. The app makes a first pass at all three: clothes held low, eyes and mouth kept fine. **Undo** steps back, and **Start over** returns to that first pass.
- **The layers.** The number of layers, how high clothes may climb, how much the light is evened out, how far outlines are rounded, and the smallest piece worth cutting. The picture and the count of pieces follow as a slider moves.
- **The paint.** Six palettes (Ember, Walnut, Steel, Silver, Olive and Rose). Tap any color to change it; the layers in between are mixed from the ones on either side. Changing the paint never changes a cut.
- **Size and stock.** A new piece opens 24 in across, with 12 layers of 1/8 in stock on a board of the same: 1 5/8 in deep in all. At that size the 18 portraits this was tried on came to between 37 and 99 pieces, and all but one fit on one 4 × 8 sheet. **Leave out pieces under** in the plan's notes, or **Smallest piece** in the Design step, brings the count down.
- **Cutting and gluing.** Generate gives the same numbered parts and nested sheets as the other styles, plus the board (`BK`), and the checklist gives the color of each layer. The files do not yet mark where a piece lands on the layer below, so keep the preview beside you and lay out a whole layer dry before gluing any of it.

### Size

- **Width** (photo) is the width of the cut-out subject on the wall, not of the photo frame; the height follows. Projects saved before the planner keep their old meaning (frame width) and offer a one-tap switch.
- **Height of the model** sets the scale for wall art from a model; **Depth off the wall** is how much of the model stays in front of the wall plane (0 keeps it all). A face usually wants the front 40 to 60% of the head.
- **Flatten the depth** (Model step) squashes depth toward the front for a shallower piece.
- Slices with nothing in front of the wall plane are dropped from the ends, and the plan reports the finished size of what is left.

### Slabs

- **Slabs run** up and down (stacked left to right) or side to side (stacked bottom to top).
- **Gap between slabs** spaces them apart: the piece reads as line art and uses about half the wood. With a gap, the slabs are held on rods through their bodies (see Line-art slabs, above); at 0 they touch and are glued.
- **Hidden strip at the back** (Slices step) is reserved for the back rods and the numbers. Hollowing never eats it.
- **Rod hole** is what gets routed: 9/32 in suits 1/4 in rod, 13/32 in suits 3/8 in rod.
- **Backer plate** adds a silhouette plate for hanging hardware; the slabs' flat backs glue to it.

### From a photo

Wall art only shows the front surface, so a depth map of the photo is all the 3D the slicer needs. The **Fine-tune** view of the Design step offers two depth sources and a cutout, all computed in the browser. A single photo added on its own opens straight into it; pictures judged in the tray arrive with their depth already estimated.

1. **Estimate depth** runs Depth Anything V2 Small (Apache-2.0) through Transformers.js, on the GPU via WebGPU when the browser has it, otherwise on the CPU. It predicts relative depth from a single photo: the nose comes forward, the ears fall back toward the wall.
2. **Cut out subject** runs RMBG-1.4 to separate the subject from the background. The resulting mask is the silhouette of the piece. RMBG-1.4 is licensed for non-commercial use; swap the model id in `src/defaults.ts` if that matters to you.
3. The stage shows the photo with the cutout painted over it and the depth that will be cut. Paint with the Remove or Keep brush to fix edges or drop the body below a face. **Keep largest** drops specks, **Fill holes** closes eyes and gaps, **Undo** steps back through strokes and cleanups. After the cutout the wall plane is fitted to the back of the subject automatically.
4. **Fine-tune the depth** holds the rest: wall plane, black and white points, gamma (below 1 pushes the nose out), smoothing, and the brightness fallback that needs no download.

The main button leads through depth and cutout, with **Generate without it** beside it if you would rather skip them.

Models download from the Hugging Face Hub once (roughly 50 to 150 MB in total) and are cached by the browser; the ONNX runtime comes from jsDelivr. Nothing is uploaded anywhere. Shoot the subject head-on, filling the frame, against a plain background.

Depth and mask are autosaved to the browser (IndexedDB) as you work, so a tab that crashes or reloads offers to restore the session; the project file is still the real save, and a banner reminds you. Each AI model is released from memory as soon as its job is done, and tablets run the cutout at a smaller size, both to stay inside mobile Safari's memory limits. Photo depth is relative, so **Depth off the wall** sets how far the closest point stands out and **Depth at the edges** (Slices step) sets the minimum depth inside the silhouette, which gives every slab a flat back to glue and drill. Saved projects embed the depth and mask so reopening one does not rerun the models.

### Previews

Slices: drag to turn, pinch or scroll to zoom, two fingers or right-drag to pan, tap a part to select it; + / − / Fit buttons top right. **Wood**, **White** and **Black** show the piece as raw sheet or painted, with every cut edge drawn as a fine line; a painted portrait has **Painted** as well, in its own colors. Slabs standing apart open as they will hang, seen from one side with their rods, spacers and nuts; touching slabs and layers open pulled apart a little. The camera holds while you pull the stack apart or select parts. Sheets: drag to pan, pinch or scroll to zoom, + / − / Fit over the drawing. Changing a setting keeps the last result on screen, marked out of date, until you regenerate.

### Keeping only what shows

Hollowing removes the inside of each layer wherever both neighbours also cover it, less a glue margin and a wall. Steps that show on the finished piece stay solid. Voids narrower than the minimum feature are left solid. Small parts are nested inside the voids of bigger parts.

### Rods for slabs that touch

Touching slabs are glued, so their rods only line them up. The app picks up to two rod columns that fit the most slabs. A rod hole is only placed where the slab above covers it, so no hole shows on a visible step. A slab that takes one rod is still fully located by the rod plus its flat back edge against a straight board. Slabs that fit no rod (the few at the very top and bottom) are listed for glue-up by eye. The checklist on the Sheets step and `assembly.txt` in the ZIP give each rod's position, span and cut length.

### Hidden pins (terraced)

Pin holes go through two layers, so a hole only ends on a hidden face if the layer two steps up covers it. StackCarve only places pins where that holds; the last interface or two are glued without pins and listed in the warnings. A painted portrait has no pins at all.

### Numbers

Each piece gets an etched label (`17/42`, with A/B suffixes for islands) plus an up arrow, drawn as single-stroke polylines for a V-bit. In wall art the label is only placed where the next piece hides it; a piece with no hidden spot is left blank and listed in the warnings. Slabs standing apart show only their edges from the front, so a number that does not fit the strip along the back edge goes on the face of the slab. The sheet map CSV identifies every part either way.

## Included in this build

- **Mesh input:** STL, OBJ, GLB and PLY through Three.js loaders, with welding, winding fix, and manifold diagnostics.
- **Photo input:** AI depth (Depth Anything V2 Small) or brightness heightmap, AI cutout (RMBG-1.4) or threshold mask with a brush editor, depth curve (floor, levels, gamma, blur), terrace quantization with marching-squares contours, or slab profiles per band.
- **Wave wall:** a panel of fins from ten surface patterns and twelve looks, alone or with a subject placed on it, drawn as it will hang with WebGL; tabs on the fins and a slotted backer sized for the router bit, boards split to fit the sheet.
- **Painted portrait:** the person, the face and its features found on the device with MediaPipe's selfie segmentation and face detection models (Google, Apache-2.0; see `public/models/NOTICE.txt`), rewritten in plain TypeScript; tones evened out and stepped into layers that always lie on the one below; outlines rounded and small pieces dropped with the router bit in mind; a painted preview with real shadows; six palettes. The sample is a made-up man, a 3D scene from Heirloom Press.
- **3D scans as subjects:** a scan on a turntable, rasterised from the side you choose into measured depth and an exact cutout, for any photo style.
- **Design:** a prompt handed to ChatGPT by link and clipboard, sheets taken apart by background and connected subjects with a quarter-cut fallback, each picture judged on the device as it would be cut (detail kept, sturdiness), follow-up prompts, and a contact sheet for a second opinion.
- **Planning:** estimates from a front view of the subject (photo depth, a rasterised model, or a built-in sample), checked against the real slicer and nester in the tests; sheet counts are given as a range when the estimate straddles a sheet.
- **Model from a description:** three steps in the Model step, from an idea to a 3D file: a ChatGPT prompt for a picture made to be turned into a solid (a bust for wall art, a stout whole figure for a statue), links to image-to-3D sites, and the file brought back. No API and no key.
- **Model from a photo:** pluggable `ImageTo3DProvider` interface with a Meshy implementation, under the Model step. The API key stays in browser `localStorage`.
- **Slicing:** statue slices along X, Y, or Z; terraced slices parallel to the wall with a back-plane cut and silhouette base; slab slices clipped to a flat back, horizontal or vertical, touching or gapped.
- **Hollowing:** wall inset, solid caps, neighbour overlap clamping, back-zone protection, minimum-feature filter.
- **Spaced slabs on rods:** rods placed through the body of the slabs by reach, kept back from the visible edges, with spacers, nuts and cut lengths counted; a rod map; pieces no rod can hold left out; sealed hollows in a model cut solid.
- **Registration:** dowels with bosses (statue), hidden pins (terraced), two shared rods (touching slabs).
- **Etching:** single-stroke labels and arrows placed in hidden zones.
- **Nesting:** skyline packer on real part outlines (0/90/180/270°) so triangular slabs interlock, first-fit across open sheets, small parts packed inside the voids of larger parts. Long parts are also tried all lying one way, and the layout on fewer sheets is kept. Sheet presets for the 48 × 48 AltMill bed, a full 48 × 96 sheet, and a 24 × 48 half sheet, with the number of 4 × 8 stock sheets reported.
- **Export:** one AC1015 DXF and one inch-scaled SVG per sheet, ZIP bundle with sheet map CSV, assembly notes, the rod map for spaced slabs, and a `.stackcarve.json` project file.
- **DXF layers:** `OUTER_CUT`, `INNER_CUT`, `DOWEL`, `ETCH`, `SHEET`.

## Shop notes

- Measure the stock with calipers and type the real thickness. A few thousandths per slab adds up over a tall stack.
- Keep the DXF nominal: no kerf or tool compensation is baked in. Fusion handles that.
- Cut parts nested inside a void before the void itself, and hold thin stock down (tape and CA, or tabs).
- Validate the first sheet in CAM and cut a scrap test before committing a full sheet.

## Run locally

```bash
npm install
npm run dev
```

Validation:

```bash
npm test
npm run build
npm run preview
```

The static output is written to `dist/`.

## GitHub Pages

`.github/workflows/deploy.yml` builds and publishes on every push to `main`. In the repository, **Settings → Pages → Source** must be **GitHub Actions**. Vite uses `base: './'`, so the build works under the repository subpath.

## Cloudflare

The same app can run on Cloudflare alongside GitHub Pages. `wrangler.jsonc` tells Cloudflare to serve `dist` as a static site, and `npm run build:cloudflare` makes a build that fits its limit of 25 MiB per file: it leaves out a 26.9 MB copy of the AI runtime that the app never requests (`scripts/prune-oversize.mjs` has the details). Once connected, every push to `main` redeploys both sites.

One-time setup in the Cloudflare dashboard:

1. **Workers & Pages → Create application → GitHub.** If `stackcarve` is not in the list, follow the link there to give the Cloudflare GitHub app access to this repository.
2. Select `stackcarve`. Keep the project name `stackcarve` (it has to match `wrangler.jsonc`) and the branch `main`.
3. **Build command:** `npm run build:cloudflare`. **Deploy command:** leave it as offered (`npx wrangler deploy`). No variables are needed.
4. **Save and Deploy.** After a couple of minutes the project page shows the address, ending in `workers.dev`.

The two sites are separate as far as a browser is concerned: saved sessions, the picture tray, the remembered brief and the downloaded AI models do not carry from one address to the other, so pick one for everyday use. The Cloudflare site is public, like the GitHub Pages one. Photos never leave the device on either.

## Meshy image-to-3D

StackCarve submits a base64 data URI to Meshy's image-to-3D endpoint, polls the task, downloads the GLB, and passes it through the same local mesh pipeline. The completed GLB is embedded in project JSON.

If direct browser requests are blocked by CORS, deploy this minimal Cloudflare Worker and paste its URL into **Model → Make a model from a photo → Proxy address**. Use a Worker you control; the authorization header passes through it.

```js
export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = incoming.searchParams.get('url');
    if (!target) return new Response('Missing url query parameter', { status: 400 });

    const destination = new URL(target);
    const allowed = destination.hostname === 'api.meshy.ai' ||
      destination.hostname.endsWith('.meshy.ai');
    if (!allowed) return new Response('Target host not allowed', { status: 403 });

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.delete('origin');
    headers.delete('referer');

    const upstream = await fetch(destination, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'follow'
    });

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set('Access-Control-Allow-Origin', '*');
    responseHeaders.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    responseHeaders.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders
    });
  }
};
```

## Geometry notes

Sections are cut with a deterministic triangle-plane sectioner and stitched into closed loops. Booleans and offsets go through an integer-scaled Clipper adapter in `src/geometry/clipper.ts`. Slice drawings use proper rotations (never mirrors), so the etched face is always the one the next layer in stacking order covers. Every cut contour is exported as a closed LWPOLYLINE; etch strokes are open.

## Dependencies note

`@huggingface/transformers` lists the Node-only packages `onnxruntime-node` and `sharp` as dependencies. The browser build never loads them, so `package.json` overrides both with the empty stub in `stubs/empty`; that keeps `npm ci` free of native downloads.

## Project structure

```text
src/
  components/   step panels, plan sheet, design stage, Three.js model/slice views, sheet view
  design/       ChatGPT prompts for a picture and for a 3D model, sheet splitting, carve scores, picture tray and its storage
  paint/        painted portrait: finding the person and face, light to layers, outlines, shading, palettes, its worker
  plan/         front field, estimates, notes, compare rows, style and angled previews
  engine/       hollowing, dowels, rods and wall-art geometry, etching, nesting, pipeline
  export/       DXF, SVG, ZIP, checklist, rod map, project JSON
  geometry/     polygon utilities and clipping adapter
  mesh/         loaders, repair, sectioning, measurement
  providers/    image-to-3D adapter and Meshy provider
  relief/       heightmap, AI worker (depth and cutout), photo slab profiles, marching squares
  stubs/        empty package standing in for node-only deps
```
