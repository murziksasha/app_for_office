import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { getLocalAuthorName } from '../../shell/author';

export interface DocumentCommentReply {
  id: string;
  author: string;
  text: string;
  date: string;
}

export interface DocumentComment {
  id: string;
  author: string;
  text: string;
  date: string;
  resolved?: boolean;
  replies?: DocumentCommentReply[];
}

export type MarkupViewMode = 'all' | 'simple' | 'none';

export const reviewPluginKey = new PluginKey('folioReview');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    folioReview: {
      toggleTrackChanges: () => ReturnType;
      setTrackChanges: (enabled: boolean) => ReturnType;
      setMarkupView: (mode: MarkupViewMode) => ReturnType;
      addDocumentComment: (text: string) => ReturnType;
      replyDocumentComment: (commentId: string, text: string) => ReturnType;
      resolveDocumentComment: (commentId: string, resolved: boolean) => ReturnType;
      deleteDocumentComment: (commentId: string) => ReturnType;
      acceptAllRevisions: () => ReturnType;
      rejectAllRevisions: () => ReturnType;
      acceptRevisionAtSelection: () => ReturnType;
      rejectRevisionAtSelection: () => ReturnType;
    };
  }
}

export const CommentMark = Mark.create({
  name: 'commentMark',
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs) => (attrs.commentId ? { 'data-comment-id': attrs.commentId } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'folio-comment-anchor' }), 0];
  },
});

export const TrackInsertion = Mark.create({
  name: 'trackInsertion',
  priority: 1000,
  inclusive: true,
  excludes: 'trackDeletion',

  addAttributes() {
    return {
      revisionId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-revision-id'),
        renderHTML: (attrs) => (attrs.revisionId ? { 'data-revision-id': attrs.revisionId } : {}),
      },
      author: {
        default: 'Author',
        parseHTML: (el) => el.getAttribute('data-author') || 'Author',
        renderHTML: (attrs) => ({ 'data-author': attrs.author || 'Author' }),
      },
      date: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-date') || '',
        renderHTML: (attrs) => (attrs.date ? { 'data-date': attrs.date } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'ins[data-revision-id]' }, { tag: 'ins' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['ins', mergeAttributes(HTMLAttributes, { class: 'folio-track-ins' }), 0];
  },
});

export const TrackDeletion = Mark.create({
  name: 'trackDeletion',
  priority: 1000,
  inclusive: false,
  excludes: 'trackInsertion',

  addAttributes() {
    return {
      revisionId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-revision-id'),
        renderHTML: (attrs) => (attrs.revisionId ? { 'data-revision-id': attrs.revisionId } : {}),
      },
      author: {
        default: 'Author',
        parseHTML: (el) => el.getAttribute('data-author') || 'Author',
        renderHTML: (attrs) => ({ 'data-author': attrs.author || 'Author' }),
      },
      date: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-date') || '',
        renderHTML: (attrs) => (attrs.date ? { 'data-date': attrs.date } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'del[data-revision-id]' }, { tag: 'del[data-author]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['del', mergeAttributes(HTMLAttributes, { class: 'folio-track-del' }), 0];
  },
});

function nextRevisionId(): string {
  return `rev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export const ReviewExtension = Extension.create({
  name: 'folioReview',

  addStorage() {
    return {
      trackChanges: false,
      markupView: 'all' as MarkupViewMode,
    };
  },

  addCommands() {
    return {
      toggleTrackChanges:
        () =>
        ({ editor }) => {
          this.storage.trackChanges = !this.storage.trackChanges;
          editor.view?.dispatch(editor.state.tr.setMeta(reviewPluginKey, { trackChanges: this.storage.trackChanges }));
          return true;
        },
      setTrackChanges:
        (enabled: boolean) =>
        ({ editor }) => {
          this.storage.trackChanges = enabled;
          editor.view?.dispatch(editor.state.tr.setMeta(reviewPluginKey, { trackChanges: enabled }));
          return true;
        },
      setMarkupView:
        (mode: MarkupViewMode) =>
        ({ editor }) => {
          this.storage.markupView = mode;
          editor.view?.dispatch(editor.state.tr.setMeta(reviewPluginKey, { markupView: mode }));
          return true;
        },
      addDocumentComment:
        (text: string) =>
        ({ tr, state, dispatch }) => {
          const id = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const current: DocumentComment[] = Array.isArray(state.doc.attrs.comments)
            ? state.doc.attrs.comments
            : [];
          const nextComment: DocumentComment = {
            id,
            author: getLocalAuthorName(),
            text: text.trim() || 'Comment',
            date: new Date().toISOString(),
            resolved: false,
            replies: [],
          };
          const { from, to } = state.selection;
          const mark = state.schema.marks.commentMark?.create({ commentId: id });
          if (mark && from < to) {
            tr.addMark(from, to, mark);
          }
          tr.setDocAttribute('comments', [...current, nextComment]);
          if (dispatch) dispatch(tr);
          return true;
        },
      replyDocumentComment:
        (commentId: string, text: string) =>
        ({ tr, state, dispatch }) => {
          const current: DocumentComment[] = Array.isArray(state.doc.attrs.comments)
            ? state.doc.attrs.comments
            : [];
          const reply: DocumentCommentReply = {
            id: `rep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            author: getLocalAuthorName(),
            text: text.trim(),
            date: new Date().toISOString(),
          };
          if (!reply.text) return false;
          const next = current.map((c) =>
            c.id === commentId ? { ...c, replies: [...(c.replies || []), reply] } : c
          );
          tr.setDocAttribute('comments', next);
          if (dispatch) dispatch(tr);
          return true;
        },
      resolveDocumentComment:
        (commentId: string, resolved: boolean) =>
        ({ tr, state, dispatch }) => {
          const current: DocumentComment[] = Array.isArray(state.doc.attrs.comments)
            ? state.doc.attrs.comments
            : [];
          const next = current.map((c) => (c.id === commentId ? { ...c, resolved } : c));
          tr.setDocAttribute('comments', next);
          if (dispatch) dispatch(tr);
          return true;
        },
      deleteDocumentComment:
        (commentId: string) =>
        ({ tr, state, dispatch }) => {
          const current: DocumentComment[] = Array.isArray(state.doc.attrs.comments)
            ? state.doc.attrs.comments
            : [];
          const next = current.filter((c) => c.id !== commentId);
          const commentMarkType = state.schema.marks.commentMark;
          if (commentMarkType) {
            state.doc.descendants((node, pos) => {
              if (!node.isText) return;
              const match = node.marks.find(
                (m) => m.type === commentMarkType && m.attrs.commentId === commentId
              );
              if (match) {
                tr.removeMark(pos, pos + node.nodeSize, match);
              }
            });
          }
          tr.setDocAttribute('comments', next);
          if (dispatch) dispatch(tr);
          return true;
        },
      acceptAllRevisions:
        () =>
        ({ tr, state, dispatch }) => {
          const insType = state.schema.marks.trackInsertion;
          const delType = state.schema.marks.trackDeletion;
          const deletions: Array<{ from: number; to: number }> = [];
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            if (insType && node.marks.some((m) => m.type === insType)) {
              tr.removeMark(pos, pos + node.nodeSize, insType);
            }
            if (delType && node.marks.some((m) => m.type === delType)) {
              deletions.push({ from: pos, to: pos + node.nodeSize });
            }
          });
          for (let i = deletions.length - 1; i >= 0; i--) {
            tr.delete(deletions[i].from, deletions[i].to);
          }
          tr.setMeta('folioReviewInternal', true);
          if (dispatch) dispatch(tr);
          return true;
        },
      rejectAllRevisions:
        () =>
        ({ tr, state, dispatch }) => {
          const insType = state.schema.marks.trackInsertion;
          const delType = state.schema.marks.trackDeletion;
          const insertions: Array<{ from: number; to: number }> = [];
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            if (delType && node.marks.some((m) => m.type === delType)) {
              tr.removeMark(pos, pos + node.nodeSize, delType);
            }
            if (insType && node.marks.some((m) => m.type === insType)) {
              insertions.push({ from: pos, to: pos + node.nodeSize });
            }
          });
          for (let i = insertions.length - 1; i >= 0; i--) {
            tr.delete(insertions[i].from, insertions[i].to);
          }
          tr.setMeta('folioReviewInternal', true);
          if (dispatch) dispatch(tr);
          return true;
        },
      acceptRevisionAtSelection:
        () =>
        ({ tr, state, dispatch }) => {
          const insType = state.schema.marks.trackInsertion;
          const delType = state.schema.marks.trackDeletion;
          const { from, to } = state.selection;
          const scanFrom = Math.max(0, from - 1);
          const scanTo = Math.min(state.doc.content.size, to + 1);
          const dels: Array<{ from: number; to: number }> = [];
          state.doc.nodesBetween(scanFrom, scanTo, (node, pos) => {
            if (!node.isText) return;
            if (insType && node.marks.some((m) => m.type === insType)) {
              tr.removeMark(pos, pos + node.nodeSize, insType);
            }
            if (delType && node.marks.some((m) => m.type === delType)) {
              dels.push({ from: pos, to: pos + node.nodeSize });
            }
          });
          for (let i = dels.length - 1; i >= 0; i--) {
            tr.delete(dels[i].from, dels[i].to);
          }
          tr.setMeta('folioReviewInternal', true);
          if (dispatch) dispatch(tr);
          return true;
        },
      rejectRevisionAtSelection:
        () =>
        ({ tr, state, dispatch }) => {
          const insType = state.schema.marks.trackInsertion;
          const delType = state.schema.marks.trackDeletion;
          const { from, to } = state.selection;
          const scanFrom = Math.max(0, from - 1);
          const scanTo = Math.min(state.doc.content.size, to + 1);
          const ins: Array<{ from: number; to: number }> = [];
          state.doc.nodesBetween(scanFrom, scanTo, (node, pos) => {
            if (!node.isText) return;
            if (delType && node.marks.some((m) => m.type === delType)) {
              tr.removeMark(pos, pos + node.nodeSize, delType);
            }
            if (insType && node.marks.some((m) => m.type === insType)) {
              ins.push({ from: pos, to: pos + node.nodeSize });
            }
          });
          for (let i = ins.length - 1; i >= 0; i--) {
            tr.delete(ins[i].from, ins[i].to);
          }
          tr.setMeta('folioReviewInternal', true);
          if (dispatch) dispatch(tr);
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: reviewPluginKey,
        props: {
          handleTextInput(view, from, to, text) {
            if (!storage.trackChanges) return false;
            const { schema } = view.state;
            const insMark = schema.marks.trackInsertion?.create({
              revisionId: nextRevisionId(),
              author: getLocalAuthorName(),
              date: new Date().toISOString(),
            });
            const delMark = schema.marks.trackDeletion?.create({
              revisionId: nextRevisionId(),
              author: getLocalAuthorName(),
              date: new Date().toISOString(),
            });
            if (!insMark) return false;
            const tr = view.state.tr;
            if (from < to && delMark) {
              tr.addMark(from, to, delMark);
              tr.insert(to, schema.text(text, [insMark]));
            } else {
              tr.insert(from, schema.text(text, [insMark]));
            }
            tr.setMeta('folioReviewInternal', true);
            view.dispatch(tr);
            return true;
          },
          handleKeyDown(view, event) {
            if (!storage.trackChanges) return false;
            if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
            const { state } = view;
            const { from, to, empty } = state.selection;
            const delMark = state.schema.marks.trackDeletion?.create({
              revisionId: nextRevisionId(),
              author: getLocalAuthorName(),
              date: new Date().toISOString(),
            });
            if (!delMark) return false;

            let rangeFrom = from;
            let rangeTo = to;
            if (empty) {
              if (event.key === 'Backspace') {
                if (from <= 1) return false;
                rangeFrom = from - 1;
                rangeTo = from;
              } else {
                if (from >= state.doc.content.size - 1) return false;
                rangeFrom = from;
                rangeTo = from + 1;
              }
            }
            // Only mark text nodes; let block joins behave normally
            let hasText = false;
            let allOwnIns = true;
            const insType = state.schema.marks.trackInsertion;
            state.doc.nodesBetween(rangeFrom, rangeTo, (node) => {
              if (node.isText) {
                hasText = true;
                if (!insType || !node.marks.some((m) => m.type === insType)) {
                  allOwnIns = false;
                }
              }
            });
            if (!hasText) return false;
            if (allOwnIns) return false; // allow deleting newly-inserted untracked/self-inserted text directly
            const tr = state.tr.addMark(rangeFrom, rangeTo, delMark).setMeta('folioReviewInternal', true);
            if (empty && event.key === 'Backspace') {
              tr.setSelection(TextSelection.near(tr.doc.resolve(rangeFrom)));
            }
            view.dispatch(tr);
            return true;
          },
        },
      }),
    ];
  },
});
