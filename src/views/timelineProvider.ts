/* ------------------------------------------------------------------ *
 *  TimelineProvider – chronological tree-view of captured logs        *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry, LogFilter, LogType } from '../types/log';
import { LogManager } from '../services/logManager';

/* ================================================================== *
 *  Tree items                                                         *
 * ================================================================== */

export class LogTreeItem extends vscode.TreeItem {
    constructor(public readonly entry: LogEntry) {
        const time = new Date(entry.timestamp).toLocaleTimeString();
        const label = `[${entry.type.toUpperCase()}] ${entry.message.substring(0, 80)}`;

        super(label, vscode.TreeItemCollapsibleState.None);

        this.description = time;
        this.tooltip = this.buildTooltip(entry);
        this.iconPath = LogTreeItem.icon(entry.type);
        this.contextValue = 'logEntry';

        // clicking the item navigates to source
        if (entry.source) {
            this.command = {
                command: 'inlog.goToLogSource',
                title: 'Go to source',
                arguments: [entry.id],
            };
        }
    }

    private buildTooltip(e: LogEntry): vscode.MarkdownString {
        const md = new vscode.MarkdownString(undefined, true);
        md.isTrusted = true;
        const time = new Date(e.timestamp).toLocaleString();
        md.appendMarkdown(`**\\[${e.type.toUpperCase()}\\]** \`${time}\`\n\n`);
        md.appendCodeblock(e.message, 'plaintext');
        if (e.args.length > 0) {
            md.appendMarkdown(`\n**Args:**\n`);
            md.appendCodeblock(JSON.stringify(e.args.length === 1 ? e.args[0] : e.args, null, 2), 'json');
        }
        if (e.source) {
            md.appendMarkdown(`\n*${e.source.file}:${e.source.line}*`);
        }
        return md;
    }

    static icon(type: LogType): vscode.ThemeIcon {
        switch (type) {
            case 'error': return new vscode.ThemeIcon('error', new vscode.ThemeColor('inlog.errorForeground'));
            case 'warn': return new vscode.ThemeIcon('warning', new vscode.ThemeColor('inlog.warnForeground'));
            case 'info': return new vscode.ThemeIcon('info', new vscode.ThemeColor('inlog.infoForeground'));
            case 'debug': return new vscode.ThemeIcon('debug', new vscode.ThemeColor('inlog.debugForeground'));
            default: return new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor('inlog.logForeground'));
        }
    }
}

/* ================================================================== *
 *  Provider                                                           *
 * ================================================================== */

export class TimelineProvider implements vscode.TreeDataProvider<LogTreeItem> {
    private _onDidChange = new vscode.EventEmitter<LogTreeItem | undefined>();
    readonly onDidChangeTreeData = this._onDidChange.event;

    private activeFilter: LogFilter = {};

    constructor(private logManager: LogManager) {
        logManager.onLogsChanged(() => this._onDidChange.fire(undefined));
    }

    /* ---- filter API used by commands ----------------------------- */

    setFilter(filter: LogFilter): void {
        this.activeFilter = filter;
        this._onDidChange.fire(undefined);
    }

    clearFilter(): void {
        this.activeFilter = {};
        this._onDidChange.fire(undefined);
    }

    refresh(): void {
        this._onDidChange.fire(undefined);
    }

    /* ---- TreeDataProvider ---------------------------------------- */

    getTreeItem(element: LogTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(): LogTreeItem[] {
        const logs = this.logManager.filterLogs(this.activeFilter);
        // newest first
        logs.sort((a, b) => b.timestamp - a.timestamp);
        return logs.map(l => new LogTreeItem(l));
    }
}
