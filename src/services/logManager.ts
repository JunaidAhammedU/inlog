/* ------------------------------------------------------------------ *
 *  LogManager – central log store                                     *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry, LogFilter, LogType } from '../types/log';

export class LogManager implements vscode.Disposable {
    /* ---- events --------------------------------------------------- */
    private readonly _onLogsChanged = new vscode.EventEmitter<void>();
    public readonly onLogsChanged: vscode.Event<void> = this._onLogsChanged.event;

    private readonly _onPinsChanged = new vscode.EventEmitter<void>();
    public readonly onPinsChanged: vscode.Event<void> = this._onPinsChanged.event;

    /* ---- state ---------------------------------------------------- */
    private logs: Map<string, LogEntry> = new Map();
    private pinnedIds: Set<string> = new Set();
    /** file → set-of-log-ids  for fast per-file lookup. */
    private fileIndex: Map<string, Set<string>> = new Map();

    private maxLogs: number;
    private idCounter = 0;
    private disposables: vscode.Disposable[] = [];

    constructor() {
        this.maxLogs = this.readMaxLogs();
        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('inlog.maxLogs')) {
                    this.maxLogs = this.readMaxLogs();
                    this.prune();
                }
            }),
        );
    }

    /* ---- public API ---------------------------------------------- */

    /** Generate a unique log id. */
    nextId(): string {
        return `${++this.idCounter}-${Date.now().toString(36)}`;
    }

    addLog(entry: LogEntry): void {
        this.logs.set(entry.id, entry);
        if (entry.source?.file) {
            let set = this.fileIndex.get(entry.source.file);
            if (!set) {
                set = new Set();
                this.fileIndex.set(entry.source.file, set);
            }
            set.add(entry.id);
        }
        if (entry.isPinned) {
            this.pinnedIds.add(entry.id);
        }
        this.prune();
        this._onLogsChanged.fire();
    }

    getLog(id: string): LogEntry | undefined {
        return this.logs.get(id);
    }

    getAllLogs(): LogEntry[] {
        return Array.from(this.logs.values());
    }

    getLogsForFile(filePath: string): LogEntry[] {
        const ids = this.fileIndex.get(filePath);
        if (!ids) { return []; }
        const result: LogEntry[] = [];
        for (const id of ids) {
            const e = this.logs.get(id);
            if (e) { result.push(e); }
        }
        return result;
    }

    filterLogs(filter: LogFilter): LogEntry[] {
        let result = this.getAllLogs();

        if (filter.types && filter.types.length > 0) {
            const allowed = new Set<LogType>(filter.types);
            result = result.filter(l => allowed.has(l.type));
        }
        if (filter.file) {
            const f = filter.file.toLowerCase();
            result = result.filter(l => l.source?.file.toLowerCase().includes(f));
        }
        if (filter.keyword) {
            const kw = filter.keyword.toLowerCase();
            result = result.filter(l =>
                l.message.toLowerCase().includes(kw) ||
                JSON.stringify(l.args).toLowerCase().includes(kw),
            );
        }
        if (filter.dateRange) {
            const { start, end } = filter.dateRange;
            result = result.filter(l => l.timestamp >= start && l.timestamp <= end);
        }
        return result;
    }

    /* ---- pinning ------------------------------------------------- */

    togglePin(id: string): boolean {
        const entry = this.logs.get(id);
        if (!entry) { return false; }
        entry.isPinned = !entry.isPinned;
        if (entry.isPinned) {
            this.pinnedIds.add(id);
        } else {
            this.pinnedIds.delete(id);
        }
        this._onPinsChanged.fire();
        return entry.isPinned;
    }

    getPinnedLogs(): LogEntry[] {
        const result: LogEntry[] = [];
        for (const id of this.pinnedIds) {
            const e = this.logs.get(id);
            if (e) { result.push(e); }
        }
        return result;
    }

    /* ---- clearing ------------------------------------------------ */

    clearAll(): void {
        this.logs.clear();
        this.fileIndex.clear();
        this.pinnedIds.clear();
        this._onLogsChanged.fire();
        this._onPinsChanged.fire();
    }

    clearFile(filePath: string): void {
        const ids = this.fileIndex.get(filePath);
        if (!ids) { return; }
        for (const id of ids) {
            this.logs.delete(id);
            this.pinnedIds.delete(id);
        }
        this.fileIndex.delete(filePath);
        this._onLogsChanged.fire();
        this._onPinsChanged.fire();
    }

    /* ---- helpers -------------------------------------------------- */

    private readMaxLogs(): number {
        return vscode.workspace.getConfiguration('inlog').get<number>('maxLogs', 2000);
    }

    private prune(): void {
        if (this.logs.size <= this.maxLogs) { return; }
        const sorted = Array.from(this.logs.values()).sort((a, b) => a.timestamp - b.timestamp);
        const excess = sorted.length - this.maxLogs;
        for (let i = 0; i < excess; i++) {
            const e = sorted[i];
            this.logs.delete(e.id);
            this.pinnedIds.delete(e.id);
            if (e.source?.file) {
                this.fileIndex.get(e.source.file)?.delete(e.id);
            }
        }
    }

    dispose(): void {
        this.disposables.forEach(d => d.dispose());
        this._onLogsChanged.dispose();
        this._onPinsChanged.dispose();
    }
}
