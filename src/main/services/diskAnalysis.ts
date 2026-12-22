import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type { DiskAnalysisResult, DiskExtension, DiskSpaceChange, DiskTreeNode, LargeFile } from '../../shared/types';
import { directorySizeAsync, isProtectedPath, isRuntimePath } from '../util';
import { m } from '../i18n-main';
import { isExcludedPath } from './exclusions';

interface WalkResult {
  size: number;
  files: number;
}

const MAX_DEPTH = 3;
const MAX_CHILDREN = 300;
const MAX_NODES = 6000;
const MAX_TOP_FILES = 60;

/** Disk analizi geçmişi: aynı kökün önceki taramasıyla karşılaştırma için saklanır. */
interface HistoryEntry {
  at: string;
  total: number;
  folders: Record<string, number>;
}

interface HistoryFile {
  version: 1;
  roots: Record<string, HistoryEntry>;
}

const HISTORY_LIMIT = 10;
const MAX_HISTORY_FOLDERS = 600;
const MIN_CHANGE = 1024 * 1024;

function historyPath(): string {
  return path.join(app.getPath('userData'), 'analysis-history.json');
}

function loadHistory(): HistoryFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(historyPath(), 'utf8')) as HistoryFile;
    if (parsed && parsed.version === 1 && parsed.roots && typeof parsed.roots === 'object') return parsed;
  } catch {
    // İlk tarama veya bozuk dosya: geçmiş yok sayılır.
  }
  return { version: 1, roots: {} };
}

function saveHistory(data: HistoryFile): void {
  try {
    fs.mkdirSync(path.dirname(historyPath()), { recursive: true });
    fs.writeFileSync(historyPath(), JSON.stringify(data), 'utf8');
  } catch {
    // Geçmiş yazılamazsa tarama sonucu yine döner.
  }
}

/** Önceki taramayla farkı hesaplar ve güncel taramayı geçmişe yazar. */
function trackChanges(root: string, total: number, tree: DiskTreeNode[]): Pick<DiskAnalysisResult, 'changes' | 'previousAt'> {
  const folders: Record<string, number> = { [root]: total };
  for (const node of tree) {
    folders[node.path] = node.size;
    for (const child of node.children) folders[child.path] = child.size;
  }
  const trimmed: Record<string, number> = {};
  for (const [folder, size] of Object.entries(folders)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_HISTORY_FOLDERS)) {
    trimmed[folder] = size;
  }

  const history = loadHistory();
  const previous = history.roots[root];
  const changes: DiskSpaceChange[] = previous
    ? Object.entries(trimmed)
        .map(([folder, after]) => {
          const before = previous.folders[folder] ?? 0;
          return { path: folder, name: path.basename(folder) || folder, before, after, delta: after - before };
        })
        .filter((row) => Math.abs(row.delta) >= MIN_CHANGE)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
        .slice(0, 12)
    : [];

  history.roots[root] = { at: new Date().toISOString(), total, folders: trimmed };
  history.roots = Object.fromEntries(
    Object.entries(history.roots)
      .sort((a, b) => b[1].at.localeCompare(a[1].at))
      .slice(0, HISTORY_LIMIT),
  );
  saveHistory(history);
  return { changes, previousAt: previous?.at };
}

/** Bir sürücü/klasörün alan dağılımını tek geçişte çıkarır (salt okunur, olay döngüsünü bloklamaz). */
export async function analyzeDisk(rootInput: string): Promise<DiskAnalysisResult> {
  const started = Date.now();
  const noExtension = m('(uzantısız)', '(no extension)');
  let root = '';
  try {
    root = path.resolve(rootInput);
  } catch {
    /* geçersiz */
  }
  const errors: string[] = [];
  const empty: DiskAnalysisResult = {
    root,
    total: 0,
    files: 0,
    folders: 0,
    topFiles: [],
    extensions: [],
    tree: [],
    durationMs: Date.now() - started,
    errors: [m('Taranacak geçerli bir klasör seçilmedi.', 'No valid folder to scan was selected.')],
  };
  const rootStat = root ? await fs.promises.stat(root).catch(() => null) : null;
  if (!root || !rootStat?.isDirectory()) return empty;

  const large: LargeFile[] = [];
  const extensions = new Map<string, { size: number; files: number }>();
  let nodes = 0;
  let folders = 0;

  const walk = async (dir: string, depth: number): Promise<WalkResult> => {
    nodes += 1;
    let size = 0;
    let files = 0;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (errors.length < 50) errors.push(`${dir}: ${(error as Error).message}`);
      return { size: 0, files: 0 };
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink() || isExcludedPath(full) || isProtectedPath(full) || isRuntimePath(full)) continue;
      try {
        if (entry.isFile()) {
          const stat = await fs.promises.stat(full);
          size += stat.size;
          files += 1;
          const ext = path.extname(full).toLowerCase() || noExtension;
          const row = extensions.get(ext) || { size: 0, files: 0 };
          row.size += stat.size;
          row.files += 1;
          extensions.set(ext, row);
          if (stat.size >= 20 * 1024 * 1024) {
            large.push({ path: full, size: stat.size, modified: stat.mtime.toISOString() });
          }
        } else if (entry.isDirectory() && nodes < MAX_NODES) {
          folders += 1;
          const child =
            depth < MAX_DEPTH
              ? await walk(full, depth + 1)
              : {
                  size: await directorySizeAsync(
                    full,
                    100_000,
                    (target) => isExcludedPath(target) || isProtectedPath(target) || isRuntimePath(target),
                  ),
                  files: 0,
                };
          size += child.size;
          files += child.files;
        }
      } catch (error) {
        if (errors.length < 50) errors.push(`${full}: ${(error as Error).message}`);
      }
    }
    return { size, files };
  };

  const tree: DiskTreeNode[] = [];
  let rootSize = 0;
  let rootFiles = 0;
  let entries: fs.Dirent[] = [];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch (error) {
    errors.push(`${root}: ${(error as Error).message}`);
  }

  for (const entry of entries) {
    if (tree.length >= MAX_CHILDREN) break;
    const full = path.join(root, entry.name);
    if (entry.isSymbolicLink() || isExcludedPath(full) || isProtectedPath(full) || isRuntimePath(full)) continue;
    try {
      if (entry.isFile()) {
        const stat = await fs.promises.stat(full);
        rootSize += stat.size;
        rootFiles += 1;
        const ext = path.extname(full).toLowerCase() || noExtension;
        const row = extensions.get(ext) || { size: 0, files: 0 };
        row.size += stat.size;
        row.files += 1;
        extensions.set(ext, row);
        if (stat.size >= 20 * 1024 * 1024) large.push({ path: full, size: stat.size, modified: stat.mtime.toISOString() });
      } else if (entry.isDirectory()) {
        folders += 1;
        const result = await walk(full, 1);
        rootSize += result.size;
        rootFiles += result.files;
        tree.push({
          name: entry.name,
          path: full,
          size: result.size,
          files: result.files,
          children: [],
        });
      }
    } catch (error) {
      if (errors.length < 50) errors.push(`${full}: ${(error as Error).message}`);
    }
  }

  // Treemap için alt klasörleri de ekle; derinlik sınırı performansı korur.
  for (const node of tree) {
    if (nodes >= MAX_NODES) break;
    let children: fs.Dirent[];
    try {
      children = await fs.promises.readdir(node.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of children) {
      if (node.children.length >= 40 || nodes >= MAX_NODES) break;
      const full = path.join(node.path, entry.name);
      if (!entry.isDirectory() || entry.isSymbolicLink() || isExcludedPath(full) || isProtectedPath(full) || isRuntimePath(full)) continue;
      nodes += 1;
      const size = await directorySizeAsync(
        full,
        100_000,
        (target) => isExcludedPath(target) || isProtectedPath(target) || isRuntimePath(target),
      );
      node.children.push({ name: entry.name, path: full, size, files: 0, children: [] });
    }
  }

  large.sort((a, b) => b.size - a.size);
  const extensionRows: DiskExtension[] = [...extensions.entries()]
    .map(([extension, row]) => ({ extension, size: row.size, files: row.files }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 40);

  const sortedTree = tree.sort((a, b) => b.size - a.size);
  return {
    root,
    total: rootSize,
    files: rootFiles,
    folders,
    topFiles: large.slice(0, MAX_TOP_FILES),
    extensions: extensionRows,
    tree: sortedTree,
    durationMs: Date.now() - started,
    errors,
    ...trackChanges(root, rootSize, sortedTree),
  };
}
