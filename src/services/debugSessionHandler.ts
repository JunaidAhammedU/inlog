/* ------------------------------------------------------------------ *
 *  DebugSessionHandler – intercepts debug-adapter "output" events     *
 *  and turns them into LogEntry objects stored in LogManager.          *
 *                                                                     *
 *  Works with any DAP-compliant debug adapter (Node.js, Chrome,       *
 *  Edge, Firefox, Deno, …).                                           *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry, LogType } from '../types/log';
import { LogManager } from './logManager';
import { SourceMapResolver } from './sourceMapResolver';

/** DAP output-event body (subset we care about). */
interface DapOutputBody {
    category?: string;   // 'stdout' | 'stderr' | 'console' | 'important'
    output: string;
    source?: { path?: string; name?: string };
    line?: number;
    column?: number;
    data?: unknown;
    group?: string;
}

export class DebugSessionHandler implements vscode.Disposable {
    private disposables: vscode.Disposable[] = [];
    private supportedMethods: Set<string>;

    constructor(
        private logManager: LogManager,
        private sourceMapResolver: SourceMapResolver,
    ) {
        this.supportedMethods = this.readSupportedMethods();

        /* Listen for DAP output events coming from any active debug session. */
        this.disposables.push(
            vscode.debug.registerDebugAdapterTrackerFactory('*', {
                createDebugAdapterTracker: (session) => this.createTracker(session),
            }),
        );

        /* React to config changes. */
        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('inlog.supportedLogMethods')) {
                    this.supportedMethods = this.readSupportedMethods();
                }
            }),
        );
    }

    /* ---- tracker factory ----------------------------------------- */

    private createTracker(session: vscode.DebugSession): vscode.DebugAdapterTracker {
        const self = this;
        return {
            onDidSendMessage(message: { type: string; event?: string; body?: DapOutputBody }) {
                if (message.type === 'event' && message.event === 'output' && message.body) {
                    self.handleOutput(session, message.body);
                }
            },
        };
    }

    /* ---- output handling ----------------------------------------- */

    private async handleOutput(session: vscode.DebugSession, body: DapOutputBody): Promise<void> {
        const category = body.category ?? 'stdout';

        // We only care about console-like output
        if (category !== 'stdout' && category !== 'stderr' && category !== 'console') {
            return;
        }

        const rawText = (body.output ?? '').replace(/\r?\n$/, '');
        if (!rawText) { return; }

        const logType = this.inferLogType(rawText, category);
        if (!this.supportedMethods.has(logType)) { return; }

        // Resolve source location (possibly through source-maps)
        let source: LogEntry['source'] | undefined;
        if (body.source?.path && body.line) {
            const resolved = await this.sourceMapResolver.resolve(
                body.source.path,
                body.line,
                body.column ?? 0,
            );
            source = resolved ?? {
                file: body.source.path,
                line: body.line,
                column: body.column ?? 0,
            };
        }

        const entry: LogEntry = {
            id: this.logManager.nextId(),
            timestamp: Date.now(),
            type: logType,
            message: rawText,
            args: body.data !== undefined ? [body.data] : this.tryParseArgs(rawText),
            source,
            isPinned: false,
            stackTrace: undefined,
            sessionName: session.name,
        };

        this.logManager.addLog(entry);
    }

    /* ---- helpers ------------------------------------------------- */

    /**
     * Best-effort mapping from raw output to a log type.
     * Many debug adapters prepend labels or send stderr for errors.
     */
    private inferLogType(text: string, category: string): LogType {
        if (category === 'stderr') { return 'error'; }
        const lower = text.toLowerCase();
        if (lower.startsWith('error') || lower.startsWith('[error]')) { return 'error'; }
        if (lower.startsWith('warn') || lower.startsWith('[warn')) { return 'warn'; }
        if (lower.startsWith('info') || lower.startsWith('[info]')) { return 'info'; }
        if (lower.startsWith('debug') || lower.startsWith('[debug]')) { return 'debug'; }
        return 'log';
    }

    /**
     * When the debug adapter doesn't provide structured `data`,
     * try to JSON.parse the raw text so we can pretty-print in hovers.
     */
    private tryParseArgs(text: string): unknown[] {
        try {
            const parsed = JSON.parse(text);
            return [parsed];
        } catch {
            return [text];
        }
    }

    private readSupportedMethods(): Set<string> {
        const list = vscode.workspace
            .getConfiguration('inlog')
            .get<string[]>('supportedLogMethods', ['log', 'error', 'warn', 'info', 'debug']);
        return new Set(list);
    }

    dispose(): void {
        this.disposables.forEach(d => d.dispose());
    }
}
