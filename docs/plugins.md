# Folio plugins and macros (Plugin API v1)

Folio can be extended with **plugins** (installed packages that add buttons) and
**macros** (small JavaScript snippets you write and run yourself). Both run in
the same sandbox and use the same API, published as TypeScript types in
[`src/plugins/api.ts`](../src/plugins/api.ts).

## Package layout

A plugin is a folder, or a `.zip` of that folder, containing:

```
my-plugin/
  folio-plugin.json
  plugin.js
```

`folio-plugin.json`:

```json
{
  "id": "word-counter",
  "name": "Word counter",
  "version": "1.0.0",
  "apiVersion": 1,
  "main": "plugin.js",
  "description": "Counts words in the active document.",
  "author": "You",
  "permissions": ["document:read", "ui:ribbon", "ui:notify"]
}
```

| Field | Meaning |
|---|---|
| `id` | 2-64 chars, lowercase letters, digits, `-`, `_`. Installing the same id again updates the plugin. |
| `name`, `version` | Shown in Settings. |
| `apiVersion` | Must be `1`. Other versions are refused. |
| `main` | Entry script relative to the manifest, default `plugin.js`. |
| `permissions` | What the plugin may do. Anything not listed is denied. |

A zip may contain the files at its root or inside one top-level folder.

## Permissions

| Permission | Allows |
|---|---|
| `document:read` | Read document text and selection |
| `document:write` | Change document text |
| `sheet:read` | Read cells, ranges, selection, sheet names |
| `sheet:write` | Write cells and ranges |
| `slides:read` | Read the slide outline |
| `slides:write` | Add slides |
| `ui:ribbon` | Add buttons to the extensions bar |
| `ui:notify` | Show a notification |
| `storage` | Per-plugin key/value storage |

## Sandbox

- Each enabled plugin runs in its own hidden `<iframe sandbox="allow-scripts">`.
  Without `allow-same-origin` the frame has an opaque origin, so it cannot
  reach the Folio DOM, `localStorage`, IndexedDB, cookies, or Tauri commands.
- The frame carries the CSP `default-src 'none'; connect-src 'none'; ...`, so
  plugins cannot make network requests, load remote scripts, or open frames.
- The only channel is `postMessage`. The host accepts a message only when
  `event.source` is that plugin's frame, checks the method name against a
  fixed table, checks the permission, validates argument types, and returns
  plain JSON data.
- Plugin buttons appear in the extensions bar under the ribbon (next to
  **Macros**). A button can limit itself to certain file kinds with `kinds`.
- Disabling or removing a plugin destroys its sandbox and removes its buttons.

Macros run in a fresh sandbox for each run and get all facade permissions,
because the user writes and starts them. They still cannot reach the DOM,
storage, Tauri, or the network.

## API overview

The global `folio` object is available in plugin code. Every method is
asynchronous. Indices are zero-based; ranges use A1 notation.

```js
await folio.app.getActive();                 // { kind, fileName }

await folio.document.getText();
await folio.document.getSelection();         // { from, to, text, empty }
await folio.document.replaceSelection(text); // inserts at the cursor if empty
await folio.document.insertText(text);
await folio.document.appendText(text);
await folio.document.replaceAll(text);

await folio.sheet.getSelection();            // { sheetName, range, row, column, rows, columns, values }
await folio.sheet.getCell(row, column);      // { row, column, address, value, formula }
await folio.sheet.getRange('A1:B4');
await folio.sheet.getSheetNames();
await folio.sheet.setCell(row, column, value); // '=SUM(A1:A2)' writes a formula
await folio.sheet.setCells([{ row, column, value }]);
await folio.sheet.setRange('B2:C3', [[1, 2], [3, 4]]);

await folio.slides.getOutline();             // [{ index, title, texts, notes }]
await folio.slides.getActiveIndex();
await folio.slides.addSlides([{ title, bullets, notes }]);

await folio.ribbon.addButton({ id, label, title, kinds, onClick });
await folio.ui.notify(message);
await folio.storage.get(key);
await folio.storage.set(key, value);
```

Each write is one undo step in the editor (several cells written with
`setCells` are undone together).

A plugin registers its buttons when it loads:

```js
folio.ribbon.addButton({
  id: 'count',
  label: 'Word count',
  kinds: ['document'],
  onClick: async () => {
    const text = await folio.document.getText();
    await folio.ui.notify('Words: ' + text.trim().split(/\s+/).filter(Boolean).length);
  },
});
```

A macro is the body of an async function with `folio` as its argument, so it
can use `await` and `return` a value that is shown after the run:

```js
const sel = await folio.sheet.getSelection();
await folio.sheet.setCell(sel.row, sel.column, '=SUM(A1:A10)');
return sel.range;
```

## Managing plugins and macros

- **Settings > Plugins**: *Install from folder...*, *Install from zip...*,
  enable/disable, remove. Each plugin shows its permissions and whether it is
  running or failed to load. On desktop the native pickers are used; in the
  browser, folder and file inputs.
- Installed plugins and saved macros are stored in IndexedDB
  (`folio_plugins_v1`, `folio_macros_v1`).
- **Macros** in the extensions bar opens the macro editor: a list of saved
  macros, name, code, **Save**, and **Run**.

## Examples

- [`examples/plugins/word-counter`](../examples/plugins/word-counter): counts
  words in the document, the selection, or the presentation.
- [`examples/plugins/sheet-fill-series`](../examples/plugins/sheet-fill-series):
  continues a numeric series down the selected range.

## Versioning

The API version is `FOLIO_PLUGIN_API_VERSION` in `src/plugins/api.ts`. New
methods or optional fields may be added within version 1. A breaking change
raises the version, and plugins declaring another version are refused at
install time.

## Not supported

Office macros (VBA) are never executed; macro-enabled Office files are imported
without them. Folio plugins cannot add ribbon tabs, custom dialogs, or file
format handlers in version 1.
