/* ------------------------------------------------------------------ *
 *  Inlog – extension entry point                                      *
 *                                                                     *
 *  Wires together every service and registers every command /         *
 *  view / listener that the extension contributes.                    *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';

import { LogManager } from './services/logManager';
import { DecoratorManager } from './services/decoratorManager';
import { DebugSessionHandler } from './services/debugSessionHandler';
import { SourceMapResolver } from './services/sourceMapResolver';
import { PersistenceService } from './services/persistenceService';
import { TimelineProvider } from './views/timelineProvider';
import { PinnedLogsProvider } from './views/pinnedLogsProvider';
import { LogType } from './types/log';

/* ================================================================== *
 *  Globals (scoped to the extension host process)                     *
 * ================================================================== */

let logManager: LogManager;
let decoratorManager: DecoratorManager;
let debugHandler: DebugSessionHandler;
let sourceMapResolver: SourceMapResolver;
let persistenceService: PersistenceService;
let timelineProvider: TimelineProvider;
let pinnedProvider: PinnedLogsProvider;

/** Global on/off toggle (independent of the config for quick toggling). */
let globalEnabled = true;
/** Set of file paths where inline decorations are suppressed. */
const disabledFiles = new Set<string>();

/** Debounce timer handle for decoration refresh. */
let decorationTimer: ReturnType<typeof setTimeout> | undefined;

/* ================================================================== *
 *  activate                                                           *
 * ================================================================== */

export function activate(context: vscode.ExtensionContext): void {
	const cfg = () => vscode.workspace.getConfiguration('inlog');

	globalEnabled = cfg().get<boolean>('enabled', true);

	/* ---- instantiate services ------------------------------------ */

	logManager = new LogManager();
	decoratorManager = new DecoratorManager();
	sourceMapResolver = new SourceMapResolver();
	debugHandler = new DebugSessionHandler(logManager, sourceMapResolver);
	persistenceService = new PersistenceService(context.globalState, logManager);
	timelineProvider = new TimelineProvider(logManager);
	pinnedProvider = new PinnedLogsProvider(logManager);

	/* ---- tree views ---------------------------------------------- */

	context.subscriptions.push(
		vscode.window.registerTreeDataProvider('inlogTimeline', timelineProvider),
		vscode.window.registerTreeDataProvider('inlogPinned', pinnedProvider),
	);

	/* ---- restore persisted logs ---------------------------------- */

	persistenceService.restore();

	/* ---- decoration refresh -------------------------------------- */

	const debounceMs = () => cfg().get<number>('debounceMs', 80);

	const scheduleRefresh = () => {
		if (decorationTimer) { clearTimeout(decorationTimer); }
		decorationTimer = setTimeout(() => refreshAllDecorations(), debounceMs());
	};

	context.subscriptions.push(
		logManager.onLogsChanged(() => scheduleRefresh()),
		vscode.window.onDidChangeVisibleTextEditors(() => scheduleRefresh()),
		vscode.window.onDidChangeActiveTextEditor(() => scheduleRefresh()),
		vscode.workspace.onDidChangeTextDocument(() => scheduleRefresh()),
	);

	/* ---- register commands --------------------------------------- */

	const reg = (id: string, fn: (...args: unknown[]) => void) =>
		context.subscriptions.push(vscode.commands.registerCommand(id, fn));

	reg('inlog.toggleGlobal', cmdToggleGlobal);
	reg('inlog.toggleFile', cmdToggleFile);
	reg('inlog.clearAll', cmdClearAll);
	reg('inlog.clearFile', cmdClearFile);
	reg('inlog.focusTimeline', cmdFocusTimeline);
	reg('inlog.pinLog', cmdPinLog);
	reg('inlog.unpinLog', cmdUnpinLog);
	reg('inlog.copyLogValue', cmdCopyLogValue);
	reg('inlog.filterByType', cmdFilterByType);
	reg('inlog.filterByKeyword', cmdFilterByKeyword);
	reg('inlog.refreshTimeline', cmdRefreshTimeline);
	reg('inlog.expandLogInline', cmdExpandLogInline);
	reg('inlog.goToLogSource', cmdGoToSource);

	/* ---- push disposables --------------------------------------- */

	context.subscriptions.push(
		logManager,
		decoratorManager,
		debugHandler,
		sourceMapResolver,
		persistenceService,
	);

	/* ---- ready --------------------------------------------------- */

	console.log('Inlog activated');
}

/* ================================================================== *
 *  Decoration refresh                                                 *
 * ================================================================== */

function refreshAllDecorations(): void {
	const showDeco = vscode.workspace.getConfiguration('inlog').get<boolean>('showDecorations', true);

	for (const editor of vscode.window.visibleTextEditors) {
		const file = editor.document.uri.fsPath;
		if (!globalEnabled || !showDeco || disabledFiles.has(file)) {
			decoratorManager.applyDecorations(editor, []);
			continue;
		}
		const logs = logManager.getLogsForFile(file);
		decoratorManager.applyDecorations(editor, logs);
	}
}

/* ================================================================== *
 *  Command handlers                                                   *
 * ================================================================== */

function cmdToggleGlobal(): void {
	globalEnabled = !globalEnabled;
	vscode.window.showInformationMessage(
		globalEnabled ? 'Inlog: Inline logs enabled' : 'Inlog: Inline logs disabled',
	);
	refreshAllDecorations();
}

function cmdToggleFile(): void {
	const file = vscode.window.activeTextEditor?.document.uri.fsPath;
	if (!file) {
		vscode.window.showWarningMessage('Inlog: No active file');
		return;
	}
	if (disabledFiles.has(file)) {
		disabledFiles.delete(file);
		vscode.window.showInformationMessage('Inlog: Inline logs enabled for this file');
	} else {
		disabledFiles.add(file);
		vscode.window.showInformationMessage('Inlog: Inline logs disabled for this file');
	}
	refreshAllDecorations();
}

function cmdClearAll(): void {
	logManager.clearAll();
	persistenceService.clear();
	vscode.window.showInformationMessage('Inlog: All logs cleared');
}

function cmdClearFile(): void {
	const file = vscode.window.activeTextEditor?.document.uri.fsPath;
	if (!file) { return; }
	logManager.clearFile(file);
	vscode.window.showInformationMessage('Inlog: Logs cleared for this file');
}

function cmdFocusTimeline(): void {
	void vscode.commands.executeCommand('inlogTimeline.focus');
}

async function cmdPinLog(...args: unknown[]): Promise<void> {
	const id = extractLogId(args);
	if (!id) { return pickLogAndRun(logManager, 'Pin', lid => { logManager.togglePin(lid); }); }
	logManager.togglePin(id);
}

function cmdUnpinLog(...args: unknown[]): void {
	const id = extractLogId(args);
	if (!id) { return; }
	logManager.togglePin(id);
}

async function cmdCopyLogValue(...args: unknown[]): Promise<void> {
	const id = extractLogId(args);
	if (!id) {
		return pickLogAndRun(logManager, 'Copy', async (lid) => {
			const e = logManager.getLog(lid);
			if (e) {
				const text = e.args.length === 1
					? JSON.stringify(e.args[0], null, 2)
					: JSON.stringify(e.args, null, 2);
				await vscode.env.clipboard.writeText(text);
				vscode.window.showInformationMessage('Inlog: Log value copied');
			}
		});
	}
	const entry = logManager.getLog(id);
	if (!entry) { return; }
	const text = entry.args.length === 1
		? JSON.stringify(entry.args[0], null, 2)
		: JSON.stringify(entry.args, null, 2);
	await vscode.env.clipboard.writeText(text);
	vscode.window.showInformationMessage('Inlog: Log value copied');
}

async function cmdFilterByType(): Promise<void> {
	const types: LogType[] = ['log', 'error', 'warn', 'info', 'debug'];
	const picks = await vscode.window.showQuickPick(
		types.map(t => ({ label: t.toUpperCase(), type: t })),
		{ canPickMany: true, placeHolder: 'Select log types to show' },
	);
	if (!picks) { return; }
	timelineProvider.setFilter({ types: picks.map(p => p.type as LogType) });
}

async function cmdFilterByKeyword(): Promise<void> {
	const keyword = await vscode.window.showInputBox({ prompt: 'Filter logs by keyword' });
	if (keyword === undefined) { return; }
	if (keyword === '') {
		timelineProvider.clearFilter();
	} else {
		timelineProvider.setFilter({ keyword });
	}
}

function cmdRefreshTimeline(): void {
	timelineProvider.refresh();
	pinnedProvider.refresh();
}

function cmdExpandLogInline(): void {
	// Future: toggle expanded/collapsed state for inline decorations.
	vscode.window.showInformationMessage('Inlog: Expand/collapse not yet implemented for inline view');
}

async function cmdGoToSource(...args: unknown[]): Promise<void> {
	const id = extractLogId(args);
	if (!id) { return; }
	const entry = logManager.getLog(id);
	if (!entry?.source) { return; }

	const uri = vscode.Uri.file(entry.source.file);
	const line = Math.max(entry.source.line - 1, 0);
	const col = Math.max(entry.source.column, 0);

	const doc = await vscode.workspace.openTextDocument(uri);
	const editor = await vscode.window.showTextDocument(doc, { preview: false });
	const pos = new vscode.Position(line, col);
	editor.selection = new vscode.Selection(pos, pos);
	editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

/* ================================================================== *
 *  Helpers                                                            *
 * ================================================================== */

/**
 * Extract a log-id from command arguments.
 * The id can arrive as:
 *  - a plain string  (from hover markdown command links)
 *  - a LogTreeItem   (from tree view context menu – has `.entry.id`)
 */
function extractLogId(args: unknown[]): string | undefined {
	if (!args || args.length === 0) { return undefined; }
	const first = args[0];
	if (typeof first === 'string') { return first; }
	if (first && typeof first === 'object' && 'entry' in first) {
		return (first as { entry: { id: string } }).entry.id;
	}
	return undefined;
}

/**
 * Show a quick-pick of all logs and run `action` on the selected one.
 */
async function pickLogAndRun(
	lm: LogManager,
	verb: string,
	action: (id: string) => void | Promise<void>,
): Promise<void> {
	const logs = lm.getAllLogs();
	if (logs.length === 0) {
		vscode.window.showWarningMessage('Inlog: No logs captured yet');
		return;
	}

	const items = logs
		.sort((a, b) => b.timestamp - a.timestamp)
		.slice(0, 200)
		.map(l => ({
			label: `$(${iconFor(l.type)}) [${l.type.toUpperCase()}] ${l.message.substring(0, 80)}`,
			description: new Date(l.timestamp).toLocaleTimeString(),
			id: l.id,
		}));

	const picked = await vscode.window.showQuickPick(items, {
		placeHolder: `${verb} a log entry`,
	});
	if (picked) { await action(picked.id); }
}

function iconFor(type: string): string {
	switch (type) {
		case 'error': return 'error';
		case 'warn': return 'warning';
		case 'info': return 'info';
		case 'debug': return 'debug';
		default: return 'circle-filled';
	}
}

/* ================================================================== *
 *  deactivate                                                         *
 * ================================================================== */

export function deactivate(): void {
	if (decorationTimer) { clearTimeout(decorationTimer); }
}
