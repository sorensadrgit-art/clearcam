# Anatomy Vision reference asset credits and admission policy

**No reference mesh has been approved or copied.** `manifest.json` is intentionally empty. The test suite uses invented manifest metadata, not mesh bytes or redistributable assets.

## Separate upstream rights

X-Ray Mirror at `ffc9ead78c09e2d63493645d001616285d968569` carries an MIT notice for its code. Preserve that notice if any code is adopted [5]. Its README credits BodyParts3D © DBCLS under CC BY-SA 2.1 Japan for the simplified and re-aligned models [6][8]. The project’s own GPL-3.0 code license and the upstream MIT code notice do not cover those meshes.

The BodyParts3D archive separately states CC BY 4.0 International for the database it hosts [7]. That is a potential source for independently converted geometry. It does not relicense X-Ray Mirror's converted meshes. All source candidates remain on hold until the original release, item identifiers, modifiers, applicable terms, and output bytes can be matched and reviewed. Do not copy upstream executable overrides or generate runtime URLs from source metadata.

## Admission requirements

- Keep the reviewed inventory independent of the candidate manifest. A new, edited, or self-declared “approved” entry must never authorize itself.
- Record the exact original source URL, version, source path, item ID, license, attribution, and changes. Review redistribution and compatibility terms separately from the app code license.
- Review the **output** SHA-256, byte count, normalized local GLB path, mesh scale, anatomical side, optional parent and LOD. The metadata contract uses logical `assets/anatomy/` paths; this bench's empty manifest does not publish them or derive them from source URLs or page input.
- The current gate checks metadata only. A future loader must verify the file bytes, reject undeclared/external subresources before decoding, and document validation and ownership. The empty manifest does not clear T02 for real content.

## Test photographs (not asset packs)

- **Face:** *Ellen Ochoa, official portrait*, credited to NASA. The pinned Commons page identifies the work as public domain in the United States [1]. Used only for local compatibility testing, not in the product or in promotion. NASA's images and media guidance is separate from any endorsement [4].
- **Hand:** *Open Palm of the Left Hand, Fingers*, by Eyefive45, under CC BY-SA 4.0 International [2][3]. The harness reads the verified original from the local cache and downsizes it in a temporary canvas for inference. No resized image is distributed.

Neither photograph is committed, shipped, or included in a receipt. [`anatomy-sdk-spike.py`](../../bench/anatomy-sdk-spike.py) accepts only the exact original hashes. Receipts contain aggregate check outcomes, not images or landmark values.

## Sources

[1] https://commons.wikimedia.org/wiki/File:Ellen_Ochoa,_official_portrait.jpg?oldid=1119735670
[2] https://commons.wikimedia.org/wiki/File:Open_Palm_of_the_Left_Hand,_Fingers.jpg?oldid=1293629286
[3] https://creativecommons.org/licenses/by-sa/4.0
[4] https://www.nasa.gov/nasa-brand-center/images-and-media
[5] https://raw.githubusercontent.com/Hashem-Al-Ghaili/xray-mirror/ffc9ead78c09e2d63493645d001616285d968569/LICENSE
[6] https://raw.githubusercontent.com/Hashem-Al-Ghaili/xray-mirror/ffc9ead78c09e2d63493645d001616285d968569/README.md
[7] https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
[8] https://creativecommons.org/licenses/by-sa/2.1/jp/deed.en
