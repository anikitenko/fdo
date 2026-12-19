import React from 'react';
import {FdoStatusBadge} from './FdoControls';

// Task headers, Live activity and other task surfaces use the same vocabulary.
export function statusTone(status) {
    switch (status) {
        case 'Running':
        case 'Ready for review': return 'active';
        case 'Approval needed': return 'warning';
        case 'Completed':
        case 'Finished': return 'success';
        case 'Unfinished':
        case 'Repair needed': return 'warning';
        case 'Needs attention':
        case 'Failed': return 'danger';
        default: return 'neutral';
    }
}

export function FdoTaskStatus({status, icon, className}) {
    return <FdoStatusBadge tone={statusTone(status)} icon={icon} className={className}>{status}</FdoStatusBadge>;
}
