/* ------------------------------------------------------------------ *
 *  DecoratorManager – inline decorations for captured logs            *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import { LogEntry, LogType } from '../types/log';

/** One decoration type per log level. */
interface DecorationSet {
    type: vscode.TextEditorDecorationType;
    options: vscode.DecorationOptions[];
}

export class DecoratorManager implements vscode.Disposable {
    private decorationTypes: Map<LogType, vscode.TextEditorDecorationType> = new Map();
    private maxInlineLen: number;
    private colorCoded: boolean;
    private disposables: vscode.Disposable[] = [];

    constructor() {
        this.maxInlineLen = this.cfg<number>('maxInlineLength', 120);
        this.colorCoded = this.cfg<boolean>('colorCoded', true);
        this.buildDecorationTypes();

        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (
                    e.affectsConfiguration('inlog.maxInlineLength') ||
                    e.affectsConfiguration('inlog.colorCoded')
                ) {
                    this.maxInlineLen = this.cfg<number>('maxInlineLength', 120);
                    this.colorCoded = this.cfg<boolean>('colorCoded', true);
                    this.rebuildDecorationTypes();
                }
            }),
        );
    }

    /* ---- public -------------------------------------------------- */

    /**
     * Refresh inline decorations for a single editor.
     * Call this after logs change or on editor visibility change.
     */
    applyDecorations(editor: vscode.TextEditor, logs: LogEntry[]): void {
        // bucket by type
        const buckets = new Map<LogType, vscode.DecorationOptions[]>();

        for (const log of logs) {
            if (!log.source) { continue; }
            const line = log.source.line - 1;                     // 0-based
            if (line < 0 || line >= editor.document.lineCount) { continue; }

            const lineEnd = editor.document.lineAt(line).range.end;
            const range = new vscode.Range(lineEnd, lineEnd);

            const label = this.formatInlineLabel(log);
            const hover = this.buildHover(log);

            const opt: vscode.DecorationOptions = {
                range,
                hoverMessage: hover,
                renderOptions: {
                    after: { contentText: `  ${label}` },
                },
            };

            let arr = buckets.get(log.type);
            if (!arr) { arr = []; buckets.set(log.type, arr); }
            arr.push(opt);
        }

        // apply (clear types that have no entries this round)
        for (const [type, decType] of this.decorationTypes) {
            editor.setDecorations(decType, buckets.get(type) ?? []);
        }
    }

    /** Remove all decorations from all visible editors. */
    clearAll(): void {
        for (const editor of vscode.window.visibleTextEditors) {
            for (const decType of this.decorationTypes.values()) {
                editor.setDecorations(decType, []);
            }
        }
    }

    /* ---- hover content ------------------------------------------- */

    private buildHover(log: LogEntry): vscode.MarkdownString {
        const md = new vscode.MarkdownString(undefined, true);
        md.isTrusted = true;
        md.supportHtml = true;

        const time = new Date(log.timestamp).toLocaleTimeString();
        const typeTag = log.type.toUpperCase();

        md.appendMarkdown(`**\\[${typeTag}\\]** \`${time}\`\n\n`);

        // Full message
        md.appendCodeblock(log.message, 'plaintext');

        // Pretty-printed args (expandable for large objects)
        if (log.args.length > 0) {
            const pretty = JSON.stringify(log.args.length === 1 ? log.args[0] : log.args, null, 2);
            md.appendMarkdown(`\n**Value:**\n`);
            md.appendCodeblock(pretty, 'json');
        }

        // Copy command link
        md.appendMarkdown(
            `\n[$(clippy) Copy value](command:inlog.copyLogValue?${encodeURIComponent(JSON.stringify(log.id))})` +
            ` · [$(pin) Pin](command:inlog.pinLog?${encodeURIComponent(JSON.stringify(log.id))})`,
        );

        if (log.stackTrace) {
            md.appendMarkdown(`\n\n<details><summary>Stack trace</summary>\n\n`);
            md.appendCodeblock(log.stackTrace, 'plaintext');
            md.appendMarkdown(`\n</details>`);
        }

        return md;
    }

    /* ---- formatting ---------------------------------------------- */

    private formatInlineLabel(log: LogEntry): string {
        const prefix = this.typeIcon(log.type);
        let text = log.message.replace(/\r?\n/g, ' ');
        if (text.length > this.maxInlineLen) {
            text = text.slice(0, this.maxInlineLen) + '…';
        }
        return `${prefix} ${text}`;
    }

    private typeIcon(type: LogType): string {
        switch (type) {
            case 'error': return '✖';
            case 'warn': return '⚠';
            case 'info': return 'ℹ';
            case 'debug': return '⬡';
            default: return '●';
        }
    }

    /* ---- decoration types ---------------------------------------- */

    private buildDecorationTypes(): void {
        const types: LogType[] = ['log', 'error', 'warn', 'info', 'debug'];
        for (const t of types) {
            this.decorationTypes.set(t, this.createDecorationType(t));
        }
    }

    private rebuildDecorationTypes(): void {
        this.clearAll();
        for (const d of this.decorationTypes.values()) { d.dispose(); }
        this.decorationTypes.clear();
        this.buildDecorationTypes();
    }

    private createDecorationType(type: LogType): vscode.TextEditorDecorationType {
        const fg = this.colorCoded
            ? new vscode.ThemeColor(`inlog.${type}Foreground`)
            : new vscode.ThemeColor('editorCodeLens.foreground');
        const bg = this.colorCoded
            ? new vscode.ThemeColor(`inlog.${type}Background`)
            : undefined;

        return vscode.window.createTextEditorDecorationType({
            after: {
                color: fg,
                backgroundColor: bg,
                fontStyle: 'italic',
                fontWeight: 'normal',
                margin: '0 0 0 2em',
                // contentText is overridden per-option in renderOptions
            },
            isWholeLine: false,
            rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
        });
    }

    /* ---- helpers -------------------------------------------------- */

    private cfg<T>(key: string, fallback: T): T {
        return vscode.workspace.getConfiguration('inlog').get<T>(key, fallback);
    }

    dispose(): void {
        for (const d of this.decorationTypes.values()) { d.dispose(); }
        this.decorationTypes.clear();
        this.disposables.forEach(d => d.dispose());
    }
}
