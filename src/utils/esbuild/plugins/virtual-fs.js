import path from "node:path";
import fs from "node:fs";
import {compileCssStyleModule} from './cssStyleModule';
import {normalizeVirtualWorkspaceContent} from '../../plugins/virtualWorkspacePaths';

export function EsbuildVirtualFsPlugin(latestContent, {hostModules = true} = {}) {
    latestContent = normalizeVirtualWorkspaceContent(latestContent);
    const hasFile = filePath => Object.hasOwn(latestContent, filePath);
    const normalizeVirtualPath = (targetPath = "", {preserveRelative = false} = {}) => {
        const normalized = String(targetPath || "")
            .replace(/^virtual:/, "")
            .replace(/\\/g, "/")
            .replace(/\/+/g, "/");

        if (!normalized) {
            return normalized;
        }

        if (preserveRelative && (normalized.startsWith("./") || normalized.startsWith("../"))) {
            return normalized;
        }

        return normalized.startsWith("/") ? normalized : `/${normalized}`;
    };

    return {
        name: "virtual-fs",
        setup(build) {
            const NATIVE_MODULES = new Set(require("module").builtinModules);
            const NATIVE_MODULES_NO_PREFIX = new Set(
                [...NATIVE_MODULES].map((moduleName) => String(moduleName || "").replace(/^node:/, ""))
            );
            const CONFIGURED_EXTERNALS = Array.isArray(build?.initialOptions?.external)
                ? build.initialOptions.external.filter((entry) => typeof entry === "string")
                : [];
            const isNativeModule = (moduleName = "") => {
                const normalized = String(moduleName || "");
                if (!normalized) return false;
                const withoutPrefix = normalized.replace(/^node:/, "");
                return normalized.startsWith("node:")
                    || NATIVE_MODULES.has(normalized)
                    || NATIVE_MODULES_NO_PREFIX.has(withoutPrefix);
            };
            const isConfiguredExternal = (moduleName = "") => {
                const normalized = String(moduleName || "");
                if (!normalized) return false;
                return CONFIGURED_EXTERNALS.some((externalEntry) => {
                    if (externalEntry === normalized) return true;
                    if (externalEntry.endsWith("/*")) {
                        return normalized.startsWith(externalEntry.slice(0, -1));
                    }
                    if (!externalEntry.startsWith(".") && !externalEntry.startsWith("/")) {
                        return normalized.startsWith(`${externalEntry}/`);
                    }
                    return false;
                });
            };

            build.onResolve({filter: /^[^.\/]/}, (args) => {
                // Handle native modules
                if (isNativeModule(args.path)) {
                    return {external: true};
                }
                // Preserve esbuild externals declared by the caller (e.g. SDK runtime package).
                if (isConfiguredExternal(args.path)) {
                    return {external: true};
                }
                if (
                    args.path.startsWith("electron") ||
                    args.path.startsWith("crypto") ||
                    args.path.startsWith("react")
                ) {
                    return {external: true}; // Let Node.js resolve them
                }

                // Check if it's a node module
                let moduleBase = `/node_modules/${args.path}`;
                let packageJsonPath = `${moduleBase}/package.json`;

                if (hasFile(packageJsonPath)) {
                    const packageJson = JSON.parse(latestContent[packageJsonPath]);
                    let entryFile = packageJson.module || packageJson.main || "index.js";

                    // Ensure the resolved file exists
                    if (!hasFile(`${moduleBase}/${entryFile}`)) {
                        entryFile = "index.js"; // Fallback
                    }

                    return {path: `${moduleBase}/${entryFile}`, namespace: "virtual"};
                } else {
                    if (!hostModules) return {errors: [{text: `Unsupported workspace dependency: ${args.path}`}]};
                    const mainNodeModules = process.env.NODE_MODULES || process.env.NODE_PATH;
                    moduleBase = path.join(mainNodeModules, args.path);
                    packageJsonPath = `${moduleBase}/package.json`;
                    if (fs.existsSync(packageJsonPath)) {
                        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
                        let entryFile = packageJson.module || packageJson.main || "index.js";
                        if (!fs.existsSync(`${moduleBase}/${entryFile}`)) {
                            entryFile = "index.js"; // Fallback
                        }
                        return {path: `${moduleBase}/${entryFile}`};
                    } else {
                        return {errors: [{text: `Could not resolve module on filesystem (no package.json) at ${args.path}`}]};
                    }
                }
            });

            const resolveFile = (basePath, importerPath) => {
                let normalizedBasePath = normalizeVirtualPath(basePath, {preserveRelative: true});
                const normalizedImporterPath = normalizeVirtualPath(importerPath);

                // Normalize relative paths based on the importer
                if (normalizedBasePath.startsWith("./") || normalizedBasePath.startsWith("../")) {
                    if (normalizedImporterPath) {
                        const importerDir = path.posix.dirname(normalizedImporterPath);
                        normalizedBasePath = path.posix.join(importerDir, normalizedBasePath);
                    }
                }

                normalizedBasePath = normalizeVirtualPath(normalizedBasePath);

                // Possible file resolutions
                // TypeScript's NodeNext convention writes './module.js' for a
                // './module.ts' source: when the literal path is absent, swap
                // the written extension onto its TypeScript counterpart
                // (esbuild's native resolver does the same) before failing.
                const substitutionBases = /\.(?:[cm]?js|jsx)$/i.test(normalizedBasePath)
                    ? normalizedBasePath.replace(/\.[cm]?jsx?$|\.jsx$/i, "")
                    : null;
                const possibleFiles = [
                    normalizedBasePath,
                    `${normalizedBasePath}.js`,
                    `${normalizedBasePath}.jsx`,
                    `${normalizedBasePath}.mjs`,
                    `${normalizedBasePath}.cjs`,
                    `${normalizedBasePath}.ts`,
                    `${normalizedBasePath}.tsx`,
                    `${normalizedBasePath}.mts`,
                    `${normalizedBasePath}.cts`,
                    ...(substitutionBases
                        ? [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"]
                            .map(ext => `${substitutionBases}${ext}`)
                        : []),
                    `${normalizedBasePath}/index.js`,
                    `${normalizedBasePath}/index.jsx`,
                    `${normalizedBasePath}/index.mjs`,
                    `${normalizedBasePath}/index.cjs`,
                    `${normalizedBasePath}/index.ts`,
                    `${normalizedBasePath}/index.tsx`,
                    `${normalizedBasePath}/index.mts`,
                    `${normalizedBasePath}/index.cts`,
                ];
                return possibleFiles.find(hasFile) || null;
            };

            build.onResolve({filter: /^(\.\/|\.\.|\/)/}, (args) => {
                const resolvedPath = resolveFile(args.path, args.importer);
                if (resolvedPath) {
                    return {path: resolvedPath, namespace: "virtual"};
                }

                // If not found in current location, try as local file
                const absoluteResolvedPath = resolveFile(`/${args.path}`, args.importer);
                if (absoluteResolvedPath) {
                    return {path: absoluteResolvedPath, namespace: "virtual"};
                }

                return {errors: [{text: `File not found: ${args.path}`}]};
            });
            build.onLoad({filter: /\.(js|cjs|mjs|jsx)$/}, async (args) => {
                return {
                    contents: latestContent[args.path],
                    loader: "js",
                };
            });
            build.onLoad({filter: /\.(ts|mts|cts|tsx)$/}, async (args) => {
                return {
                    contents: latestContent[args.path],
                    loader: "ts",
                };
            });
            build.onLoad({filter: /\.json$/}, async (args) => {
                return {
                    contents: latestContent[args.path],
                    loader: "json",
                };
            });
            build.onLoad({filter: /\.css$/}, async (args) => {
                return {
                    contents: await compileCssStyleModule(latestContent, args.path),
                    loader: "js",
                };
            });
            build.onLoad({filter: /\.*$/}, async (args) => {
                return {
                    contents: latestContent[args.path],
                    loader: "text",
                };
            });
        },
    }
}
