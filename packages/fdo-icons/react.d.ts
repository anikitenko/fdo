import type {ReactElement} from 'react';

export type FdoIconName = 'conversationReset' | 'file' | 'newFile' | 'newFolder' | 'rename' | 'move' | 'duplicate' | 'copyPath' | 'removeFile' | 'search' | 'filter' | 'collapse' | 'branch';
export interface FdoIconProps {
    name: FdoIconName;
    size?: number;
    className?: string;
    label?: string;
}
export declare function FdoIcon(props: FdoIconProps): ReactElement | null;
