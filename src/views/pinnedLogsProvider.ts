/* ------------------------------------------------------------------ *
 *  PinnedLogsProvider – tree view showing pinned logs for comparison   *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry } from '../types/log';
import { LogManager } from '../services/logManager';
import { LogTreeItem } from './timelineProvider';

export class PinnedLogsProvider implements vscode.TreeDataProvider<LogTreeItem> {
    private _onDidChange = new vscode.EventEmitter<LogTreeItem | undefined>();
    readonly onDidChangeTreeData = this._onDidChange.event;

    constructor(private logManager: LogManager) {
        logManager.onPinsChanged(() => this._onDidChange.fire(undefined));
        logManager.onLogsChanged(() => this._onDidChange.fire(undefined));
    }

    refresh(): void {
        this._onDidChange.fire(undefined);
    }

    getTreeItem(element: LogTreeItem): vscode.TreeItem {
        // Override contextValue so the menu shows "unpin" instead of "pin"
        const item = new LogTreeItem(element.entry);
        item.contextValue = 'pinnedLogEntry';
        return item;
    }

    getChildren(): LogTreeItem[] {
        const pinned = this.logManager.getPinnedLogs();
        pinned.sort((a, b) => b.timestamp - a.timestamp);
        return pinned.map(l => new LogTreeItem(l));
    }
}
