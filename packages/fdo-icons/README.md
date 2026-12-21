# @anikitenko/fdo-icons

A small standalone icon set for developer tools. The package includes 117 file types, a generic file, eight folders in open and closed states, and 26 interface actions. The core has no runtime dependencies. React is optional.

## Use in an editor

Install with `npm install @anikitenko/fdo-icons` once published, or install the local archive with `npm install ./anikitenko-fdo-icons-0.1.0.tgz`.

```js
import {getIconForFile, getIconForFolder, getIconForOpenFolder} from '@anikitenko/fdo-icons';

getIconForFile('src/total.test.ts'); // file_test.svg
getIconForFile('src/total.ts');      // file_ts.svg
getIconForFolder('src');             // folder_src.svg
getIconForOpenFolder('src');         // folder_src_opened.svg
```

The functions return asset names. They never inspect the filesystem. Paths can use either separator. Exact filenames and compound extensions take priority. Unknown input uses a generic icon.

For dynamic lookups, copy `node_modules/@anikitenko/fdo-icons/svg/` to the public assets directory of your site. Use an empty alt attribute when the filename is already visible.

```js
const image = document.createElement('img');
image.width = image.height = 20;
image.src = '/icons/' + getIconForFile('report.csv');
image.alt = '';
```

Bundlers that handle SVG imports can also import a single asset from `@anikitenko/fdo-icons/svg/file_ts.svg`. The catalog is available at `@anikitenko/fdo-icons/catalog.json`. Action SVGs inherit `currentColor` when inlined.

## Visual behavior

Use 20 px by default or 16 px in compact trees. A split panel and floating violet diamond separate JSX and TSX from the open shapes of JS and TS, brackets mark declarations and a flask marks tests. A sloping front edge means a folder is open. File colors follow the host's light or dark color scheme in supporting browsers. Use `color-scheme: dark` on a fixed dark tree or `color-scheme: light` on a fixed light tree. For inline SVGs set the SVG's color scheme to inherit from its parent. Static SVG readers use the fallback palette.

## Optional React controls

With React 18 or later installed, use the React entry point for actions. Supply a label on the button. A standalone icon with its own `label` is exposed as an image.

```jsx
import {FdoIcon} from '@anikitenko/fdo-icons/react';

export function NewFileButton({onClick}) {
  return <button type="button" aria-label="New file" onClick={onClick}>
    <FdoIcon name="newFile" size={18} />
  </button>;
}
```

Action names are `conversationReset`, `file`, `newFile`, `newFolder`, `rename`, `move`, `duplicate`, `copyPath`, `removeFile`, `undo`, `redo`, `cut`, `copy`, `paste`, `selectAll`, `replace`, `format`, `quickFix`, `definition`, `commands`, `openFile`, `diff`, `search`, `filter`, `collapse` and `branch`. TypeScript declarations are included. TypeScript users of the React entry point also need their React types.

## Build from source

Run `npm run build` in the package directory to generate the SVGs, `npm test` to check the catalog and `npm pack` to create an archive. Run `npm run gallery` to generate a searchable local preview. The build uses only Node.js. No credentials, network calls or external icon sets are needed.

## License

MIT. Keep the copyright and permission notice in [LICENSE](LICENSE) with redistributed copies or substantial portions. The SVGs use FDO geometry, including the letterforms. No external icon files or font binaries are bundled.
