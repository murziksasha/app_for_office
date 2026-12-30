import React from 'react';
import {
  CornerLeftUp,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  Presentation,
  Terminal,
} from 'lucide-react';
import { fileIconKind, type FileIconKind } from './model';

const ICON_COLORS: Record<FileIconKind, string> = {
  parent: 'var(--folio-ink-muted)',
  folder: '#d97706',
  document: '#2563eb',
  spreadsheet: '#16a34a',
  presentation: '#ea580c',
  pdf: '#dc2626',
  image: '#9333ea',
  archive: '#ca8a04',
  code: '#0891b2',
  audio: '#db2777',
  video: '#7c3aed',
  executable: '#475569',
  file: 'var(--folio-ink-muted)',
};

export const FileTypeIcon: React.FC<{
  name: string;
  directory: boolean;
  size?: number;
}> = ({ name, directory, size = 14 }) => {
  const kind = fileIconKind(name, directory);
  const color = ICON_COLORS[kind];
  const props = { size, style: { flexShrink: 0, color }, 'aria-hidden': true as const };

  switch (kind) {
    case 'parent':
      return <CornerLeftUp {...props} />;
    case 'folder':
      return <Folder {...props} />;
    case 'document':
      return <FileText {...props} />;
    case 'spreadsheet':
      return <FileSpreadsheet {...props} />;
    case 'presentation':
      return <Presentation {...props} />;
    case 'pdf':
      return <FileText {...props} />;
    case 'image':
      return <FileImage {...props} />;
    case 'archive':
      return <FileArchive {...props} />;
    case 'code':
      return <FileCode {...props} />;
    case 'audio':
      return <FileAudio {...props} />;
    case 'video':
      return <FileVideo {...props} />;
    case 'executable':
      return <Terminal {...props} />;
    default:
      return <File {...props} />;
  }
};
