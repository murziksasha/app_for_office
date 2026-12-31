// Word counter example plugin. Runs in the Folio plugin sandbox.
function countWords(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  return words.length;
}

folio.ribbon.addButton({
  id: 'count',
  label: 'Word count',
  title: 'Count words in the active file',
  kinds: ['document', 'presentation'],
  onClick: async () => {
    const active = await folio.app.getActive();
    let text = '';
    let scope = 'document';
    if (active.kind === 'document') {
      const selection = await folio.document.getSelection();
      if (!selection.empty && selection.text.trim()) {
        text = selection.text;
        scope = 'selection';
      } else {
        text = await folio.document.getText();
      }
    } else if (active.kind === 'presentation') {
      const slides = await folio.slides.getOutline();
      text = slides.map((s) => s.texts.join(' ')).join(' ');
      scope = 'presentation';
    } else {
      await folio.ui.notify('Open a document or presentation to count words.');
      return;
    }
    const words = countWords(text);
    const chars = text.replace(/\s/g, '').length;
    await folio.ui.notify('Words in ' + scope + ': ' + words + ' (characters without spaces: ' + chars + ')');
  },
});
