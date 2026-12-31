'use strict';

// html-webpack-plugin 5 requires a CommonJS module with an async minify().
// HTML Minifier combines the two type-removal switches in Webpack's defaults.
exports.minify = async (html, options = {}) => {
    const {removeScriptTypeAttributes, removeStyleLinkTypeAttributes, ...settings} = options;
    if (removeScriptTypeAttributes && removeStyleLinkTypeAttributes) settings.removeDefaultTypeAttributes = true;
    const {minify} = await import('html-minifier');
    return minify(html, settings);
};
