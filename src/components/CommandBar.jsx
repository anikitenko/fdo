import {MenuDivider, MenuItem, Menu, NonIdealState, KeyComboTag} from "@blueprintjs/core";
import React, {useEffect, useMemo, useRef, useState} from "react";
import {Omnibar} from "@blueprintjs/select";
import PropTypes from "prop-types";

import * as styles from './css/CommandBar.module.css'
import {debounce} from "lodash";
import classNames from "classnames";

function highlightText(text, query) {
    if (!query) {
        return text;
    }

    const normalizedText = text.toLowerCase();
    const normalizedQuery = query.toLowerCase();

    const parts = [];

    let lastIndex = 0;
    let matchIndex = normalizedText.indexOf(normalizedQuery);

    while (matchIndex !== -1) {
        if (matchIndex > lastIndex) {
            parts.push(text.substring(lastIndex, matchIndex));
        }

        parts.push(
            <strong key={matchIndex} style={{ fontWeight: 600 }}>
                {text.substring(matchIndex, matchIndex + query.length)}
            </strong>
        );

        lastIndex = matchIndex + query.length;
        matchIndex = normalizedText.indexOf(normalizedQuery, lastIndex);
    }

    if (lastIndex < text.length) {
        parts.push(text.substring(lastIndex));
    }

    return <>{parts}</>;
}

const renderAction = (action, { handleClick, modifiers, query }) => {
    const highlightedTitle = highlightText(action.name, query);
    const highlightedSubtitle = action.subtitle ? highlightText(action.subtitle, query) : null;

    return (
        <MenuItem
            key={action.id}
            text={
                <div style={{ display: "flex", flexDirection: "column" }}>
                    <div>{highlightedTitle}</div>
                    {highlightedSubtitle && (
                        <div style={{ fontSize: "12px", opacity: 0.7, marginTop: "2px" }}>
                            {highlightedSubtitle}
                        </div>
                    )}
                </div>
            }
            labelElement={
                action.shortcut ? <KeyComboTag combo={action.shortcut} /> : undefined
            }
            icon={action.icon}
            active={modifiers.active}
            disabled={action.disabled}
            onClick={handleClick}
        />
    );
};

const SECTION_PRIORITY = {
    "pinned plugin actions": -1,
    "installed plugins": 0,
    "active plugin actions": 1,
    "other": 99,
};

function normalizeSectionName(section) {
    return String(section || "Other").trim().toLowerCase();
}

function groupActionsBySection(actions) {
    const grouped = actions.reduce((acc, action) => {
        const section = action.section || "Other";
        if (!acc[section]) {
            acc[section] = {
                items: [],
                priorityKey: action.sectionPriorityKey || section,
            };
        }
        acc[section].items.push(action);
        return acc;
    }, Object.create(null));

    // Sort actions inside each section alphabetically by name
    Object.keys(grouped).forEach(section => {
        grouped[section].items.sort((a, b) => (a.pinOrder ?? Infinity) - (b.pinOrder ?? Infinity) || a.name.localeCompare(b.name));
    });

    return grouped;
}

function orderActions(actions = []) {
    return [...actions].sort((actionA, actionB) => {
        const sectionA = actionA.section || "Other";
        const sectionB = actionB.section || "Other";
        const priorityA = SECTION_PRIORITY[normalizeSectionName(actionA.sectionPriorityKey || sectionA)] ?? Infinity;
        const priorityB = SECTION_PRIORITY[normalizeSectionName(actionB.sectionPriorityKey || sectionB)] ?? Infinity;

        if (priorityA !== priorityB) {
            return priorityA - priorityB;
        }

        const sectionComparison = sectionA.localeCompare(sectionB);
        if (sectionComparison !== 0) {
            return sectionComparison;
        }

        return (actionA.pinOrder ?? Infinity) - (actionB.pinOrder ?? Infinity) || actionA.name.localeCompare(actionB.name);
    });
}

function matchesAction(query, action) {
    const normalizedQuery = query.toLowerCase();
    const keywords = Array.isArray(action.keywords) ? action.keywords : [action.keywords, action.subtitle, action.section].filter(Boolean);

    return action.name.toLowerCase().includes(normalizedQuery) ||
        keywords.some(keyword => String(keyword).toLowerCase().includes(normalizedQuery));
}

function itemListRenderer({filteredItems, renderItem}) {
    if (filteredItems.length === 0) {
        return (
            <div style={{ padding: "20px" }}>
                <NonIdealState
                    icon="search"
                    title="No commands found"
                    description="Try typing different keywords."
                    layout="vertical"
                />
            </div>
        );
    }

    const grouped = groupActionsBySection(filteredItems);

    return (
        <Menu>
            {Object.entries(grouped)
                .sort(([, groupA], [, groupB]) => {
                    const priorityA = SECTION_PRIORITY[normalizeSectionName(groupA.priorityKey)] ?? Infinity;
                    const priorityB = SECTION_PRIORITY[normalizeSectionName(groupB.priorityKey)] ?? Infinity;
                    if (priorityA !== priorityB) {
                        return priorityA - priorityB;
                    }
                    return String(groupA.priorityKey || "").localeCompare(String(groupB.priorityKey || ""));
                })
                .map(([section, group]) => (
                    <React.Fragment key={section}>
                        <MenuDivider title={section} />
                        {group.items.map((action, index) => renderItem(action, index))}
                    </React.Fragment>
                ))}
        </Menu>
    );
}

function renderGroupedInitialContent(actions, onSelect) {
    const grouped = groupActionsBySection(actions);

    return (
        <Menu>
            {Object.entries(grouped)
                .sort(([, groupA], [, groupB]) => {
                    const priorityA = SECTION_PRIORITY[normalizeSectionName(groupA.priorityKey)] ?? Infinity;
                    const priorityB = SECTION_PRIORITY[normalizeSectionName(groupB.priorityKey)] ?? Infinity;

                    if (priorityA !== priorityB) {
                        return priorityA - priorityB;
                    }
                    return String(groupA.priorityKey || "").localeCompare(String(groupB.priorityKey || ""));
                })
                .map(([section, group]) => (
                    <React.Fragment key={section}>
                        <MenuDivider title={section} />
                        {group.items.map(action => (
                            <MenuItem
                                key={action.id}
                                text={action.name}
                                label={action.subtitle}
                                icon={action.icon}
                                disabled={action.disabled}
                                onClick={() => onSelect(action)}
                            />
                        ))}
                    </React.Fragment>
                ))}
        </Menu>
    );
}

export const CommandBar = ({show, actions, setShow}) => {
    const [query, setQuery] = useState("");

    const pendingAction = useRef(null);
    const selectAction = action => {
        if (action.disabled) return;
        // Wait for the omnibar to restore focus before opening another popover.
        if (action.performAfterClose) pendingAction.current = action;
        else action.perform();
        setShow(false);
    };
    const onClosed = () => {
        const action = pendingAction.current;
        pendingAction.current = null;
        action?.perform();
    };

    const debouncedSetQuery = useMemo(() => debounce(setQuery, 150), [setQuery]);
    const orderedActions = useMemo(() => orderActions(actions), [actions]);
    useEffect(() => {
        if (!show) { debouncedSetQuery.cancel(); setQuery(''); }
    }, [show, debouncedSetQuery]);

    useEffect(() => {
        return () => {
            debouncedSetQuery.cancel();
        };
    }, [debouncedSetQuery]);

    return (
        <Omnibar
            className={classNames(styles["commandBarOmnibar"], "bp6-dark")}
            isOpen={show}
            items={orderedActions}
            itemRenderer={renderAction}
            itemPredicate={matchesAction}
            itemsEqual="id"
            itemDisabled={item => !!item.disabled}
            itemListRenderer={itemListRenderer}
            onItemSelect={selectAction}
            overlayProps={{onClosed}}
            onClose={() => setShow(false)}
            resetOnSelect
            resetOnClose
            initialContent={renderGroupedInitialContent(orderedActions, selectAction)}
            inputProps={{
                leftIcon: "search",
                placeholder: "Search commands...",
            }}
            query={query}
            onQueryChange={debouncedSetQuery}
        />
    );
}
CommandBar.propTypes = {
    show: PropTypes.bool,
    actions: PropTypes.array,
    setShow: PropTypes.func
}
