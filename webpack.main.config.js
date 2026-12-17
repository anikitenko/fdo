const CopyWebpackPlugin = require("copy-webpack-plugin");
const webpack = require("webpack");
const path = require("path");
const fs = require("node:fs");
const {WebpackDependencyInventory} = require('./scripts/legal/webpack-inventory.cjs');
module.exports = {
    /**
     * This is the main entry point for your application, it's the first file
     * that runs in the main process.
     */
    entry: './src/bootstrap_main.js',
    target: 'electron-main',
    output: {
        path: path.resolve(__dirname, 'dist/main'),
        filename: 'index.js',
        // Old builds copied Codex here. Preserve artifacts produced by the other compilers.
        clean: {keep: name => name !== "feedbackOverviewWorker.cjs" && !/^node_modules\/@openai(?:\/|$)/.test(name)},
    },
    // Put your normal webpack config below here
    module: {
        rules: [
            {
                // We're specifying native_modules in the test because the asset relocator loader generates a
                // "fake" .node file which is really a cjs file.
                test: /native_modules[/\\].+\.node$/,
                use: 'node-loader',
            },
            {
                test: /[/\\]node_modules[/\\].+\.(m?js|node)$/,
                parser: {amd: false},
                use: {
                    loader: '@vercel/webpack-asset-relocator-loader',
                    options: {
                        outputAssetBase: 'native_modules',
                    },
                },
            },
        ],
    },
    externals: {
        "playwright-core": "commonjs playwright-core",
        ssh2: 'commonjs ssh2',
        typescript: "commonjs typescript",
        "registry-typescript": "commonjs registry-typescript",
        esbuild: "commonjs esbuild",
        "@anikitenko/fdo-sdk": "commonjs @anikitenko/fdo-sdk",
    },
    optimization: {
        minimize: false, // Main process doesn't need minification (adds startup overhead)
        moduleIds: 'deterministic',
    },
    node: {
        global: true,
        __dirname: false,
        __filename: false,
    },
    plugins: [
        new WebpackDependencyInventory('main'),
        {
            apply(compiler) {
                compiler.hooks.thisCompilation.tap('StandaloneWebExport', compilation => {
                    compilation.hooks.processAssets.tapPromise({name:'StandaloneWebExport',stage:compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL},async()=>{
                        const catalog = require('./services/plugin-mcp/references.json');
                        const referenceText = {};
                        for (const [, , relative] of catalog) {
                            const file = path.resolve(__dirname, relative);
                            compilation.fileDependencies.add(file);
                            referenceText[relative] = fs.readFileSync(file, 'utf8');
                        }
                        const mcp = await require('esbuild').build({
                            entryPoints: [path.resolve(__dirname, 'services/plugin-mcp/runtime.mts')],
                            platform: 'node', target: 'node24', format: 'cjs', bundle: true, write: false, metafile: true,
                        });
                        compilation.mcpBundledInputs = Object.keys(mcp.metafile.inputs).map(input => path.resolve(__dirname, input));
                        for (const file of compilation.mcpBundledInputs) compilation.fileDependencies.add(file);
                        compilation.emitAsset('pluginMcp.cjs', new compiler.webpack.sources.RawSource(Buffer.from(mcp.outputFiles[0].contents)));
                        compilation.emitAsset('pluginMcpResources.json', new compiler.webpack.sources.RawSource(JSON.stringify({
                            references: referenceText, versions: {cli: require('./package.json').version, sdk: require('@anikitenko/fdo-sdk/package.json').version},
                        })));
                        const builderPath=require.resolve('./scripts/build-web-export-assets.cjs');
                        delete require.cache[builderPath];
                        const builder=require(builderPath);
                        const source=await builder.buildWebExportAssets(__dirname);
                        compilation.emitAsset('export-runtime/view.js',new compiler.webpack.sources.RawSource(Buffer.from(source)));
                        compilation.emitAsset('export-runtime/dependencies.json',new compiler.webpack.sources.RawSource(JSON.stringify(builder.webExportDependencyInventory(),null,2)+'\n'));
                        compilation.emitAsset('export-runtime/runtime-sources.json',new compiler.webpack.sources.RawSource(JSON.stringify(builder.webExportRuntimeSources(__dirname))));
                    });
                });
            },
        },
        {
            apply(compiler) {
                compiler.hooks.afterEmit.tap('BundledExecutablePermissions', () => {
                    const output = compiler.options.output.path;
                    const binary = path.join(output, 'node_modules/@typescript', `typescript-${process.platform}-${process.arch}`, 'lib/tsc');
                    if (process.platform !== 'win32' && fs.existsSync(binary)) fs.chmodSync(binary, 0o755);
                    require('./scripts/remove-bundled-gcm.cjs').removeBundledGcm(path.join(output, 'git'), process.platform, process.arch);
                    require('./scripts/fix-bundled-binary-permissions.js').fixGitPermissions(output);
                });
            },
        },
        // Google Gen AI includes ws for its optional Live API. Use ws's own
        // JavaScript fallbacks instead of packaging optional native addons.
        new webpack.IgnorePlugin({resourceRegExp: /^(bufferutil|utf-8-validate)$/, contextRegExp: /node_modules[/\\]ws[/\\]/}),
        new CopyWebpackPlugin({
            patterns: [
                {from:path.resolve(__dirname,'node_modules/dugite/git'),to:'git'},
                ...['ssh2', 'asn1', 'safer-buffer', 'bcrypt-pbkdf', 'tweetnacl'].map(name => ({
                    from: path.resolve(__dirname, 'node_modules', name), to: 'node_modules/' + name,
                    globOptions: {ignore: ['**/test/**', '**/test.js', '**/build/**', '**/*.node']},
                })),
                {from: 'src/utils/hostServices/gitSshHelper.cjs', to: 'gitSshHelper.cjs'},
                {from: 'src/utils/persistence/notificationWorker.cjs', to: 'notificationWorker.cjs'},
                {from: 'src/utils/persistence/notificationDatabase.cjs', to: 'notificationDatabase.cjs'},
                {from: 'src/utils/persistence/observabilityWorker.cjs', to: 'observabilityWorker.cjs'},
                {from: 'src/utils/persistence/observabilityDatabase.cjs', to: 'observabilityDatabase.cjs'},
                ...['codingMemoryWorker.cjs', 'codingMemoryDatabase.cjs', 'codingMemoryLimits.cjs'].map(file => ({
                    from: 'src/utils/persistence/' + file, to: file,
                })),
                {from: 'src/utils/persistence/chatWorker.cjs', to: 'chatWorker.cjs'},
                {from: 'src/utils/persistence/chatDatabase.cjs', to: 'chatDatabase.cjs'},
                ...['zod'].map(name => ({
                    from: path.resolve(__dirname, 'node_modules', name), to: 'node_modules/' + name,
                })),
                ...['playwright-core', 'typescript', 'registry-typescript', '@typescript', '@types/node', 'undici-types'].map(name => ({
                    from: path.resolve(__dirname, 'node_modules', name), to: 'node_modules/' + name,
                })),
                {
                    from: path.resolve(__dirname, "node_modules/esbuild"),
                    to: "node_modules/esbuild",
                },
                {
                    from: path.resolve(__dirname, "node_modules/@esbuild"),
                    to: "node_modules/@esbuild",
                },
                {
                    from: path.resolve(__dirname, "node_modules/@anikitenko/fdo-sdk"),
                    to: "node_modules/@anikitenko/fdo-sdk",
                    globOptions: {
                        ignore: ["node_modules/@anikitenko/fdo-sdk/node_modules/**"] // Exclude only nested node_modules
                    }
                },
                {
                    from: path.resolve(__dirname, "src/workers/codexAuthWorker.js"),
                    to: "workers/codexAuthWorker.js",
                },
                {
                    from: path.resolve(__dirname, "src/workers/geminiAuthWorker.js"),
                    to: "workers/geminiAuthWorker.js",
                },
            ],
        }),
        new webpack.IgnorePlugin({
            resourceRegExp: /^@img\/sharp-libvips-dev/,
        }),
        new webpack.IgnorePlugin({
            resourceRegExp: /^@img\/sharp-wasm32/,
        }),
    ],
};
