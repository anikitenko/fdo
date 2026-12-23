import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {spawn} from "node:child_process";
import {compileCssStyleModule} from '../../esbuild/plugins/cssStyleModule';

export function formatNoPluginTestsMessage() {
    return "No plugin tests found. Add node:test files like /index.test.ts, /src/foo.spec.ts, or /__tests__/bar.test.ts to run tests before build.";
}

export function isPluginTestFile(filePath) {
    if (typeof filePath !== "string") {
        return false;
    }

    const normalized = filePath.replace(/\\/g, "/");
    if (normalized.includes("/node_modules/") || normalized.startsWith("/node_modules/")) {
        return false;
    }
    if (normalized.includes("/dist/") || normalized.startsWith("/dist/")) {
        return false;
    }

    return (
        /(?:^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(normalized) ||
        /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)
    );
}

export function collectPluginWorkspaceFiles(latestContent = {}) {
    return Object.entries(latestContent)
        .filter(([filePath]) => {
            if (typeof filePath !== "string" || !filePath.startsWith("/")) {
                return false;
            }
            return !filePath.startsWith("/node_modules/") && !filePath.startsWith("/dist/");
        })
        .map(([filePath, content]) => ({
            path: filePath,
            content: typeof content === "string" ? content : String(content ?? ""),
        }));
}

function toWorkspacePath(rootDir, virtualPath) {
    const destination = path.resolve(rootDir, virtualPath.replace(/^\/+/, ""));
    const relative = path.relative(rootDir, destination);
    if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
        throw new Error("Workspace file paths must stay inside the temporary workspace.");
    }
    return destination;
}

async function materializeWorkspace(rootDir, files) {
    for (const file of files) {
        const diskPath = toWorkspacePath(rootDir, file.path);
        await fs.mkdir(path.dirname(diskPath), {recursive: true});
        await fs.writeFile(diskPath, file.content, "utf8");
    }
}

async function transpilePluginTests(workspaceDir, compiledDir, testFiles, latestContent, host) {
    // esbuild canonicalizes /var -> /private/var on macOS before onLoad.
    workspaceDir = await fs.realpath(workspaceDir);
    const nodeModulesPath = host.nodeModules();
    const esbuild = host.esbuild(nodeModulesPath);

    await esbuild.build({
        entryPoints: testFiles.map((filePath) => toWorkspacePath(workspaceDir, filePath)),
        absWorkingDir: workspaceDir,
        outdir: compiledDir,
        outbase: workspaceDir,
        bundle: true,
        platform: "node",
        format: "cjs",
        // Workspace package.json files may declare ESM, including in nested
        // directories. The bundle extension must match its actual format.
        outExtension: {".js": ".cjs"},
        write: true,
        sourcemap: "inline",
        target: "es2022",
        external: ["@anikitenko/fdo-sdk", ...(host.restricted ? ["react", "react-dom"] : [])],
        plugins: [...(host.restricted ? [{name: 'workspace-inputs', setup(build) {
            build.onLoad({filter: /.*/}, args => {
                const relative = path.relative(workspaceDir, args.path).split(path.sep).join('/');
                if (!Object.hasOwn(latestContent, '/' + relative)) throw new Error('Test dependency is outside the workspace.');
            });
        }}] : []), {name: 'fdo-test-css', setup(build) {
            build.onLoad({filter: /\.css$/}, async ({path: diskPath}) => {
                const virtualPath = '/' + path.relative(workspaceDir, diskPath).split(path.sep).join('/');
                if (!Object.hasOwn(latestContent, virtualPath)) throw new Error(`CSS file is outside the plugin workspace: ${virtualPath}`);
                return {contents: await compileCssStyleModule(latestContent, virtualPath), loader: 'js'};
            });
        }}],
        define: {
            "import.meta.url": "__fdoImportMetaUrl",
        },
        banner: {
            js: 'const __fdoImportMetaUrl = require("node:url").pathToFileURL(__filename).href;',
        },
        logLevel: "silent",
        tsconfigRaw: {
            compilerOptions: {
                target: "ES2022",
                module: "CommonJS",
                jsx: "react-jsx",
                experimentalDecorators: true,
                emitDecoratorMetadata: true,
                useDefineForClassFields: false,
                strict: true,
            }
        }
    });

    return {
        compiledTestFiles: testFiles.map((filePath) => {
            return path.join(compiledDir, filePath.replace(/^\/+/, "").replace(/\.[cm]?[jt]sx?$/, ".cjs"));
        }),
        nodeModulesPath,
    };
}

async function copyWorkspaceRuntimeFiles(workspaceDir, compiledDir, files, testFiles, compiledTestFiles) {
    const bundlePaths = new Set(compiledTestFiles);
    const testFileSet = new Set(testFiles.map((filePath) => filePath.replace(/^\/+/, "")));
    await Promise.all(files
        .filter((file) => !testFileSet.has(file.path.replace(/^\/+/, "")))
        .map(async (file) => {
            const sourcePath = toWorkspacePath(workspaceDir, file.path);
            const compiledPath = toWorkspacePath(compiledDir, file.path);
            // A source asset must never overwrite an emitted test bundle.
            if (bundlePaths.has(compiledPath)) return;
            await fs.mkdir(path.dirname(compiledPath), {recursive: true});
            await fs.copyFile(sourcePath, compiledPath);
        }));
}

function formatSpawnError(error) {
    if (!error) {
        return "Unknown test runner failure";
    }
    return error.message || String(error);
}

async function executeNodeTestFiles(compiledDir, compiledTestFiles, nodeModulesPath, timeoutMs, signal, host, publicStrings) {
    const reporter = path.join(path.dirname(compiledDir), 'fdo-results.cjs');
    const resultsPath = path.join(path.dirname(compiledDir), 'fdo-results.jsonl');
    // Host-supplied public labels only. Never persist arbitrary string operands.
    const labels = Array.isArray(publicStrings) ? publicStrings.filter(value =>
        typeof value === 'string' && /^[a-zA-Z]{0,16}$/.test(value) &&
        !/secret|token|passw|credential|bearer|auth|apikey/i.test(value)).slice(0, 64) : [];
    await fs.writeFile(reporter, `const labels = new Set(${JSON.stringify(labels)});
    module.exports = async function* (events) {
        for await (const event of events) if (event.type === 'test:pass' || event.type === 'test:fail') {
            const {name, file, skip, todo} = event.data;
            const cause = event.data.details?.error?.cause;
            // JSON loses -0 and NaN. Keep the legacy numeric pair for Review.
            // Only small scalar assertion values may enter the typed channel.
            const numberText = value => Object.is(value, -0) ? '-0' : String(value);
            const comparison = cause?.code === 'ERR_ASSERTION' && cause.operator === 'strictEqual'
                && typeof cause.actual === 'number' && typeof cause.expected === 'number'
                ? {actual: numberText(cause.actual), expected: numberText(cause.expected)} : null;
            const scalar = value => typeof value === 'number' ? {type:'number', value:numberText(value)}
                : labels.has(value) ? {type:'string', value} : null;
            const assertion = cause?.code === 'ERR_ASSERTION';
            const pair = assertion && cause.operator === 'strictEqual' && !comparison &&
                scalar(cause.actual) && scalar(cause.expected)
                ? {actual:scalar(cause.actual), expected:scalar(cause.expected)} : comparison;
            const kind = event.type !== 'test:fail' || skip || todo ? null : assertion ? 'assertion'
                : event.data.details?.error?.failureType === 'testCodeFailure' ? 'runtime' : null;
            const record = JSON.stringify({name, file, ...(pair ? {comparison:pair} : {}), ...(kind ? {failureKind:kind} : {}), ...(event.data.details?.error ? {message: event.data.details.error.message} : {}), passed: event.type === 'test:pass', skipped: !!skip, todo: !!todo}) + "\\n";
            ${host.restricted ? 'require("node:fs").appendFileSync(' + JSON.stringify(resultsPath) + ', record);' : ''}
            yield record;
        }
    };`);
    const reporterFlags = host.restricted
        ? [`--test-reporter=${pathToFileURL(reporter).href}`]
        : ["--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${pathToFileURL(reporter).href}`, `--test-reporter-destination=${resultsPath}`];
    return await new Promise((resolve) => {
        const child = spawn(
            process.execPath,
            [...(host.restricted ? ["--permission", "--experimental-test-isolation=none",
                `--allow-fs-read=${path.dirname(compiledDir)}`, `--allow-fs-read=${nodeModulesPath}`,
                `--allow-fs-write=${compiledDir}`, `--allow-fs-write=${resultsPath}`] : []), "--enable-source-maps", "--test", ...(timeoutMs ? [`--test-timeout=${timeoutMs}`] : []), ...reporterFlags, ...compiledTestFiles.map(file => host.restricted ? './' + path.relative(compiledDir, file) : file)],
            {
                cwd: compiledDir,
                env: {
                    ...host.environment(),
                    ELECTRON_RUN_AS_NODE: "1",
                    NODE_PATH: nodeModulesPath,
                },
                stdio: ["ignore", "pipe", "pipe"],
                detached: process.platform !== "win32",
            }
        );

        // The in-process Node test timer cannot interrupt a synchronous loop.
        // Enforce the host's limit from the parent and discard partial rows.
        let timedOut = false;
        let cancelled = false;
        const killChild = () => {
            if (child.exitCode !== null || child.signalCode !== null) return;
            if (!child.pid) {
                child.once('spawn', () => {
                    if (child.exitCode === null && child.signalCode === null) killChild();
                });
                return;
            }
            if (process.platform === 'win32') child.kill('SIGKILL');
            else {
                try { process.kill(-child.pid, 'SIGKILL'); }
                catch { child.kill('SIGKILL'); }
            }
        };
        const onAbort = () => {
            cancelled = true;
            killChild();
        };
        let watchdog;
        const cleanup = () => {
            clearTimeout(watchdog);
            signal?.removeEventListener('abort', onAbort);
        };
        if (Number.isSafeInteger(timeoutMs) && timeoutMs > 0) {
            watchdog = setTimeout(() => {
                if (child.exitCode !== null || child.signalCode !== null || child.killed) return;
                timedOut = true;
                killChild();
            }, timeoutMs);
        }
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, {once: true});
        let stdout = "";
        let stderr = "";

        const limit = 2 * 1024 * 1024;
        let received = 0;
        let exceeded = false;
        function capture(chunk, stream) {
            if (exceeded) return;
            received += chunk.length;
            if (received > limit) {
                exceeded = true;
                killChild();
                return;
            }
            if (stream === 'stdout') stdout += chunk.toString();
            else stderr += chunk.toString();
        }
        child.stdout.on("data", chunk => capture(chunk, 'stdout'));
        child.stderr.on("data", chunk => capture(chunk, 'stderr'));

        child.on("error", (error) => {
            cleanup();
            if (cancelled) {
                resolve({success:false,cancelled:true,results:[],output:''});
                return;
            }
            resolve({
                success: false,
                output: stderr || stdout,
                error: formatSpawnError(error),
            });
        });

        child.on("close", async (code) => {
            cleanup();
            if (cancelled || signal?.aborted) {
                resolve({success:false,cancelled:true,results:[],output:''});
                return;
            }
            if (timedOut) {
                resolve({success:false, timedOut:true, results:[], output:'',
                    error:'Workspace tests exceeded the execution limit of ' + timeoutMs + ' ms.'});
                return;
            }
            const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
            let results = [];
            if (exceeded) {
                resolve({success: false, results, output: '', error: 'Plugin test output exceeds 2 MiB.'});
                return;
            }
            let handle;
            try {
                const info = await fs.lstat(resultsPath);
                if (info.isFile() && info.nlink === 1 && info.size <= limit) {
                    handle = await fs.open(resultsPath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
                    const opened = await handle.stat();
                    if (opened.dev === info.dev && opened.ino === info.ino) {
                        const bytes = Buffer.alloc(info.size + 1);
                        const {bytesRead} = await handle.read(bytes);
                        if (bytesRead === info.size) {
                            results = bytes.toString('utf8', 0, bytesRead).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
                        }
                    }
                }
            }
            catch { /* Missing structured evidence cannot satisfy acceptance criteria. */ }
            finally { await handle?.close(); }
            resolve({
                results,
                success: code === 0 && (!host.restricted || results.length > 0),
                output,
                error: code === 0 ? null : `Plugin tests failed with exit code ${code}.`,
            });
        });
    });
}

export async function runWorkspaceTests(latestContent, {timeoutMs, publicStrings, signal} = {}, host) {
    const files = collectPluginWorkspaceFiles(latestContent);
    const testFiles = files.map((file) => file.path).filter(isPluginTestFile);

    if (testFiles.length === 0) {
        return {
            success: true,
            testFiles: [],
            output: formatNoPluginTestsMessage(),
            skipped: true,
        };
    }

    const tempRoot = await fs.realpath(await fs.mkdtemp(path.join(host.temp(), "fdo-plugin-tests-")));
    const workspaceDir = path.join(tempRoot, "workspace");
    const compiledDir = path.join(tempRoot, "compiled");

    try {
        await materializeWorkspace(workspaceDir, files);
        const {compiledTestFiles, nodeModulesPath} = await transpilePluginTests(workspaceDir, compiledDir, testFiles, Object.fromEntries(files.map(file => [file.path, file.content])), host);
        await copyWorkspaceRuntimeFiles(workspaceDir, compiledDir, files, testFiles, compiledTestFiles);
        // Native import() ignores NODE_PATH even inside a CommonJS test bundle.
        // Link just the installed SDK above the writable compilation directory so
        // Node selects its public import/require exports using normal resolution.
        const sdkScope = path.join(tempRoot, 'node_modules', '@anikitenko');
        await fs.mkdir(sdkScope, {recursive: true});
        await fs.symlink(path.resolve(nodeModulesPath, '@anikitenko', 'fdo-sdk'),
            path.join(sdkScope, 'fdo-sdk'), process.platform === 'win32' ? 'junction' : 'dir');
        const result = await executeNodeTestFiles(compiledDir, compiledTestFiles, nodeModulesPath, timeoutMs, signal, host, publicStrings);
        // esbuild reports canonical paths even when Electron supplied a Windows
        // short temp path. macOS source maps may also repeat the /private alias.
        const normalize = value => process.platform === 'darwin'
            ? value.replace(/^(?:\/private)+\//, '/') : path.normalize(value);
        const sourceRoot = normalize(await fs.realpath(workspaceDir));
        const results = (result.results || []).map(item => {
            const index = compiledTestFiles.indexOf(item.file);
            if (index >= 0) return {...item, file: testFiles[index]};
            if (!item.file) return item;
            const relative = path.relative(sourceRoot, normalize(item.file));
            if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return item;
            return {...item, file: '/' + relative.split(path.sep).join('/')};
        });
        return {
            ...result,
            results,
            skipped: false,
            testFiles,
        };
    } finally {
        await fs.rm(tempRoot, {recursive: true, force: true});
    }
}
