/* ------------------------------------------------------------------ *
 *  PersistenceService – save / restore logs across sessions           *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry, PersistedLogEntry } from '../types/log';
import { LogManager } from './logManager';

const STORAGE_KEY = 'inlog.persistedLogs';
const PINNED_KEY = 'inlog.persistedPins';

export class PersistenceService implements vscode.Disposable {
    private enabled: boolean;
    private disposables: vscode.Disposable[] = [];

    constructor(
        private globalState: vscode.Memento,
        private logManager: LogManager,
    ) {
        this.enabled = this.cfg('persistLogs', false);

        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('inlog.persistLogs')) {
                    this.enabled = this.cfg('persistLogs', false);
                }
            }),
        );

        // Whenever logs change, persist (debounced inside caller).
        this.disposables.push(
            this.logManager.onLogsChanged(() => { if (this.enabled) { this.save(); } }),
            this.logManager.onPinsChanged(() => { if (this.enabled) { this.save(); } }),
        );
    }

    /* ---- public -------------------------------------------------- */

    /** Restore previously saved logs into the LogManager. */
    restore(): void {
        if (!this.enabled) { return; }
        const raw = this.globalState.get<PersistedLogEntry[]>(STORAGE_KEY);
        if (!raw || !Array.isArray(raw)) { return; }

        const pinnedIds = new Set(this.globalState.get<string[]>(PINNED_KEY) ?? []);

        for (const p of raw) {
            const entry: LogEntry = { ...p, isPinned: pinnedIds.has(p.id) };
            this.logManager.addLog(entry);
        }
    }

    /** Persist current logs + pinned ids to globalState. */
    save(): void {
        const all = this.logManager.getAllLogs();
        const persisted: PersistedLogEntry[] = all.map(e => ({
            id: e.id,
            timestamp: e.timestamp,
            type: e.type,
            message: e.message,
            args: e.args,
            source: e.source,
            isPinned: e.isPinned,
            stackTrace: e.stackTrace,
            sessionName: e.sessionName,
        }));
        const pinnedIds = this.logManager.getPinnedLogs().map(e => e.id);

        void this.globalState.update(STORAGE_KEY, persisted);
        void this.globalState.update(PINNED_KEY, pinnedIds);
    }

    /** Wipe persisted storage. */
    clear(): void {
        void this.globalState.update(STORAGE_KEY, undefined);
        void this.globalState.update(PINNED_KEY, undefined);
    }

    /* ---- helpers -------------------------------------------------- */

    private cfg<T>(key: string, fallback: T): T {
        return vscode.workspace.getConfiguration('inlog').get<T>(key, fallback);
    }

    dispose(): void {
        // Final save on deactivation
        if (this.enabled) { this.save(); }
        this.disposables.forEach(d => d.dispose());
    }
}
