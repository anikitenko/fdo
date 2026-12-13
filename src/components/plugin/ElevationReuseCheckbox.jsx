import React, {useId} from "react";
import {Button, Checkbox} from "@blueprintjs/core";

export default function ElevationReuseCheckbox({blocked, checked, onChange, shared = false}) {
    const helpId = useId();
    return <>
        <Checkbox
            checked={!blocked && checked}
            disabled={Boolean(blocked)}
            aria-describedby={helpId}
            label="Reuse administrator approval for this connection"
            onChange={event => onChange(event.target.checked)}
        />
        <div id={helpId} className="bp6-text-small" role="status">
            {blocked || <>
                {shared && "Each plugin must declare and receive the reuse permission and use the SDK 1.12.0+ operation API. "}
                Expect one administrator prompt per connection for the approved plan. Approval ends after cleanup. No password is saved.
            </>}
            {blocked && checked && <div>
                This scope has a saved preference for reuse.
                <Button size="small" variant="minimal" onClick={() => onChange(false)}>Clear preference</Button>
            </div>}
        </div>
    </>;
}
