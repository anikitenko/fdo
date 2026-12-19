import React, {createContext, useContext, useId, useState} from 'react';

export const AssistantDetached = createContext(false);

// Moving a portal changes ownerDocument but preserves the original window's
// HTMLElement prototype. Monaco mistakes a field created in the companion for
// a Window on focus after docking. Recreate just that native control once,
// keeping the controlled value, task and request in their mounted parents.
export function AssistantInput({as: Control = 'input', ...props}) {
    const detached = useContext(AssistantDetached);
    const [foreign, setForeign] = useState(detached);
    const id = useId();
    if (foreign && !detached) setForeign(false);
    return <Control key={foreign ? 'companion' : 'editor'} data-assistant-input={id} {...props}/>;
}
