import React from "react";
import {Button, InputGroup} from "@blueprintjs/core";
import PropTypes from "prop-types";

export default function PluginNameFilter({value, onChange}) {
    return <InputGroup
        size="small"
        leftIcon="search"
        aria-label="Filter plugins by name"
        placeholder="Filter plugins..."
        autoComplete="off"
        value={value}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
            if (event.key === "Escape" && value) {
                event.preventDefault();
                event.stopPropagation();
                onChange("");
            }
        }}
        rightElement={value ? <Button
            variant="minimal"
            size="small"
            icon="cross"
            aria-label="Clear plugin filter"
            onMouseDown={event => event.preventDefault()}
            onClick={() => onChange("")}
        /> : undefined}
    />;
}

PluginNameFilter.propTypes = {
    value: PropTypes.string.isRequired,
    onChange: PropTypes.func.isRequired,
};
