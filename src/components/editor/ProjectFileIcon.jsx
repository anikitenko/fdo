import React from 'react';
import {getIconForFile} from './utils/fileIcons';

// The offline gallery supplies embedded assets instead of the Electron protocol.
export const FileIconSource = React.createContext(name => 'static://assets/icons/files/' + name);

// The caller supplies the readable filename alongside this decorative image.
export function ProjectFileIcon({path, size = 16}) {
    const source = React.useContext(FileIconSource);
    return <img src={source(getIconForFile(path))}
        width={size} height={size} alt=""/>;
}
