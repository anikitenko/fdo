import React from 'react';
import {getIconForFile} from './utils/fileIcons';

// The caller supplies the readable filename alongside this decorative image.
export function ProjectFileIcon({path, size = 16}) {
    return <img src={'static://assets/icons/files/' + getIconForFile(path)}
        width={size} height={size} alt=""/>;
}
