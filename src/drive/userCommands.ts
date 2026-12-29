import { quoteForCmd } from './tcUtils';

export interface UserButton {
  id: string;
  label: string;
  icon: string;
  tooltip: string;
  command: string;
  params: string;
  startPath: string;
}

export interface StartMenuItem {
  id: string;
  label: string;
  submenu: string;
  hotkey: string;
  command: string;
  params: string;
  startPath: string;
}

export interface CommandPlaceholderContext {
  activePath: string;
  targetPath: string;
  cursorName: string;
  selectedNames: string[];
}

function ensureTrailingSep(path: string): string {
  if (!path) return '';
  if (path.endsWith('/') || path.endsWith('\\')) return path;
  const sep = path.includes('\\') ? '\\' : '/';
  return `${path}${sep}`;
}

export function expandUserCommandParams(
  template: string,
  ctx: CommandPlaceholderContext,
): string {
  const activeWithSep = ensureTrailingSep(ctx.activePath);
  const targetWithSep = ensureTrailingSep(ctx.targetPath);
  const cursor = ctx.cursorName && ctx.cursorName !== '..' ? ctx.cursorName : '';
  const selected = ctx.selectedNames.length > 0
    ? ctx.selectedNames.filter((n) => n !== '..')
    : cursor
      ? [cursor]
      : [];

  // Replace %P%N first so full paths with spaces get cleanly quoted as a single token
  let out = template.replace(/%P%N/g, () => (cursor ? quoteForCmd(`${activeWithSep}${cursor}`) : ''));
  out = out.replace(/%P/g, () => quoteForCmd(activeWithSep));
  out = out.replace(/%T/g, () => quoteForCmd(targetWithSep));
  out = out.replace(/%N/g, () => quoteForCmd(cursor));
  out = out.replace(/%S/g, () => selected.map(quoteForCmd).join(' '));
  return out.trim();
}

export function buildUserCommandLine(
  item: { command: string; params: string; startPath: string },
  ctx: CommandPlaceholderContext,
): { cwd: string; commandLine: string } {
  const expandedParams = expandUserCommandParams(item.params || '', ctx);
  const cmd = item.command.trim();
  const commandLine = expandedParams ? `${cmd} ${expandedParams}` : cmd;
  const cwd = item.startPath.trim()
    ? expandUserCommandParams(item.startPath.trim(), ctx).replace(/^"|"$/g, '')
    : ctx.activePath;
  return { cwd, commandLine };
}
