import fs from 'node:fs';
import path from 'node:path';

// Mutate only a disposable copy of the installed package. Use the same
// compiler and supporting modules as the host without installing anything.
export function copyMemorySdk(directory) {
    const modules = path.join(directory, 'node_modules');
    const root = path.join(modules, '@anikitenko/fdo-sdk');
    fs.cpSync('node_modules/@anikitenko/fdo-sdk', root, {recursive: true, dereference: true});
    for (const name of ['typescript', '@typescript']) {
        fs.symlinkSync(fs.realpathSync('node_modules/' + name), path.join(modules, name), 'junction');
    }
    return {modules, dist: path.join(root, 'dist')};
}

// Keep the bytes identical while removing the SDK's ownership of the file.
export function escapeSdkFile(dist, relative) {
    const file = path.join(dist, relative);
    const outside = path.join(dist, '..', '..', path.basename(file));
    fs.renameSync(file, outside);
    fs.symlinkSync(outside, file);
}

// The outer wildcard reaches the original DOM twice, once through a
// conflicting barrel. Only an explicit named export can settle that conflict.
export function nestedWildcard(dist, mode) {
    const ui = path.join(dist, '@types/ui');
    fs.writeFileSync(path.join(ui, 'other.d.ts'), 'export declare class DOM {}');
    fs.writeFileSync(path.join(ui, 'conflict.d.ts'), "export * from '../DOM'; export * from './other';");
    const stars = ["export * from './conflict';", "export * from '../DOM';"];
    if (mode === 'B.2 reverse') stars.reverse();
    if (mode === 'B.2 override') stars.push("export {DOM} from '../DOM';");
    const index = path.join(ui, 'index.d.ts');
    fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace("export { DOM } from '../DOM';", stars.join('\n')));
}
