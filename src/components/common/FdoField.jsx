import React, {cloneElement, useId} from 'react';
import * as styles from './FdoSections.module.css';

// Supply a single labelable control. Keep help and source out of its name.
export function FdoField({label, source, description, error, children, className = ''}) {
    const uid = useId();
    const id = children.props.id || uid;
    const hint = [children.props['aria-describedby'], source && uid + '-source',
        description && uid + '-help', error && uid + '-error'].filter(Boolean).join(' ');
    return <div className={styles.field + ' ' + className}>
        <div className={styles.legend}>
            <label htmlFor={id}>{label}</label>
            {source && <small id={uid + '-source'}>{source}</small>}
        </div>
        {cloneElement(children, {id, 'aria-describedby': hint || undefined,
            'aria-invalid': error ? true : children.props['aria-invalid']})}
        {description && <small id={uid + '-help'}>{description}</small>}
        {error && <small id={uid + '-error'} role="alert">{error}</small>}
    </div>;
}
