# Test fonts

Two small fonts for the MSDF engine's tests, one TrueType and one CFF, each
cut down to printable ASCII with its kerning kept.

| File | Made from | Outlines | License |
|---|---|---|---|
| `FixtureSansTT.ttf` | Carlito Regular (Debian `fonts-crosextra-carlito`) | TrueType (`glyf`) | SIL Open Font License 1.1, `LICENSE-Carlito-OFL.txt` |
| `FixtureSansCFF.otf` | Source Sans 3 Regular (`adobe-fonts/source-sans`, release branch) | CFF | SIL Open Font License 1.1, `LICENSE-SourceSans3.md` |

Both originals have a Reserved Font Name ("Carlito", "Source"). Under the
OFL, a subset counts as a modified version, which may not use that name.
These are therefore renamed "Fixture Sans TT" and "Fixture Sans CFF", in the
`name` table and in the CFF table. Their copyright, trademark and license
notices are kept unchanged.

They were made with fontTools 4.69:

    pyftsubset <font> --unicodes=U+0020-007E --layout-features=kern --name-IDs='*'

followed by renaming name IDs 1, 2, 3, 4, 6, 16, 17 and 18 (and the CFF font
name).
