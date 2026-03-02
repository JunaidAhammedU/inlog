/* ------------------------------------------------------------------ *
 *  Inlog – shared type definitions                                    *
 * ------------------------------------------------------------------ */

/** Supported console method names. */
export type LogType = 'log' | 'error' | 'warn' | 'info' | 'debug';

/** Source location that produced the log. */
export interface LogSource {
    /** Absolute or workspace-relative file path. */
    file: string;
    /** 1-based line number. */
    line: number;
    /** 1-based column number (0 when unknown). */
    column: number;
}

/** A single captured log entry. */
export interface LogEntry {
    /** Unique identifier (monotonic id + random suffix). */
    id: string;
    /** Unix-epoch millis when the log was captured. */
    timestamp: number;
    /** Which console method produced it. */
    type: LogType;
    /** Pre-formatted first argument / summary string. */
    message: string;
    /** Raw serialised arguments (JSON-safe). */
    args: unknown[];
    /** Where the log was emitted (may be absent for eval / REPL). */
    source?: LogSource;
    /** Whether the user has pinned this log for comparison. */
    isPinned: boolean;
    /** Optional V8 / browser stack trace string. */
    stackTrace?: string;
    /** Debug session name that produced the log (e.g. "Node", "Chrome"). */
    sessionName?: string;
}

/** Criteria used by the timeline filter and the API. */
export interface LogFilter {
    /** Only include these log types. Empty / undefined  = all. */
    types?: LogType[];
    /** Only include logs whose source path contains this string. */
    file?: string;
    /** Case-insensitive substring match on message + stringified args. */
    keyword?: string;
    /** Only include logs within this timestamp window. */
    dateRange?: { start: number; end: number };
}

/** Minimal shape we persist to `globalState`. */
export interface PersistedLogEntry {
    id: string;
    timestamp: number;
    type: LogType;
    message: string;
    args: unknown[];
    source?: LogSource;
    isPinned: boolean;
    stackTrace?: string;
    sessionName?: string;
}
