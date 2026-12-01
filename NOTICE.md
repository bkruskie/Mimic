# Notices

## System Reference Document 5.2.1

This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

The SRD content lives in `packages/ruleset-dnd5e/content/srd-5.2.1/`. It was converted from a Markdown edition of the SRD by `tools/srd-import/import.mjs`. Mimic Box VTT is compatible with fifth edition; it is not affiliated with or endorsed by Wizards of the Coast.

## Demo campaign and sample characters

The demo campaign, "The Dark Lamp" (`apps/companion/src/studio/demo/`), is original to Mimic Box: its story, world pages, handouts, maps and pictures were written and drawn in code for the project, and are released with the code under the MIT licence. Its encounters use creatures from the SRD 5.2.1 bestiary (CC-BY-4.0, attribution above); the adventure's summary in the app carries that attribution.

The token figures (`apps/companion/src/components/figures.ts`), one for each kind of creature, are original drawings made for Mimic Box from simple shapes, and are released with the code under the MIT licence.

The sample characters (`packages/ruleset-dnd5e/src/samples.ts`) are built from SRD 5.2.1 classes, species, backgrounds, spells and equipment (CC-BY-4.0, attribution above). Their names and notes are original.

## PDF.js

The studio turns PDF handouts into page pictures with PDF.js (`pdfjs-dist`), Copyright Mozilla Foundation, licensed under the Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0). It is loaded only in the DM's studio and never sent to players. Its image decoders and colour profile are served beside the app in `pdfjs/`, each with its licence file: JBIG2 (PDFium, BSD-3-Clause), OpenJPEG (BSD-2-Clause), qcms (MIT) and the CGATS001Compat colour profile (CC0 1.0).

The browser tests' PDF, `tests/e2e/fixtures/letter.pdf`, is original: `tests/e2e/fixtures/make-pdf.mjs` writes it.

## 3D dice

The 3D dice (`apps/companion/public/dice/`, and the face table `apps/companion/src/dice3d/faces.gen.ts`) are converted from "Polyhedral Dice Set for DnD" by bronkula, https://www.thingiverse.com/thing:3472349, itself remixed from Tim Edwards' "OpenSCAD Polyhedral Dice", https://www.thingiverse.com/thing:1043661. The set is licensed under Creative Commons Attribution (CC BY, https://creativecommons.org/licenses/by/); its LICENSE.txt reads "licensed under Creative Commons - Attribution" and names no version. Changes: the STL meshes were welded, centred, scaled, quantised to 16 bits and split into body and numbers by `tools/dice/convert.mjs`. The app shows this credit beside the SRD's.

## Fonts and icons

Any bundled fonts and icons are listed here with their licences as they are added.
