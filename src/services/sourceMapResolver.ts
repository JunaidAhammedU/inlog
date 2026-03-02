/* ------------------------------------------------------------------ *
 *  SourceMapResolver – maps bundled locations back to original source  *
 *                                                                     *
 *  Uses Mozilla's `source-map` library.  Falls through gracefully     *
 *  when no map is available.                                           *
 * ------------------------------------------------------------------ */
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { LogSource } from '../types/log';

// source-map v0.7 is ESM-only on newer Node, but the types still work.
// We do a dynamic import to handle both CJS and ESM contexts.
let SourceMapConsumer: typeof import('source-map').SourceMapConsumer | undefined;

export class SourceMapResolver implements vscode.Disposable {
    /** Cache: generated-file → parsed consumer. */
    private cache: Map<string, import('source-map').SourceMapConsumer> = new Map();
    private enabled: boolean;
    private disposables: vscode.Disposable[] = [];

    constructor() {
        this.enabled = this.cfg<boolean>('enableSourceMaps', true);
        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('inlog.enableSourceMaps')) {
                    this.enabled = this.cfg<boolean>('enableSourceMaps', true);
                    if (!this.enabled) { this.flush(); }
                }
            }),
        );
    }

    /* ---- public -------------------------------------------------- */

    /**
     * Try to resolve `generatedFile:line:col` to its original source.
     * Returns the resolved location or `undefined` if no map is found.
     */
    async resolve(
        generatedFile: string,
        line: number,
        column: number,
    ): Promise<LogSource | undefined> {
        if (!this.enabled) { return undefined; }

        try {
            const consumer = await this.getConsumer(generatedFile);
            if (!consumer) { return undefined; }

            const pos = consumer.originalPositionFor({ line, column });
            if (!pos.source) { return undefined; }

            // Resolve relative source path against the generated file's directory
            const dir = path.dirname(generatedFile);
            const absSource = path.resolve(dir, pos.source);

            return {
                file: absSource,
                line: pos.line ?? line,
                column: pos.column ?? 0,
            };
        } catch {
            return undefined;
        }
    }

    /* ---- internals ----------------------------------------------- */

    private async getConsumer(
        generatedFile: string,
    ): Promise<import('source-map').SourceMapConsumer | undefined> {
        if (this.cache.has(generatedFile)) {
            return this.cache.get(generatedFile);
        }

        const mapPath = await this.findMapPath(generatedFile);
        if (!mapPath) { return undefined; }

        try {
            // Lazy-load source-map
            if (!SourceMapConsumer) {
                const mod = await import('source-map');
                SourceMapConsumer = mod.SourceMapConsumer;
            }

            const raw = await fs.promises.readFile(mapPath, 'utf8');
            const consumer = await new SourceMapConsumer(JSON.parse(raw));
            this.cache.set(generatedFile, consumer);
            return consumer;
        } catch {
            return undefined;
        }
    }

    /**
     * Locate a `.map` file for the given generated file.
     * Strategy:
     *   1. Check for `//# sourceMappingURL=` comment inside the file.
     *   2. Fall back to `<file>.map` next to it.
     */
    private async findMapPath(generatedFile: string): Promise<string | undefined> {
        try {
            // Read last 512 bytes – the comment is almost always at the end
            const stat = await fs.promises.stat(generatedFile);
            const fd = await fs.promises.open(generatedFile, 'r');
            const bufSize = Math.min(stat.size, 512);
            const buf = Buffer.alloc(bufSize);
            await fd.read(buf, 0, bufSize, Math.max(stat.size - bufSize, 0));
            await fd.close();

            const tail = buf.toString('utf8');
            const match = tail.match(/\/\/[#@]\s*sourceMappingURL=(.+?)(?:\s|$)/);
            if (match?.[1]) {
                const url = match[1].trim();
                if (url.startsWith('data:')) { return undefined; } // inline maps unsupported for now
                return path.resolve(path.dirname(generatedFile), url);
            }
        } catch {
            /* ignore – file not readable */
        }

        // Fallback: <file>.map
        const candidate = generatedFile + '.map';
        try {
            await fs.promises.access(candidate);
            return candidate;
        } catch {
            return undefined;
        }
    }

    private flush(): void {
        for (const consumer of this.cache.values()) {
            consumer.destroy();
        }
        this.cache.clear();
    }

    private cfg<T>(key: string, fallback: T): T {
        return vscode.workspace.getConfiguration('inlog').get<T>(key, fallback);
    }

    dispose(): void {
        this.flush();
        this.disposables.forEach(d => d.dispose());
    }
}
