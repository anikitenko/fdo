const path = require('node:path');
const {optimize} = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

// Keep the local reference usable as a single offline file, including icons.
const inlineGallery = {
    apply(compiler) {
        compiler.hooks.compilation.tap('InlineGallery', compilation => {
            HtmlWebpackPlugin.getHooks(compilation).beforeEmit.tap('InlineGallery', data => {
                const script = compilation.getAsset('gallery.js').source.source().toString();
                data.html = data.html.replace('</body>', () =>
                    '<script>' + script.replace(/<\/script/gi, '<\\/script') + '</script></body>');
                return data;
            });
        });
    },
};

// Separate entry. No gallery state or example data ships with Electron.
module.exports = {
    entry: path.join(__dirname, 'Gallery.jsx'),
    output: {path: path.resolve(__dirname, '../../test-results-design/gallery'), filename: 'gallery.js', publicPath: ''},
    resolve: {extensions: ['.js', '.jsx', '.json']},
    module: {rules: [
        {test: /\.jsx?$/, exclude: /node_modules/, loader: 'babel-loader',
            options: {presets: [['@babel/preset-react', {runtime:'automatic', development:false}]]}},
        {test: /\.css$/, use: ['style-loader', {loader:'css-loader', options:{modules:{auto:true}}}]},
        {test: /\.(woff2?|ttf|eot|svg|png)$/, type:'asset/inline'},
    ]},
    plugins: [new optimize.LimitChunkCountPlugin({maxChunks: 1}), inlineGallery,
        new HtmlWebpackPlugin({inject:false, title: 'FDO · Component gallery', templateContent:
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>FDO · Component gallery</title>' +
        '<meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="gallery"></main></body></html>'})],
    performance: false,
    optimization: {minimize:false},
};
