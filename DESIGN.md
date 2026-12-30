# MaiPiano design

## System

The homepage pairs the upload action with an open copy of *Clair de Lune* and a carousel of playable scores. Keep the notation legible across screen sizes. The same editorial style carries through the catalog, library, score reader and transcription form.

## Typography and color

[app/tokens.css](app/tokens.css) defines the shared values. [app/base.css](app/base.css) sets the heading scale, focus rings and selection styles.

- Keep the lowercase `maipiano` wordmark in DM Sans at weight 810 with the purple piano icon. Use Instrument Serif at regular weight for page headings, section headings and score titles. Set controls and supporting text in DM Sans.
- Use `--ink` and `--muted` on `--page` and `--panel`. Respect the appearance setting in both themes.
- Use `--violet` for links and selected states. Pair `--action` with `--on-action` for primary buttons.
- Keep sheet music on white `--paper` with dark notation in both themes. Use `--sheet-stage` around the page.

## Layout

- The navigation, catalog, transcription form and footer share the same centered wrapper with a 1344px maximum width and responsive gutters.
- Keep the navigation on the page background. Use text links, a violet underline for the current section and an outlined desktop sign-in button. At widths up to 1024px, keep search and the menu toggle in the header. Show Sign in or the signed-in avatar and Your account inside the menu.
- Center the open score below the upload button on phones. Keep both outer page edges visible and crop the spread at the bottom of the banner.
- Give the waveform the full form width. Show playing levels below it in one row, or two rows on phones.
- On Transcribe, keep one decision on screen at a time after a file is loaded: Recording, Sound, then Score. Use the same numbered step markers as generation progress.
- Let the reader fill the viewport. Keep transport controls above the score and score details beside it on large screens.
- Use a 4px spacing rhythm. Give the artwork room for a visible page edge and binding. Keep card borders thin and reserve strong shadows for physical pages and overlays.

## Controls and motion

- Standard buttons are 50px tall with an 8px radius. The homepage upload button is 52px tall. Use compact controls for playback and zoom.
- Keep the active navigation underline, visible keyboard focus and high-contrast seek track. Preserve touch, drag and keyboard support in the carousel.
- Use short feedback transitions of 120ms or 220ms. Respect reduced motion.

## Exports

Import the CSS tokens through [app/globals.css](app/globals.css). See [artwork](docs/artwork.md) for the homepage source pages and social preview.
