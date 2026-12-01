# Changelog

## 1.4.0 (in progress)

- Speed and memory (measured on 200 pages plus a 3000-block page):
  - Welcome tour no longer stutters: changing the theme took up to 227 ms per frame, now ~30 ms; the floating background is drawn without heavy blur.
  - Theme changes cross-fade only the large surfaces instead of every element.
  - Typing on long pages: the search index and word suggestions are updated per changed block in idle time instead of re-reading the whole page every half second (was a 39 ms stall per save on 3000 blocks); the page list (index) is rewritten only for structural changes or at most every 5 s.
  - Startup: the last open page is read from disk while Electron starts and delivered with the first data, and the sidebar is no longer rebuilt on every page switch (30 ms with 200 pages). Page switches take ~30 ms.
  - The word-suggestion dictionary is built in small slices (was a single 180 ms task right after start) and no longer keeps per-page copies.
  - Large code blocks highlight only the visible part and re-highlight after typing pauses: a frame after each keystroke in a 1500-line block went from ~107 ms to ~15 ms; scrolling stays smooth.
  - Wallpapers are pre-rendered once into a small image: liquid glass used ~125 MB of extra video memory, now ~15 MB; no blur filters run while drawing.
  - Idle CPU use is ~0.3 %; 300 page switches leave memory unchanged.
- Fixes: a page edited right before loading many others (for example, export all) could disappear from search and suggestions; words from trashed and deleted pages were still suggested; subpage blocks were missing from the graph and backlinks for pages not opened yet; the widget switch in Settings could show the wrong state; the tray widget checkbox ignored a hidden widget; wallpaper sliders wrote the settings file on every pixel of movement.
- Styles: Classic, Soft (rounder, airier), Crisp (sharp corners, stronger lines) and Paper (warm tones, serif headings). Button variants: default, filled, outline, pill, raised. Both are previewed live in Settings → Appearance.
- Wallpapers: six built-in gradients or your own image behind the window, with an effect — Clear, Glass, Liquid glass (light stretched across the surface with bright edges), Frosted, or Film (soft focus, grain, vignette, warm tint) — plus blur strength and panel density sliders. The blur is computed once for the static background, so typing and scrolling stay smooth.
- Tasks widget on the desktop (Settings → Notifications & background, the tray menu, or a page's menu to show only that page's tasks): a small rounded window in the app's style. Check off tasks, add new ones (they go to the chosen page or to an Inbox page), click a task to open it in Liser, pin it on top. It is a separate tiny page without the app's code, redraws only when the list really changes and only the rows that changed, and its height follows the list.
- Widget shortcut (Ctrl+Alt+L by default, or Ctrl+Alt+Space / Alt+Q / off in Settings): works from any app, even when Liser sits in the tray. First press brings the widget to the front with the cursor in "New task", the next press hides it; Esc clears the typed task, then hides the widget. The widget can also be collapsed to a small bar with the task count, and it remembers that.
- Text from images: paste a screenshot (Liser offers it right away) or press "Text from image" on any picture. A side panel shows the recognized text, editable, with Copy and Insert into note; when the picture contains a table, it is rebuilt from the word layout and can be copied (pastes into Excel) or inserted as a Liser table. Russian and English (Latin letters) for now — Hebrew isn't supported for this feature yet; works fully offline with the open-source Tesseract engine bundled inside the app, the same on Windows and Linux. Liser enlarges small screenshot text, turns dark themes into dark-on-light before reading, and fixes Latin look-alike letters inside Russian words ("OKHO" → "окно").
- Welcome tour on first launch: a four-step animated card — hello and language, live theme / accent / style / wallpaper picks, four key tips with small looping demos, and where to start (welcome page, blank page or import from Notion). It can be shown again from Settings → About.
- Links on words: the toolbar now has a labeled Link button (Ctrl+K). Paste a web address or email — or type to find one of your pages in the same field. Hovering a link shows a card with Open, Edit, Copy address and Remove.
- Word suggestions: start typing a word and Liser offers to finish it with words from your other notes (Tab inserts, arrows choose). The search window suggests words the same way. Can be turned off in Settings → Editor.
- Import from Notion has its own menu item with a short guide to exporting the zip.
- Import: Settings → Data → Import, “Import here” in a page’s menu, or just drag files and folders into the window.
  - Markdown files and folders (Obsidian vaults, Liser’s own export): nested folders become nested pages, `[[links]]` and links between files become page links, images are copied in, front matter is skipped.
  - Notion export (zip, including the nested “Part” archives): page hierarchy, child page order, callouts, to-dos, code with language, databases (CSV) as tables with their row pages inside.
  - CSV/TSV and Excel (.xlsx) become tables — handy for word lists; HTML pages (including Notion’s HTML export) and plain text files.
  - Old Windows text files in Cyrillic or Hebrew encodings are read correctly.
- Empty pages offer a quick start: a to-do list, a notes outline, a vocabulary table, or import.
- Update check: once a day Liser asks GitHub for the latest version number and offers a download link (can be turned off in Settings → About; your notes are never sent). Settings → About also has links to the project page and to feedback.
- Motion: windows and menus open and close smoothly, pages fade in on navigation, new blocks appear softly, theme changes cross-fade, and dragging files over the window shows a drop zone. All of this respects the system's reduced-motion setting.
- Import is more careful: subpage links from Liser's own export come back as subpage blocks; text like `List<String>` is kept; a note's first heading becomes its title only when it matches the file name; a `---` divider at the start of a note is no longer mistaken for front matter; Excel sheet names follow tab order; damaged or password-protected archives are reported; dropping images and documents together imports the documents too.
- Long settings section names wrap neatly instead of overflowing.
- Fix: in the browser preview, the Data settings section showed stray “false” text.

## 1.3.0

- Tables: `/table` inserts a grid of text cells, `/vocabulary` a ready “Word — Translation” table for learning languages. `Tab` moves to the next cell, `Enter` goes to the next row (and returns to the column you started from, like Excel), `Ctrl+Enter` leaves the table. Right-click a cell to add or delete rows and columns, sort by a column or toggle the header row. Each cell picks its own text direction, so words in Hebrew, Russian and English mix freely.
- Lists copied from Excel or Google Sheets paste in as a table; pasting into a table fills cells and adds rows. Markdown tables paste in too and export back as Markdown.
- Table text is included in search, link previews and word count. Column widths can be dragged (double-click resets).
- Code blocks: syntax highlighting for 22 languages (JavaScript, TypeScript, Python, HTML, CSS, JSON, SQL, Bash, PowerShell, C, C++, C#, Java, Kotlin, Swift, Go, Rust, PHP, Ruby, YAML, XML, Markdown), automatic language detection, a language picker and a Copy button. `Enter` keeps indentation, `Shift+Tab` outdents.
- Pasting a piece of code into the page turns it into a code block with the language detected; ```` ```python ```` fences keep their language on paste and export.
- Markdown as you type: `**bold**`, `*italic*`, `` `code` ``, `~~strikethrough~~`.
- `Ctrl+Shift+0…9` turns the current block into text, headings, to-do, lists, toggle, code or quote; `Ctrl+/` opens the block menu.
- `@` links a page, like `[[`.
- Table of contents block (`/toc`) that follows the page’s headings.
- Pasting a URL creates a link; pasting a URL over selected text links that text.
- Zoom: browser-like steps (50–200 %), an on-screen indicator with Reset, smooth Ctrl+wheel and touchpad pinch, and the saved zoom is applied before the window appears.
- Faster: modules load in parallel at startup, undo on long pages redraws only changed blocks (≈8× faster on 3000 blocks), backlinks are computed after the page is shown, notes are read from disk in parallel, and the sidebar no longer rebuilds every minute.
- Fix: a background save that finished after the final save on quit could overwrite the newest changes.
- Fix: a failed restore from backup no longer leaves the app unable to save; the restore now copies the backup next to your notes first and only then swaps them in.
- Fix: the main process no longer keeps a copy of every saved page in memory.
- Security: blocks pasted in Liser’s own clipboard format are cleaned before use (only simple formatting and safe links survive).
- Fix: broken characters in the app description and copyright shown by Windows.
- README is now in English by default, with Hebrew (`README.he.md`) and Russian (`README.ru.md`) versions.
- `npm run dist:beta` builds “Liser Beta”, a separate app with its own data folder for trying new versions safely.

## 1.2.0

- Links between pages: select text and press “Page” on the toolbar (`Ctrl+Shift+K`), or type `[[`. Missing pages are created as subpages.
- Hovering a page link shows a preview card.
- Backlinks at the bottom of each page, plus unlinked mentions with a one-click “Link” button.
- Graph view (`Ctrl+G`): force-directed map of all pages and links, with zoom, pan, dragging, search, hierarchy and label toggles, and a per-page local graph.
- Markdown: links export as `[[Title]]`, and pasted `[[Title]]` turns into a link when the page exists.
- Installer: detects an existing installation and shows an update screen (old → new version) with an “Update” button; updates go to the same folder and skip the license and folder steps. Also handles reinstalling the same version and installing an older one.
- Installer artwork, localized welcome and finish pages; the app shows “Updated to version X” on first launch after an update.

## 1.1.0

- Interface in Russian, English and Hebrew; full right-to-left layout for Hebrew, per-paragraph text direction.
- Settings redesigned: sections for appearance, language & region, editor, notifications, data, shortcuts, about.
- Accent colors, first day of the week, default font and width for new pages, notification sound.
- Toggle lists, block text and background colors, page covers, custom callout icons.
- Repeating reminders and snooze.
- Find in page (`Ctrl+F`), export to PDF, export all pages to Markdown.
- Daily automatic backups, manual backup and restore.
- Narrow-window layout with an overlay sidebar.
- Fixes: duplicate notifications, nested blocks move and delete together, listener leaks on page switch.

## 1.0.0

- First release: block editor, to-dos, reminders, drawing, images, search, light and dark themes, Windows installer.
