# changes

## unreleased

### panels

- Exporting several styles keeps separate files and PostScript names even when removing characters would give two styles the same name. Export and Web Test avoid Windows device names such as `CON` and `NUL`.
- Illustrator loads the right Ductus script when a folder in the installation path contains a literal `%20` or another percent escape.
- Opening Ductus on the Home screen of Illustrator waits for the first letter before making a document. The panel could disappear while an empty document opened under the first click.
- A font that is edited while no document is open can be saved and exported. When another document is opened, a copy of it is kept for `Recover Project…`. A letter that gets a new document takes the rest of its font along.
- On Windows the tip over a letter says `Ctrl + click` to choose another one for kerning. It used to show the Command key of a Mac.
- The Kerning panel edits pairs of vertical text, for every master ([#74](https://github.com/artofufuk/ductus/issues/74)).
- A file with several fonts, such as a `.ttc`, asks which one to open ([#112](https://github.com/artofufuk/ductus/issues/112)).
- The code of the OpenType panel names the line of what it does not understand.

### fonts

- A font that is opened and exported again keeps more of itself:
  - Marks go where the font puts them, also where languages or contexts differ. They are anchors wherever anchors say the same, and feature code for the rest ([#102](https://github.com/artofufuk/ductus/issues/102)).
  - Names in other languages ([#104](https://github.com/artofufuk/ductus/issues/104)), glyph classes ([#111](https://github.com/artofufuk/ductus/issues/111)), underline, strikeout, small raised and lowered figures, and the scripts that the font is made for ([#110](https://github.com/artofufuk/ductus/issues/110)).
- Kerning, marks and joining that somebody wrote as feature code take the place of what is made from the drawing, in every export ([#101](https://github.com/artofufuk/ductus/issues/101)).
- Substitutions of a variable font that apply in a part of its range are in its static styles too ([#103](https://github.com/artofufuk/ductus/issues/103)).
- Values of feature code can change with the axes, as in `(wght=400:5 wght=700:20)` ([#106](https://github.com/artofufuk/ductus/issues/106)).
- A letter that only some masters draw stays like that in UFO, designspace and `.glyphs` files ([#105](https://github.com/artofufuk/ductus/issues/105)).
- `i` and `j` lose their dot below an accent, except in the languages that keep it, and marks over capitals take their `.case` forms ([#107](https://github.com/artofufuk/ductus/issues/107)).
- Kana can be set closer with `palt` and `vpal`, and full-width brackets and commas with `halt` and `vhal`, made from the drawing ([#74](https://github.com/artofufuk/ductus/issues/74)).
- Feature code: blocks such as `table name`, `table OS/2` and `table BASE` count ([#108](https://github.com/artofufuk/ductus/issues/108)), and so do more forms of positioning rules ([#109](https://github.com/artofufuk/ductus/issues/109)). 166,339 test texts are shaped as with fontTools.
- `include(../kern.fea);` reads a file beside a UFO or a designspace, no further away than its sources may be ([#73](https://github.com/artofufuk/ductus/issues/73)).
- `.glyphs` files keep hint corrections, glyph classes and names in all languages, and use the numbers and language tags of Glyphs ([#70](https://github.com/artofufuk/ductus/issues/70)).
- A UFO whose masters have kerning of their own keeps it, and generated features stay generated when another program changes the feature file.

### installers

- The Windows installer says where to find Ductus after restarting Illustrator. It used to give the instructions only for an installation with shortcuts, and Ductus makes none.
- Updating or removing Ductus on Windows leaves other files in the extension folder. A drawing saved there used to be lost with the old version.

## 0.4.0

This is the largest change to Ductus so far. A font can be saved as a project file, every letter of a large font can be reached, and documents with hundreds of artboards are read to their end. Fonts are smaller and more complete: Arabic letters join, overlapping parts are joined, and Chinese and Japanese variants stay.

Please keep a copy of important documents before you open them with this version. It has more than 800 automatic tests, but nearly all of them have a stand-in in the place of Illustrator. Documents of 0.3.0 and 0.3.1 open as before. If you use the MCP server, update it together with the panel.

### projects

- `Save Project`, `Save Project As…` and `Open Project…` in the menu of the panel keep a font as a `.ductus` file: letters, masters, axes, styles, kerning with its classes and exceptions, OpenType code, hints, names, labels and the notes of the team. The format is in [docs/project-file.md](docs/project-file.md).
  - What was drawn last is read before a project is saved. When it cannot be read nothing is saved, and the message says why.
  - A file takes the place of the last one only after it was read back from the disk. The last ten files of a project are kept, and `Open Earlier Version…` opens one of them in a document of its own.
  - A file that somebody else has saved meanwhile is not replaced without a question.
  - A damaged file, or one of a later version, is not opened, and the font in the panel stays.
  - On Windows a file that another program holds for a moment is tried again.
- After a crash the panel offers the copy of work that was in no project file. `Recover Project…` opens any of the copies. The copy has the last edits, too: it was made only with an edit that came 15 seconds after the last one.

### documents and letters

- A font that is opened has artboards for letters that are made of others, too, such as `Á` from `A` and `´`. They had none until somebody clicked them. Their parts are shown behind the artboard, of all letters and no longer of the first 400, and only what has changed is drawn again.
- In a document with 1,000 artboards, the most that Illustrator allows, a letter that is clicked gets one all the same. A letter that nobody has worked on makes room for it and stays in the font; the status line names it. One with a sketch or anything else on its artboard stays.
- `Next Glyphs on Artboards` in the menu of the panel puts the next 1,000 letters of a large font in the place of those that are there.
- In a new document the usual letters have a fixed place each: `A`, `D` and `B` leave room for `C`. Letters of Latin, Greek and Cyrillic, figures, punctuation and currency signs stand in rows of one kind, and others below them. A letter that is wider than its place moves the next ones on. Documents that are arranged in another way stay as they are.
- `Arrange Artboards` in the menu of the panel puts the letters of any document in these places, with their drawings, guides and hidden masters. Nothing moves while a layer or a path is locked, and the message says which.
- Opening a font can be stopped with `Stop` or `Escape`. The letters that have no artboard then are in the font.
- A letter that was deleted and brought back with `Undo` has its artboard, outline and kerning again, and `Redo` deletes it again.
- A deletion waits until Illustrator has time. If the artboard cannot be deleted at all, the letter stays in the font with its drawing and kerning.
- A letter that is deleted or put away takes its drawings in the other masters along, whose layers are hidden. What somebody has hidden on a layer of their own stays.
- Something locked in one letter no longer keeps the others from being changed. The status line names the letter, which stays as it was.
- Artboards with the name that Illustrator gives them, such as `Zeichenfläche 2`, are no letters in any language.
- Live fonts of earlier names are taken away, and those that were not written for 30 days. `Remove Live Fonts…` in the menu of the panel deletes all of them.
- Documents with hundreds of artboards are read to their end. When Illustrator needed long for each question, reading stopped at some letter and asked for the same ones for ever, with Illustrator standing still most of the time ([#52](https://github.com/artofufuk/ductus/issues/52)).
  - Every part of the reading gets on by a letter at least. After the first part Illustrator stands still for a quarter of a second at a time. In a stand-in that takes 0.16 ms for each question, a document with 999 artboards of ten contours each stopped at 386 letters and stood still for 69 seconds at once; now all are read, and the longest part takes 0.8 seconds.
  - Letters are shown while others are still read, and stay when Illustrator is busy or a part goes wrong. The rest follows in a moment, or with `Sync`.
  - The next look after an edit asks for less, too, and no longer collects all paths at once.
  - The Spacing panel leaves Illustrator more time in such a document.
- An artboard can be named by the character that is drawn on it: `永` is U+6C38, as `uni6C38` and `U+6C38` are.
- `Sync` says how many artboards have a drawing and no character, and how to name them.
- `Entire Font` lists all letters of the font. It had the 99 of Basic Latin only, whatever was drawn.
- Artboards that were made by hand are not made larger for artwork that was there before, and stay as close together as they are. 0.3.1 still did so with the first edit after the font was saved in the document.
- Guides and the letters behind go along with their artboards while their layers are hidden, and the layers are hidden again after that ([#41](https://github.com/artofufuk/ductus/issues/41)). They stayed where they were, and the next letters were read with a wrong width.
- `Sweep` and `Radial` in the Outline panel reach the artboard, and so does another change of color that moves no point ([#42](https://github.com/artofufuk/ductus/issues/42)).
- Every master has a layer of its own, also when two names differ in spaces only or have no Latin letters ([#43](https://github.com/artofufuk/ductus/issues/43)). Fonts that were saved with one layer for two masters get the second one back when it is shown.
- Saving a large font stops at once when the document wants all of it anew ([#44](https://github.com/artofufuk/ductus/issues/44)).
- On Windows the live font is written under another name when the old file is in use and Windows calls that a missing permission, and no temporary file is left when that fails. Files on a server open and save from the dialogs ([#47](https://github.com/artofufuk/ductus/issues/47)).

### fonts

- `Remove Overlaps` in the export dialog joins overlapping parts in static fonts. The drawing stays as it is. Where the edges of a joined letter would not close, the letter stays as it was drawn, with a warning ([#76](https://github.com/artofufuk/ductus/issues/76)).
- OTF files are about half as large, and variable ones with cubic outlines a third: parts that repeat are stored once. The outlines are the same to the unit ([#65](https://github.com/artofufuk/ductus/issues/65)).
- Arabic and Syriac letters join. The forms are found by names such as `beh-ar.init`, with required ligatures and cursive attachment ([#68](https://github.com/artofufuk/ductus/issues/68)). Kerning does not reach the joined forms yet.
- Marks stand on their own letter of a ligature, from anchors such as `top_1` and `top_2`. Positions of marks change with the axes of a variable font ([#67](https://github.com/artofufuk/ductus/issues/67)).
- A master may lack some letters between two others. They are computed there, also for letters that are made of others ([#66](https://github.com/artofufuk/ductus/issues/66)).
- Letters that change under a condition on two axes have the right form in every place, and static styles have it too ([#69](https://github.com/artofufuk/ductus/issues/69)).
- Variation sequences of Chinese and Japanese fonts are read, kept in all formats and written ([#72](https://github.com/artofufuk/ductus/issues/72)).
- Vertical text can be kerned and tightened with feature code, in variable fonts too ([#74](https://github.com/artofufuk/ductus/issues/74)).
- More feature code counts, such as contextual alternates, required languages, and files that are included inside of a block ([#73](https://github.com/artofufuk/ductus/issues/73)).
- `.glyphs` files keep all masters, layers in between and the settings of the font ([#70](https://github.com/artofufuk/ductus/issues/70)).
- Masters of a designspace may differ in their letters, vertical metrics and kerning groups. What only one of them has is left out of a variable font with a warning, and is in the static font of that master ([#71](https://github.com/artofufuk/ductus/issues/71)).
- Styles of a family with two axes have names that font menus can sort ([#79](https://github.com/artofufuk/ductus/issues/79)).
- Damaged fonts are refused before they fill the memory or keep the panel busy without end ([#75](https://github.com/artofufuk/ductus/issues/75)).
- Hints of a variable font are computed more than twice as fast. An export of several files can be cancelled until the first of them is written ([#78](https://github.com/artofufuk/ductus/issues/78)).
- Kerning a master between two others does not stop the panel any more ([#77](https://github.com/artofufuk/ductus/issues/77)).
- Spacing and Kerning list pairs faster in large fonts. Automatic spacing, metrics keys, kerning classes and optical kerning do less work for each letter.
- The limit for WOFF and WOFF2 files is 512 MB when unpacked, and a file that holds more than it says is refused before it fills the memory.
- PostScript names for exported styles transliterate letters such as `ı`, `ø`, `ł`, `ß`, `æ` and accented characters instead of dropping them, fall back to weight (such as `W500`, `W700`) for non-Latin style names, and add numeric suffixes when two generated names collide. Duplicate explicit instance PostScript names stop the export instead of overwriting a file.
- Kerning by shape leaves pairs alone that have a value already, also from their classes, and writes pairs of classes. It starts with the plain letters of every script and keeps places for punctuation, does not touch marks or figures of one width, and comes close to the kerning that text fonts have. A font of 2300 glyphs takes a second.
- Spacing by shape keeps marks, and figures that share a width, in italics too.
- A font that is opened and exported again keeps its line heights: `hhea`, the typographic and the Windows values, `USE_TYPO_METRICS` and the line gap, also through UFO and `.glyphs`. Another ascender, descender or line gap counts for all of them, as before.
- Layers of a designspace that are masters of their own are read as such, and simple rules become letters such as `dollar.wght700`. What a UFO or a designspace has and Ductus cannot keep is listed after opening.
- UFO keeps glyphs that are not exported (`public.skipExportGlyphs`), labels, the description, and the weight and width of every master.
- A font that is a folder is read without what is only linked into it from elsewhere, and links to folders are not followed ([#63](https://github.com/artofufuk/ductus/issues/63)). A UFO from somebody else could bring files of the computer into the project, or keep the panel busy for ever. Links within the font count as before, and so does a feature file that masters share, up to two folders above the UFO. What was left out is listed after opening.
- The masters of a designspace may lie up to two folders above it, as in `../../masters/Bold.ufo`, and no longer anywhere. The message names those that are too far away.
- After an export the dialog lists feature rules and characters that were left out, in variable fonts too.
- An export that fails leaves the old file as it was. Exporting UFO again deletes letters that are gone, only where the UFO says that Ductus made it.
- Advance widths that are the same at the end of a font are stored once, in `hmtx` of all formats. That is smaller for fonts with one width and for CJK, and fontTools reads the WOFF2 files again ([#49](https://github.com/artofufuk/ductus/issues/49)).
- UFO sources and the copies for recovery have no file with a name that Windows keeps for itself, such as `con.glif` or `nul.glif`. They are written as `_con.glif` ([#53](https://github.com/artofufuk/ductus/issues/53)).

### panels

- The stems, contours and nodes in the Outline panel are fields that can be typed over, beside those for the size. A stem gets the width that is typed, and what the outline measures then is shown. The median of all letters is named as such, and changing it says first how many letters that is about.
  - New nodes halve the longest curves and move nothing. Nodes that are taken out are those that the outline misses least, and the status line says how far it has moved. All masters with the same points go along.
  - A new contour is a copy of one that is there, a rectangle or an ellipse, and is shown before it comes. No contour goes away before somebody has chosen it.
- The Kerning panel begins with the pair that is worked on: both letters as they look now, the value, and whether it counts for their classes or for these two only. The classes are behind a button of the toolbar.
- The Masters panel is one column without tabs: the family, the master, its place, and below it the heights, axes and styles, which open below their titles. The name of a master says whether it comes from its weight, width and angle or was typed.
  - Another italic angle asks what is meant. The letters are slanted by the difference, so that none is slanted twice; or they stay, and a slanted master is added beside them; or only the angle of the font is set, for letters that are drawn so already. The panel says that slanted letters are no true italics.
- Hinting is in the stage below the letters, with the preview at its full width. Going from kerning to hinting and back keeps the text, the pair, the letter, the zoom and the size.
- The Anchors panel shows the letter with its anchors. A point can be dragged or typed, and both follow each other; a drag is one step to undo.
- A language in the Languages panel shows all of its letters as the font has them, in place of a sentence. Those that are missing have a dot and a broken line, combining marks stand on a circle, and a click opens the glyph that has the character. All letters of large scripts can be reached, 240 at a time.
- The Ligatures panel shows a ligature as the font has it and says when it has none. A font that has `fi` under another name than `f_i` keeps that one. A new ligature begins as wide as its letters.
- `Build All` in the Diacritics panel says how many letters were built, had a drawing already or lack a part, and which part is missing for which letters. The places of accents are fields with arrows. `Decompose` says beforehand in which masters the letter stops following its parts.
- A click in `Problems` goes to the letter and says in plain words what is wrong, where, and what can be done; the code is in the last line. A letter without an artboard gets one after a question. Problems of one kind in one letter are one row.
- Points on half a unit between two TrueType curves are no problem, and neither are spaces and control characters without a drawing. Liberation Serif Italic had 5,243 notes about such points and has none now.
- Labels have a mark as well as a color: a check mark, a cross and an exclamation mark. The letter that is selected has a frame, so that nobody takes one for the other.
- `Notes` is a panel for what the team says about a letter. Each note has the name of who wrote it and the time, can be answered, resolved and opened again, and is kept in the project file. The tile of the letter shows how many are open. Nothing is sent anywhere, and no exported font or source has the notes.
- The export dialog has three pages at its usual size. `Format` is as before; `Metadata` has names, version and credits, and an edit is kept in the font at once; `Checks` lists what was found, critical things before suggestions, and a click leads to the letter.
- When Illustrator does not open the export window the panel says so and what to do. `Export Font…` is in the Metadata panel, too.
- In the web test the lists for the text, the width and the style look and work alike in every browser, with the keyboard, too. Going back to `Sample text` shows that text, where the first language came before. An axis has a field for any value, and the style reads `Custom` between two styles. The drawn weights are in the list of styles, too.
- A new version is told by a card in the corner of the panel, with its picture if the release has one, what is new in a line, `Details` and `Update…`. It covers no button of the bar, and once it is closed that version is not told again. Pictures are files of the release itself named `preview`, and nothing else is loaded.
  - The panel looks once a day also when it stays open for days, tries again after an error and when the computer is back online, and several panels ask once. `Check for Updates…` works at any time. Nothing is downloaded before somebody says so.
- `Ductus Info…` in the menu of the panel is a window with an overview, what is new in every version, a quick guide and the shortcuts. Only the versions need a connection.
- The spacing by shape in the Metrics panel is a suggestion first: the letters now and as they would stand, one above the other in one size, with the widths that change, and any other text to compare. It changes nothing before `Apply`, and can be for the letters that are chosen in the sheet.
- The Outline and Metrics panels change several letters that are chosen in the sheet, and say how many. One `Undo` takes the change back.
- The kerning stage asks Illustrator for its arrow keys, Tab and 0 while it has the keyboard, and gives them back when it loses it.
- The faint letter to draw over becomes smaller where it would reach out of its artboard, as `ffi` did. The artboard and the letter keep their width.
- The weight fields of the Outline panel make letters with counters heavier, such as `O`. Both sides of a stroke moved the same way, so that it stayed as wide as it was.
- The Unicode list has a table as its icon, which nobody takes for the plus beside it. In Proof the figures and the sample in all sizes have icons of their own, and a sample is marked only as long as its text is there.
- On a narrow panel, drawers can use its full width, the buttons wrap and a notice is shown whole over the top of the panel ([#54](https://github.com/artofufuk/ductus/issues/54)).
- `Auto-Fix` corrects a letter in every master. Where points at the extremes would not fit all of them, it corrects the direction and the width only, and says how many letters it left alone. One `Undo` takes back the whole fix ([#56](https://github.com/artofufuk/ductus/issues/56)).
- `Problems` and the warnings menu show the affected letter. The copied log includes the glyph name. The list stays while a large font is checked again. Filtering out a selection or opening another font clears it ([#57](https://github.com/artofufuk/ductus/issues/57)).
- Kerning classes keep punctuation, spaces and alternate glyphs when edited. Empty input or an unknown letter leaves the class and its kerning in place, and a letter that the font has lost stays in its class ([#58](https://github.com/artofufuk/ductus/issues/58)).
- The kerning stage accepts a leading minus. Press `Return` or leave the field to set the pair in one step, or press `Escape` to cancel ([#59](https://github.com/artofufuk/ductus/issues/59)).
- Clearing a code point in the `Unicode` list takes away the character of the letter and all of its mappings, also in the exported font. Another first code point leaves the other mappings as they are. The list, the kerning stage and automatic assignment reject UTF-16 surrogates ([#61](https://github.com/artofufuk/ductus/issues/61)).
- A click on a ligature or an alternate opens the letter and changes nothing. A switch in the row turns its rule on and off, and only a suffix that is a real feature has one.
- Menus, and the rows of `Diacritics`, work with the keyboard: arrow keys, `Home`, `End`, letters, `Return` and `Escape`.
- The fields of `Metadata` and `Anchors` count when they are left or with `Return`, as one step of `Undo`. A version of `1.5` is 1.500, and an anchor can have a negative place.
- `Problems` lists glyphs that share a character with another one (`W301`).
- The sheet finds letters by their character, whatever the glyph is called. It made a second, empty glyph for a letter such as `Zhe-cy`.
- `Languages` has the names of languages and countries in every version of Illustrator.
- `Nodes` in the Outline panel adds up to 2,000 nodes at once, so that a mistyped number does not stop the panel.
- An edit of the metadata in the export window keeps what was changed there just before.

- Fonts that one panel passes to another, and the page of `Web Test`, are in a folder that only the user can open: `Ductus/Temporary` in `Application Support`, or in the local `AppData` on Windows. They are deleted after a day. They were in the folder for temporary files, which other accounts may share ([#63](https://github.com/artofufuk/ductus/issues/63)).
- The check for updates offers only the installer of the release that it has found, at its exact address.

### MCP

- The panel finds the server by itself, on any free port and with a token of its own, so that several clients can run at once. The server needs a panel from the same version on: that of 0.3.1 has no token and cannot connect, while a new panel still finds an older server.
- A failed connection to a local MCP server can no longer make the panel close the same connection recursively.
- Fonts with many thousands of glyphs go through the bridge in parts.
- `illustrator_pull_selection` keeps the width of a letter that is there, and takes a `masterId`. `studio_delete_glyphs` gives accented letters the outline of a part that is deleted.
- The folder with the address and the token of the server is open to its user only, and a request with a broken address is refused ([#45](https://github.com/artofufuk/ductus/issues/45)).

- There is always a token, also when `DUCTUS_WS_TOKEN` is empty, and it is no longer a part of the address ([#63](https://github.com/artofufuk/ductus/issues/63)). A panel from an earlier state of the code cannot connect any more, and the server says that it is from another version.
- One panel is connected at a time. A second Illustrator does not take the place of the first any more, and gets in when that one is closed or no longer answers.
- A font that comes in more parts than one can have is refused before it fills the memory of the panel or the server.
- `studio_open_ufo` lists what was not read.

### installers

- `Ductus-macOS.pkg` deletes an older copy in the folder of the user with the rights of that user and not as root. The caches of other extensions stay, whatever has `ductus` in its name, on Windows too ([#63](https://github.com/artofufuk/ductus/issues/63)). When a copy has to stay, as one that was put there with `sudo`, the log of the installer says so.
- The page of a release has the SHA-256 of both installers.
- The release workflow builds nothing for a release that is published with both installers already. It built them again, and failed when GitHub had no Mac for it.
- `Ductus-macOS.pkg` turns the panel on for the accounts of the Mac when nobody is logged in, as with a remote installation, and the setting counts without a new login ([#46](https://github.com/artofufuk/ductus/issues/46)).

## 0.3.1

### documents and letters

- A document that has no font is left alone. With the panel open, a poster whose artboards have names lost its layout: the artboards were made larger where the artwork stands out as bleed, and moved apart with what was on them. Now a document is read when it has an artboard that Ductus made, or a font that was saved in it. For artboards that were made and named by hand, press `Sync` once. A document that 0.3.0 has read already still counts as a font.
- An edit in a panel is drawn as soon as Illustrator has time. While a dialog was open it was given up after four seconds, and the next look at the artboards brought the old letter back.
- An edit goes to the document of its font. When another one had come to the front meanwhile, or was the first in the list behind the kerning preview, it was drawn there on the letter of the same name.
- What Illustrator is too busy to save in the document, such as the last kerning, is saved as soon as it has time again. It waited for the next edit, and was missing from a document that was saved and closed before that.
- `Undo` and `Redo` in a panel that was taken out of its drawer go to the artboards as well.
- Panels get a large font also when the file for it cannot be read, as with two versions of Illustrator open. They asked each other for it again and again.
- A letter in several colors is recognized whole after it was drawn, and what is on the artboards is still known when another panel opens.
- A large font that Illustrator does not save has a copy to recover, and a full disk is not filled up with halves of copies.

### fonts

- The table `OS/2` names all blocks of Unicode and code pages that a font has letters for, for programs that choose fonts by them.
- WOFF2 files leave out the sidebearings that follow from the outlines.
- A variable font that is opened has the vertical metrics of each of its masters (`MVAR`).
- The validator looks into `COLR`, `CPAL`, `fvar`, `HVAR`, `MVAR` and `STAT`. Damaged font files are refused with a reason in more places.
- On Windows the live font is written also while Illustrator has the last one open.

### mcp server

- The server refuses pages from `http` and `https` addresses that try to connect to it.
- The server goes on when the panel sends more than it can take. It ended, and the font that it held was gone.
- `illustrator_pull_selection` keeps the anchors of a letter, and takes away the parts that its new outline replaces.

## 0.3.0

### panel

- The panel opens in Illustrator 2021 to 2027. It was empty where the browser of Illustrator (Chromium 74 and 88, up to Illustrator 29.5.0) refuses modules that are opened from a file: it is one plain script now. In Illustrator 25.0 to 25.2 the glyph sheet had no height and buttons no gaps between them.
- Large fonts. In Chromium 99 with a stand-in for Illustrator, Noto Sans CJK SC with 65,535 glyphs opened with the panel standing still for 2 seconds in all, and 0.6 at a time, in place of 33; moving a point took 0.8 seconds in place of 40.
  - A font of 2000 glyphs or more is kept in the document in parts, of which an edit writes one: 160 KB in place of 62 MB. Its data in the document is a third as long.
  - Lists, the glyph sheet and the kerning tables draw only the rows that are in view, and the audit measures a font bit by bit.
  - The live font of a large font has the letters that are on artboards, and is made when the hand rests, not with every stroke.
  - Illustrator is asked bit by bit whether something was drawn, and stands still for 60 ms at most.
  - Panels tell each other what has changed, and not the whole font with every edit.
- Memory. The outlines of a font with 2000 glyphs or more are short texts until somebody needs their points, and points are whole numbers for the browser. The main panel took 86 MB with 65,535 glyphs in place of 575, and 22 MB with 5,000 in place of 82; a second panel 59 MB in place of 233.
  - Undo and redo keep what an edit has changed, a hundred steps for every font, and about 64 MB of old outlines at the most. Scaling all letters again and again filled the memory.
  - A font that is opened begins a history of its own. The fonts before it stayed in memory, and `Undo` led to the font of another document.
  - What was known in Illustrator about a document goes when that is closed.
- Of a font with more than 1000 letters, the most artboards that Illustrator allows, the Latin ones are drawn, or else the first 300. All others are in the font and get an artboard with a double click.
- Every icon is in the exact middle of its box and on whole pixels. 48 of 107 were up to 2 pixels off, and some were cut off at the edge. The icon of `Proof` is a new Aa.
- `Check for Updates…` says when GitHub refuses to answer, when there is no release, and when a release has no installer for the system yet. It blamed the connection.

- Warnings are yellow in all four themes, as in Illustrator. Text and icons keep a contrast of 4.5 to 1.
- The menu in the corner of the panel ends with the version and the commit it was built from, such as `Ductus 0.3.0 (91af75d)`.
- What is in a value field is selected when somebody goes into it. `130` typed over `100%` became `100130%`, and so 200 percent, the most there is. What the arrow keys did stays when the field is left, and Escape takes back what was typed.
- The Outline panel begins with the letter that the sheet marks. After a document was opened it was the space.
- Return in the export dialog exports once. `Include Kerning and Marks` leaves both out when it is off.
- Kerning that is copied as feature code comes with its classes, and `Copied` is only said when it is so.

- The text of every row stands on one line. In the glyph sheet, the lists, the Outline and the Masters panel numbers were up to 2 pixels above the names beside them.
- The glyph sheet shows letters whole, also of a font with a high ascender, whose g and p were cut off, and in one size for every em. The fields under a letter are equally wide and have room for `-102`.
- Menus are as wide as their longest entry and open where there is room. In a narrow panel entries were cut off, and those at the bottom lay below the panel.

### no edit is lost

- The font data of a large font, which comes in parts, is read once and from one document. After a document with thousands of letters was opened, two readings could get in each other's way, and the panel said `Font Data Could Not Be Read`. With `Yes` the kerning, the features and all letters without an artboard were gone.

- A letter that is drawn in Illustrator and changed in a panel within the same seconds keeps both. The panel put its older drawing back.
- `Undo` in a panel takes back what was done in the panels, and not what was drawn in Illustrator or changed in another panel since.
- The fields of the Outline panel begin anew with another letter, and when widths, anchors or kerning were changed elsewhere. They carried the values of the letter before.
- Letters are deleted after a question only, wherever that is done, with their kerning. Letters that are made of them are drawn out.
- Font data in a document that cannot be read stays there until somebody says that the new font may take its place.
- A letter that is spaced takes its anchors along, and the accents of the letters that are made of it.
- Metrics keys, hinting values and the positions in feature code are scaled with the em.

### many letters at once

- Letters that are scaled, slanted or spaced together stay the letters they are. With `All` in the Outline panel at 150 percent, 12 of 201 letters of DejaVu Sans went to other artboards, and 189 kept the width that they had. Now the widths, anchors, accents and kerning go along, back at 100 percent everything is as before, and `Edit > Undo` in Illustrator is recognized.
- Slanting goes to the side. It went along the line, up and down.
- Alignment moves each letter by its own box, not by that of the letter that is chosen. `All` in the Metrics panel spaces each letter as it is drawn.
- Another size of the em in the Masters panel scales the letters with it.
- Edits of all panels go to the artboards one after the other, and nothing is read back in between.
- A font that was recovered after a crash is saved in its document at once, not only with the next edit.

- Scaling all letters of a font with 22,000 characters holds the panel for 8 seconds in place of 37, and takes 0.8 GB in place of 2.7. Paths keep their direction when they are only scaled.

### fonts that are opened and exported again

- Text is set as the font did that was opened: marks on marks and on parts of ligatures, kerning with marks in between, and the kerning of Indic scripts. Checked letter by letter with HarfBuzz for Arabic, Nastaliq, Devanagari, Latin, Korean, Chinese and Japanese fonts.
- A contextual rule whose own classes share letters is written so that all of its letters count. Some were left out of the exported font.
- Outlines of TrueType fonts are kept as short texts as well: a font of 22,000 characters took 247 MB in place of 1.1 GB to open.

### artboards

- Rows of letters go to the right edge of Illustrator's canvas and on from the left below, beside artboards that are there already, and with the letters of a row on one baseline. When letters become wider, those that would leave the canvas move to the end of the last row.
- A letter wider than the canvas gets a smaller em. Letters that find no place are named in a message, and stay in the font.

### installers

- The package for macOS is compared with what it was made from, file by file.
- The package for macOS finds home folders with a space in their path. Uninstalling on Windows leaves CEP's debug mode on, which other panels may need.
- The release workflow builds the installers without publishing them when it is started by hand.

- `npm run check` runs by itself before a push, with a git hook of the repository. It does what it can at the same time.

### damaged fonts

- A font that lacks something that it refers to is said to be damaged, or its letter is. Some outlines were read with numbers that are none, and saved with them.

### tests

The panel has tests of its own: its views are pressed and filled in as somebody would, icons are measured, the build is checked for modules and newer syntax, fonts go through the parts that documents and panels get, and the main panel opens, reads and saves fonts with a stand-in for Illustrator. Limits hold the memory of points, of large fonts and of the history.

Documents with fonts of 2000 glyphs or more that this version has saved do not open their font data in 0.2.0.

## 0.2.0

### compiler

- `compileVariableOTF` writes variable fonts with cubic PostScript outlines (`CFF2`). At every master they are the font that this one alone makes, to the unit, in HarfBuzz.
- `autohint` hints variable fonts, too: the hints of the default master hold for all, and zones and strokes follow them (`cvar`, and `blend` in `CFF2`). Between and at the masters of Arial and Georgia the ends of letters are 88 to 98 percent of full black in FreeType at 9 to 24 pixels, and 58 to 63 percent without.
- `verticalText` gives a font the metrics for text from top to bottom (`vhea`, `vmtx`, `VORG`, `VVAR`), with an `advanceHeight` and a `verticalOrigin` for single letters and masters. They are read back, and are in UFO and Glyphs files. Glyphs that end in `.vert` make the `vert` feature.
- Sweeping gradients and the 15 blend modes of Illustrator are written to `COLR` and read back.
- Smart parts: a glyph such as `_part.arch` goes towards its extremes, `_part.arch.Width` and `_part.arch.Height`, by the `smart` settings of the component that uses it. In Glyphs files they are smart components. In a UFO, letters that use them or glyphs that are not exported are drawn out.
- `hintPreview` runs the instructions of TrueType hints and gives the points where FreeType puts them. `nudges` move a height of a letter at one size. `blueScale`, `blueShift`, `blueFuzz`, `largestSize` and `roundUpBelow` of a master change the hints.
- Fonts with `CFF2` outlines keep their glyph names when they are opened.
- `autoKerningClasses` puts letters whose edges look the same into kerning classes, and accented letters with their base. `kernPair` kerns the classes of two letters, `setKerningException` sets two letters apart from them, also with no kerning at all, which feature code and UFO files now keep.
- The sidebearings of an italic are measured along its slope, so that they are those of the upright. This changes what `getSidebearings` and automatic spacing give for masters with an italic angle.
- The audit finds smooth points that are bent (`KINK`), handles that reach past each other (`LONG_HANDLE`), and kinks that come only between two masters (`MASTER_KINK`).
- `embedding` and `panose` of a project are written to `OS/2` and UFO files and read back. Every font said that it may be installed without limits before.
- `drawOutComponents` and `moveComponent` change the parts of a letter.
- `autohint: true` hints static fonts. CFF fonts get stem hints with hint replacement, alignment zones and standard stems; TrueType fonts get instructions that set heads, feet and level strokes on whole pixels and move nothing sideways. In Arial and Georgia at 9 to 24 pixels the ends of letters are 72 to 99 percent of full black with hints, and 36 to 74 percent without.
- Gradients are written as `COLR` version 1, with plain colors beside them for programs that know version 0 only, and are read back with the transforms that other tools use. In a variable font a gradient stays where the default master has it.
- Fonts are named for the menus of all programs: Regular, Italic, Bold and Bold Italic are linked, and every other weight and width has a family of its own beside the typographic names. Weight and width classes follow the style name or `weightClass` and `widthClass` of the project; the width was always normal before.
- Positioning of every script is read: marks of Indic scripts, cursive joining, marks on ligatures and rules with a context come back as feature code, and glyph classes with them. Of 119 fonts of macOS for scripts of the whole world, 93 set random text exactly as before; the others differ in unusual piles of marks.
- Letters that change at a weight or width: `conditionset` and `variation` blocks compile to `FeatureVariations` and are read back. A glyph named `dollar.wght600` takes the place of `dollar` from 600 upwards, and alternate layers of Glyphs files open as such glyphs.
- Kerning from right to left moves the letter as well as its advance. In Arabic and Hebrew the wrong gap changed.
- Kerning and marks are registered for every script that a font has letters of. HarfBuzz placed no Hebrew marks without that, and a font with rules for one script had no kerning in it.
- Anchors of variable fonts are read with their movement between the masters.
- Rules with a context share tables of classes. Large fonts such as Noto Nastaliq did not fit before.
- Two records of a feature for one language are read as one, which Urdu and Persian need in some fonts. Fonts with an empty `GSUB` are no longer taken for damaged, and glyph names that feature code cannot refer to are made plain.
- TTF, OTF with CFF outlines, WOFF2 and variable TTF and WOFF2 come from the built-in compiler. fontc and fontTools run only when a caller allows them with `externalForUnsupportedFeatures: true`.
- Outline conversion, `glyf` and CFF encoding, geometry checks and the optimization of `gvar` deltas run in a C++20 core compiled to WebAssembly, with TypeScript versions that give the same bytes.
- Variable fonts have IUP-optimized `gvar` deltas, `HVAR`, `MVAR` and `STAT`, and marks that move with their bases.
- Feature code: single, multiple, alternate, ligature, contextual and reverse chaining substitution, `aalt`, named lookups; single, pair, contextual, cursive and mark positioning; mark filtering sets, attachment types and `GlyphClassDef`; glyph ranges and CIDs. Lookups past 64 KB are split.
- `subset: { codepoints, glyphs, keepFeatures }` compiles only what a text needs, with the components and every glyph that GSUB can reach.
- `readFont(bytes)` reads a finished font back into a project: TrueType, CFF and CFF2 outlines, WOFF and WOFF2, components, kerning, anchors, substitutions as feature code, and every master of a variable font.
- Color fonts: contours with a `fill` become `COLR` and `CPAL` layers, and are read back from them. `includeColor: false` leaves them out.
- `addMaster`, `restyleMaster`, `draftGlyphs`, `setAxis`, `missingStyles`, `styleProject` and others work on the design space; `growContours` and `slantContours` change outlines and keep their points. `mergeArtboards` brings the artboards into the master of `artboardMasterId`.
- `kerningOfMaster` gives the kerning that a master has in the font, and the automatic kerning measures the shapes of the master it is for. UFO and Glyphs files get the same values, and a master that says the same as the default one no longer becomes a value in between when they are read.
- Kerning of its own for every master (`FontMaster.kerning`) varies in the font, and is read from and written to variable fonts, UFO and Glyphs files.
- TrueType fonts have `gasp` and `prep` tables for even rendering without hints.
- Axes may have a map (`avar`), and kerning passes over marks, as ufo2ft and Glyphs write it.
- `validateFont(bytes)` checks the structure of a font without throwing on hostile input. Every compile runs it and reports in `report.validation`; `validate: false` leaves it out.

### panel

- `Check for Updates…` in the panel's menu asks GitHub for a newer release and opens its installer.
- The guides of ascender, capitals and small letters lay on the baseline in Illustrator, and are at their heights now. ExtendScript reads a condition within a condition from the left; a test looks for them. Documents from before are put right when they are opened.
- `Hinting` in `Masters` shows letters in pixels at any size, with hints and without. In the large one every height can be moved by a pixel at that size. Below are the finer settings of both kinds of outlines.
- Parts of letters: glyphs whose names begin with `_part.` are put into others in `Outline`, moved, and set along their axes. They are shown faintly on the artboard.
- `Outline` makes a radial gradient go around its center. How colors mix is what Illustrator's `Transparency` panel says.
- `Metadata` has the direction of text, `Metrics` the vertical advance and origin of a letter, and `Proof` sets text from top to bottom.
- `Variable OpenType (.otf)` in the export dialog, and `Autohint` for variable fonts.
- The largest files of the panel are split: the style sheet into eight parts, the kerning stage, the spacing table, the outline panel and the main window into components of their own.
- Drawing letters right after a document was made could crash Illustrator: the host drew on a layer that Illustrator no longer knew. It is looked up again before every letter.
- Opening the artboard of a letter while another program is in front no longer holds up the panel until Illustrator comes to the front.
- `Build All` in `Diacritics` also builds letters whose artboard was opened but is still empty.
- `Classes` in `Kerning`: letters that are kerned alike, found by their shapes or typed. Kerning two letters kerns their classes; the lock beside the value sets these two apart.
- Letters have color labels, can be left out of the font and be deleted, several at once. `Show` lists the letters of a label.
- `Set` in the export dialog keeps a font small: Basic Latin, Turkish and Western Europe, all Latin, Greek, Cyrillic, Arabic, Hebrew, or only the letters that are typed.
- `Diacritics` shows the parts of the chosen letter and where they are, and `Decompose` draws them out.
- `Proof` switches the OpenType features of the font, and has a text for the spacing of figures and Turkish letters.
- `Metadata` has the embedding permission and PANOSE.
- Other masters can be shown behind the letters, one of them or all, faint and out of the way: `Regular Behind` in `Masters`. They follow every edit, and are neither printed nor read.
- `Hinting` in `Masters` has the alignment zones and stems of each master. They are measured from the letters until somebody changes them. `Autohint` in the export dialog, on by default, hints static fonts.
- Gradients of Illustrator, linear and radial, are part of the font: with their stops, midpoints and transparency, wherever they lie. They lean and widen with a draft, and are drawn again where they were.
- A change of color alone is noticed, and so is an edit in the first moments after a font was opened, which could be lost.
- `Masters` is new. A master of any weight, width or italic angle begins as a draft made from the letters that are drawn: strokes become thicker or thinner, counters stay open, heights stay, and every point stays, so that the masters fit together. It can be a copy instead.
- The artboards show the master that is chosen, and drawing changes that one. Each master has a layer of its own in the document, with whatever else its letters are drawn on. Letters are not lost when such a layer is hidden or locked.
- A master has a weight, a width, an italic angle that slants its letters, the thickness of its stems, and vertical metrics of its own. Letters that one master lacks are drafted from another. Axes have editable ends and defaults, also for width, slant, italic and optical size.
- Styles from Thin to Black Italic are listed, named, previewed in the panel and on the artboard, and exported one by one or all at once.
- An edit of a number that was confirmed with Return counted twice: undo seemed to do nothing, and a sidebearing in the kerning stage could move the letter twice.
- After an update the panel loads its script for Illustrator again by itself.
- Every master has its kerning in the panel. A font with several masters has a choice of them above the kerning list, in the stage and in `Spacing`; it is the same in all panels, and the letters show that master. A master starts with the values it had in the font, and its first change makes them its own. The artboards keep the default master.
- Every drawer can be a panel of its own in Illustrator, to float or to be docked beside Ductus: drag its title out, or use the button beside it. `Dock in Ductus` in its menu brings it back. Dragged to the other side of the panel it stays there. The kerning stage can be taken out too.
- Icons stand exactly in the middle of their buttons, on whole pixels, in every panel and at every width. No button lies under the corner that Illustrator covers for resizing.
- `Diacritics`, `Ligatures`, `Unicode` and `Spacing` list letters as they look, like `Kerning`: the parts at the left, the result at the right. `Diacritics` has all 162 letters that can be built. `Languages` has no line of totals above the list.
- There is one kerning stage: taken out, it opens in its own panel and follows the letters chosen in the sheet.
- Drawers keep their width when they are closed and opened. A drawer is drawn when the panel has grown, not cut off before. Where a docked panel cannot become wider, the drawer opened last stays, and none lies outside the panel.
- The Unicode panel has a new icon.
- Artboards show the whole glyph. Commas, accents on capitals and marks stood out of them; now the artboard is as large as the drawing, and guides keep the width and origin of the glyph.
- The faint reference character stands on its own baseline: a comma, a p and a cedilla reach below it, and an accent stands high.
- A panel that was opened for the first time could stay without a size, where nobody saw it. It is opened again by itself, and starts with a size of its own.
- The kerning list and stage begin with letters, not with signs and marks.
- `Languages` says which of 292 languages the font supports, in which countries they are official, and which letters are missing for each. A click on a missing letter makes its artboard.
- `Web Test` in the proof opens a page in the browser with the font in it: every size from 8 to 160 pixels, running text, small interface sizes, its languages, characters and kerning, with its features and axes to try, in light and dark. Font families are exported with this page.
- The bands of the kerning stage are light, and letters from right to left stand in their order.
- The panel has no menu, keys or zoom of a browser, and a dropped file does not replace it. The ports for debugging are installed only with `install-cep.sh --debug`.
- `Open Font…` opens OTF, TTF, WOFF, WOFF2, Glyphs, UFO and designspace files into a new document, with a list of what could not be read.
- The export dialog writes `.glyphs` files and variable web fonts, too.
- Messages that need an answer, or that say why something did not work, are windows of Illustrator. A panel that cannot be drawn says so instead of staying empty.
- Letters with parts in different fill colors are exported as a color font, if wanted.
- The panel follows all four brightness settings of Illustrator; parts of it were dark in the light ones.
- The menu in the corner of the panel has the commands. The footer is always a single row.
- A copy of the font is kept beside the document and offered after a crash.
- `Aa` and the other letters in icons are solid, as in Illustrator's Character panel.
- All icons are drawn anew on one pixel grid, with Illustrator's symbols for what Illustrator does too; the rules are in the [UI kit](docs/ui-kit.md). Collapsed panels have an icon of their own.
- The panel is grey throughout, the kerning stage included.
- Kerning, features, names, metrics keys, anchors and composites are saved in the `.ai` file. They were gone when Illustrator was closed. Each document has a font of its own.
- Changes in the Outline panel, automatic repairs, undo and redo are written to the artboards. The next sync used to discard them.
- `Remove Overlap`, `Outline Stroke` and `Simplify` run Illustrator's own commands on the glyph.
- The export dialog looks and works like Illustrator's own, with the save dialog of the system.
- The buttons of the footer stand in the order of the work, in groups.
- The Outline panel shows the stem widths of the glyph and those usual in the font.
- The proof sets letters that are not drawn yet in light grey, and has a text for spacing.
- An edit redraws and audits only the glyphs that it changed. The pointer moving over the glyph sheet, and the timer of the Spacing panel, no longer redraw the whole panel.
- A sync with Illustrator that finds nothing new neither replaces the project nor compiles the live font again, and reads each path and guide once instead of once for every artboard.
- The font compiler loads when it is first needed, and the unused Spectrum style sheets are gone.

### MCP server

- A client can design a font from nothing: `studio_new_font`, `studio_set_glyphs` with SVG path data, `studio_set_design_space`, `studio_set_feature`, `studio_auto_space`, `studio_auto_kern`, and `studio_preview`, which returns a picture.
- `illustrator_send_font` draws the font on artboards of the open document, and `illustrator_read_font` reads it back.
- The server ends with its client. It stayed, and kept its port from the next one.
- [Mühür](examples/muhur/muhur.mjs), an example typeface.

### fixes

Features:

- Fonts from the panel had no OpenType substitutions at all, neither in the export dialog nor in live type and the proof.
- Turning a feature on in the OpenType list added an empty one, and generated features could not be turned off.
- `features.fea` was not read when a UFO was opened.

Feature code:

- A `script` statement that names the current script again starts a new lookup, and a language system named twice keeps its earlier lookups, as in feaLib.

Between documents:

- With two fonts open, artboards got the widths of the letters of the same name in the other document, which moved their artwork.
- Marks without a width stand before their artboard and were read into the letter beside it.

Variable fonts:

- Masters in which a curve point falls halfway between its neighbors in only some of them could not be compiled.
- The `<map>` of a designspace axis was ignored, so that its masters stood in the wrong places.
- Turned and slanted components were drawn turned the other way in the panel.

Sync with Illustrator:

- Metrics keys, further code points, notes and the layers of other masters were lost at every sync, and so were composites without an artboard.
- Moving a point or handle inside the bounds of a shape, resizing an artboard and renaming one went unnoticed until another edit.

Export:

- The export dialog and the Spacing panel never got the font from the main panel in Illustrator, so that the dialog wrote an empty one. Events between panels lacked the sender's id and were refused.
- Accented letters in a family name were underscores in the names of variable fonts and UFO files.

Large fonts:

- A font of 600 glyphs opens in under three seconds. It took minutes, as every step looked at the whole document again and the outlines just drawn were read back. Outlines are read in short parts, so that Illustrator does not stand still.
- After an edit only the artboard that changed is read. With 65 glyphs Illustrator and the panel stood still for 1.4 seconds after every edit.
- Saving the font in the document took seven seconds for a font with two masters, and takes less than a tenth of one.

Artboards:

- Letters that stand out of their artboard on purpose, such as a Q with a long tail, got a wider artboard and with it another advance width whenever a document was opened.
- Parts of marks above the artboard were lost, and contours came back in reverse order, so that masters did not match any more.
- The font of a document that was closed without saving showed up in the next new one.

Outlines:

- A part that overlaps another, such as the bar of an H drawn from three rectangles, was taken for a counter and left holes in the font.

Panel:

- In a panel of the standard width of 380 px the first three buttons were outside of it, and in narrower ones up to seven.
- Reference characters of most scripts were empty boxes, as Myriad Pro has none of them.
- `Live Type` set letters that the font lacks, and used another font when Illustrator had not loaded the new one yet.
- Messages about what went wrong were not shown anywhere.

Kerning:

- Dragging a pair is one step to undo. It was one for every movement of the pointer, which pushed all earlier steps out of the history.

Compiled fonts:

- Advances over 65535 wrapped around, and metrics, kerning and offsets out of range were changed without a word. All are put within their limits and reported.
- Components that a `glyf` record cannot refer to (a scale of 2 or more, an offset beyond int16, a cycle, a glyph that is not exported) are drawn as outlines. They were misplaced, missing or refused by rasterizers.
- Turned components get the bounding box of their points. It was up to 41 percent too large, and so were the side bearings and extremes that follow from it.
- Glyph names that PostScript does not allow, name records over 64 KB and code points used twice or outside Unicode are replaced or left out, with a warning. More than 65535 glyphs is an error.
- In a subset, marks of a `markClass` took the anchors of others when some of the class were left out.
- A curve tolerance that is not a positive number is replaced by the default in variable fonts too.
- Variable fonts had a wrong checksum for `head`.

Previews:

- `interpolateGlyph` and `instantiateProject` use the compiler's variation model. With masters between or beside the corners they were off by up to 165 units.

UFO and designspace:

- Masters whose names give the same file name no longer overwrite each other.
- The line gap survives a round trip.
- Quadratic contours keep the on-curve points that UFO files leave out, and contours of off-curve points alone are read.
- Character references, `>` in attributes and escaped file names are read. Damaged numbers and code points no longer throw or give `NaN`.
- fontc and fontTools, when allowed, get the project's default master, not its first.

Native code:

- `DUCTUS_CORE_SANITIZE` covers the kernels; it had only covered their test program.
- `ductus::AnchorNode` in the native bridge has the layout of glyphometry's `gm_anchor_t`. Its degree was one byte instead of four.

### project

- Installers for macOS (`.pkg`) and Windows (`.exe`), for Illustrator 2021 and later.
- Node.js 22 is the oldest version supported; Node.js 20 no longer gets fixes.
- The MCP server uses zod 4, which closes [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), and the SDK's `registerTool`.
- The feature compiler, validator, font engine, UFO reader, MCP server and native bindings are split into modules with one task each, listed in [architecture](docs/architecture.md). The public interfaces are unchanged.
- All packages have one version. `npm run check` compares it, file names, links in the documentation, imports between packages, types, the embedded WebAssembly module and the tests.
- The specification lists what works and what is not built yet.

### tests

Compiled fonts are compared with fontTools and HarfBuzz and, with `GLYPHOMETRY_BUILD_DIR` set, with glyphometry's readers and its shaper. There are 162 tests in five packages, and native ones for the kernels and the bridge.
