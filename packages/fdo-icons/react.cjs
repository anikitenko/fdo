'use strict';
const {createElement} = require('react');
const paths = require('./paths.cjs');

function FdoIcon({name, size = 18, className, label}) {
    if (!Object.hasOwn(paths, name)) return null;
    return createElement('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', focusable: 'false',
        ...(label ? {role: 'img', 'aria-label': label} : {'aria-hidden': true}),
        'data-fdo-icon': name, className,
    }, createElement('path', {d: paths[name]}));
}
exports.FdoIcon = FdoIcon;
