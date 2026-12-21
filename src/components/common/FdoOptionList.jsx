import React, {useLayoutEffect, useRef} from 'react';
import * as styles from './FdoOptionList.module.css';

export const fdoOptionId = (id, index) => `${id}-option-${index}`;

// The input keeps DOM focus and points aria-activedescendant to the selected
// option. Each host owns its keyboard bindings, including the key to insert.
export function FdoOptionList({id, label, items, selectedIndex, onSelect, renderOption, getLabel,
    getKey = (item, index) => item.id ?? index, className = '', compact = false}) {
    const active = useRef(null);
    const activeKey = items[selectedIndex] != null ? getKey(items[selectedIndex], selectedIndex) : null;
    useLayoutEffect(() => {
        active.current?.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
    }, [selectedIndex, activeKey]);
    return <div role="listbox" id={id} data-compact={compact || undefined} aria-label={label} className={`${styles.list} ${className}`}>
        {items.map((item, index) => <button type="button" key={getKey(item, index)} tabIndex={-1}
            ref={index === selectedIndex ? active : null}
            role="option" id={fdoOptionId(id, index)} aria-selected={index === selectedIndex}
            aria-label={getLabel?.(item, index)} onMouseDown={event => event.preventDefault()}
            onClick={() => onSelect(item, index)}>
            {renderOption(item, index)}
        </button>)}
    </div>;
}
