// Fill series example plugin. Runs in the Folio plugin sandbox.
// Select a range with at least two rows. The first one or two cells of the
// first column set the start and the step; the rest of the range is filled.

function toNumber(value) {
  if (value === '' || value == null) return null;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

folio.ribbon.addButton({
  id: 'fill',
  label: 'Fill series',
  title: 'Continue the series down the selected range',
  kinds: ['spreadsheet'],
  onClick: async () => {
    const sel = await folio.sheet.getSelection();
    if (sel.rows < 2) {
      await folio.ui.notify('Select a range with at least two rows.');
      return;
    }
    const first = toNumber(sel.values[0][0]);
    if (first == null) {
      await folio.ui.notify('The first cell of the selection must be a number.');
      return;
    }
    const second = sel.rows > 1 ? toNumber(sel.values[1][0]) : null;
    const step = second == null ? 1 : second - first;
    const writes = [];
    for (let c = 0; c < sel.columns; c += 1) {
      const startValue = c === 0 ? first : toNumber(sel.values[0][c]);
      const base = startValue == null ? first : startValue;
      for (let r = 0; r < sel.rows; r += 1) {
        if (c === 0 && r < (second == null ? 1 : 2)) continue;
        if (c > 0 && r === 0) continue;
        writes.push({ row: sel.row + r, column: sel.column + c, value: base + step * r });
      }
    }
    await folio.sheet.setCells(writes);
    await folio.ui.notify('Filled ' + writes.length + ' cells with step ' + step + '.');
  },
});
