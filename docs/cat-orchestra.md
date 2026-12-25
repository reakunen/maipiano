# MaiPiano Cat Orchestra avatars

To make more matching avatars, attach [the approved PNG](../public/art/cat-orchestra.png) as a visual reference and paste the prompt below into an image generator. Change the three rows to pick different musicians. In Codex, you can also ask “Follow `docs/cat-orchestra.md` to preview nine new Cat Orchestra avatars.”

## Prompt for another set

```text
Create one new square sprite sheet for MaiPiano. Use the attached Cat Orchestra
sheet as the reference for the drawing style, composition, scale and colors.
Draw nine new kitten musicians in a 3 × 3 grid. Each cell holds one equal-sized
circular portrait centered inside a narrow warm-white gutter. Leave clean
margins on all four sides. Omit text, numbers, labels, watermarks and UI.

Match the reference's 16-bit pixel art. Use chunky dark plum stepped outlines,
square pixel clusters, two-tone shading and a highlight from the upper left.
Keep the oversized heads, small paws, expressive eyes and rosy cheeks.
Use lavender, periwinkle and lilac-pink circles with two tiny gold sparkles.
Keep the ears inside the circle. Give each cat one bold, unmistakable musical
prop. The face and prop need to read at 38 pixels across.

Draw these from left to right.
Top row — a cream kitten playing a red accordion, a black kitten blowing
a gold trumpet, a silver tabby striking a rainbow xylophone.
Middle row — a ginger kitten plucking a harp, a calico playing a violet
keytar, a white kitten shaking a gold tambourine.
Bottom row — a tuxedo kitten at a turntable, a brown tabby hugging a cello,
a Siamese kitten playing a silver flute.

Give each musician a different pose and expression. Keep the face scale,
outline weight and framing consistent across all nine. Output the sheet only.
```

The example lineup is a starting point. **Preview the sheet before adding it to the app.** Check each cat in a 38 px circle on light and dark backgrounds. Look for white edges, clipped ears, missing paws and props that disappear at small sizes. If a portrait needs another pass, identify its row and column and ask to keep the other eight unchanged.

## Approved first set

![Nine pixel-art kitten musicians in lavender circles](../public/art/cat-orchestra.png)

The built-in image generation tool produced this single opaque 1254 × 1254 PNG in one call. The app displays circular crops of that same file. Keep the original PNG for exact reuse. A new generation can vary even with the same prompt.

| Row | Left | Center | Right |
| --- | --- | --- | --- |
| Top | `keyboard` | `headphones` | `conductor` |
| Middle | `violin` | `grand-piano` | `singer` |
| Bottom | `guitar` | `sheet-music` | `drum` |

<details>
<summary>Original generation prompt, verbatim</summary>

```text
Create ONE square avatar sprite sheet, a polished preview for a piano sheet-music site called MaiPiano. No text anywhere. Present exactly NINE circular profile portraits arranged in a precise evenly spaced 3 by 3 grid on a solid warm-white canvas. Every circle the same size, centered in its own equal square cell with a thin gutter of white space all around, no overlaps and no clipping at sheet edges. No titles, names, numbers, borders around cells or UI.

Art direction: an original tiny pixel-art cat orchestra, warm charming beautifully drawn 16-bit game sprites. Each avatar is a different cute kitten musician, with an oversized round head, two cat ears, tiny paws, little blush pixels, shiny expressive eyes, a tiny smiling muzzle. Same expertly art-directed sprite artist across all nine. Confident dark plum chunky stepped pixel outlines, crisp square pixel clusters like hand-placed 64x64 art enlarged with nearest neighbor, limited palette, strong clean two-tone cel shading with a highlight from upper left. No smooth vector edges, no airbrush, no 3D. Beautifully coordinated with MaiPiano's vivid violet and lavender branding, cream, apricot and midnight indigo accents. Each circle has a simple softly colored flat pastel lavender, dusty periwinkle, or lilac-pink fill, and just two miniature gold pixel sparkles. No scenery. Face and music prop should be bold, high-contrast, iconic and easily readable when shrunk to a tiny navbar circle. Keep all ears and instruments within the circle, shoulders may meet lower curve. Give each kitten personality through a distinct expression and pose but keep face scale and proportions consistent.

Top row left to right: (1) Happy orange striped tabby pianist facing forward, both white paws on a prominent row of piano keys in a violet piano at the bottom. (2) Sleepy midnight black cat wearing big lilac over-ear studio headphones with eyes closed enjoying the sound, a single small gold eighth note floating next to one ear. (3) Cream white kitten in violet bow tie conducting with a raised thin baton in one paw and the other paw up, enthusiastic open smile.
Middle row left to right: (4) Soft grey tabby sweetly playing a warm amber violin with a bow, closed eyes. (5) Black-and-white tuxedo cat in concert attire with purple bow tie playing a miniature shiny black grand piano, distinctive raised lid to one side, clear keys and visible paws, cutest lead character. (6) Calico kitten singing into a silver retro stage microphone on a stand, mouth open joyfully.
Bottom row left to right: (7) Siamese kitten hugging a small honey-colored acoustic guitar diagonally across its chest, bright blue eyes. (8) Fluffy white kitten in a little lavender beret peering at an open purple sheet music book with a large single white music-note emblem centered on the cover, no writing. (9) Ginger and white kitten with a playful wink, raising two short drumsticks above a single royal violet snare drum with gold trim.

The result is a neat collectible family of nine avatar buttons ready to choose from. Count three across and three down. Big faces, simple shapes, musical charm.
```

</details>

## Adding another approved sheet to MaiPiano

1. Save a new file such as `public/art/cat-orchestra-02.png`. Keep the first sheet unchanged.
2. Measure the new circle centers from the top-left corner and choose a crop diameter just inside the colored edges. The first sheet uses x coordinates `209, 624, 1040`, y coordinates `215, 631, 1046` and a `370 px` diameter. A new sheet may have different spacing.
3. Update [Avatar](../app/avatar.tsx) to look up the source sheet and cell for each ID. The current renderer assumes a single sheet with three rows. A tenth entry alone would point to a missing fourth row. Give the second sheet its own centers and diameter.
4. Append unique IDs and accessible names in [lib/avatars.ts](../lib/avatars.ts). Keep all existing IDs mapped to their original portraits. The [account picker](../app/account-dialog.tsx) and [profile validator](../app/auth/profile/route.ts) use this list.
5. Protect older accounts in [lib/identity.ts](../lib/identity.ts). Saved IDs are already stable. For accounts without a saved ID, keep the original nine IDs in their original order as a fixed fallback pool before expanding the list. The current fallback uses the list length, so changing it can change an older account’s portrait. New accounts can draw from the full set.
6. Update the [picker count test](../tests/password-flows.mjs) to use `avatarIds.length`. Check every crop and scroll through the picker on a narrow phone. Save a new portrait, then verify it in a second session. Check an original portrait still shows the same cat.

Run the account checks from the repository root after integration.

```sh
npm run typecheck
npm test
npm run build
npm run test:accounts
```
