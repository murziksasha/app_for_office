import type { AnyExtension } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { CollabSession } from './session';

/**
 * Builds the TipTap Collaboration + CollaborationCaret extensions bound to a CollabSession.
 * When using these extensions, disable StarterKit's built-in undoRedo/history so yUndoPlugin
 * owns undo/redo cleanly.
 */
export function buildCollabExtensions(session: CollabSession): AnyExtension[] {
  return [
    Collaboration.configure({
      document: session.ydoc,
      field: 'default',
    }),
    CollaborationCaret.configure({
      provider: session.getCaretProvider(),
      user: session.config.user,
    }),
  ];
}
