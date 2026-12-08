import React, {useLayoutEffect, useRef, useState} from "react";
import {Icon} from "@blueprintjs/core";
import * as styles from "./AiCodingActivity.module.css";

function activityKind(phase = "", message = "") {
    if (phase === "reasoning") return ["brain", "Thinking"];
    if (phase === "skill-load" || phase === "skill-read" || phase === "guide-review") return ["book", "Skill"];
    if (phase === "file-read" || phase === "file-context" || phase === "retrieval") return ["eye-open", "Reading"];
    if (phase === "mcp-configuration" || message.startsWith("MCP:")) return ["wrench", "Tool"];
    if (phase === "reference" || phase.startsWith("investigation-")) return ["search", "Research"];
    if (phase.includes("test") || phase.includes("validation")) return ["tick-circle", "Verification"];
    if (phase.includes("retry") || phase.includes("repair")) return ["repeat", "Retry"];
    if (phase === "generation" || phase === "workspace-stage") return ["code", "Generating"];
    if (["first-content", "answer", "explanation"].includes(phase)) return ["chat", "Answer"];
    return ["time", "Status"];
}

function ActivityIcon({icon}) {
    if (icon !== "brain") return <Icon icon={icon} size={14} aria-hidden="true"/>;
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 18V5a3 3 0 0 0-5.9-.7A4 4 0 0 0 3 9a4 4 0 0 0 1 6 4 4 0 0 0 3 5 3 3 0 0 0 5-2Zm0 0V5a3 3 0 0 1 5.9-.7A4 4 0 0 1 21 9a4 4 0 0 1-1 6 4 4 0 0 1-3 5 3 3 0 0 1-5-2ZM7 9a3 3 0 0 0 2 3m8-3a3 3 0 0 1-2 3m-8 4a3 3 0 0 1 2 1m8-1a3 3 0 0 0-2 1"/>
    </svg>;
}

export default function AiCodingActivity({entries = []}) {
    const listRef = useRef(null);
    const [following, setFollowing] = useState(true);
    const followingRef = useRef(true);
    const firstEntry = entries[0];

    useLayoutEffect(() => {
        followingRef.current = true;
        setFollowing(true);
    }, [firstEntry]);

    useLayoutEffect(() => {
        const list = listRef.current;
        if (!list) return;
        const followLatest = () => {
            if (followingRef.current) list.scrollTop = list.scrollHeight;
        };
        followLatest();
        // Opening a collapsed activity list or resizing its window can make
        // the latest row move even when no new event has arrived.
        const Observer = list.ownerDocument.defaultView?.ResizeObserver;
        if (!Observer) return;
        const observer = new Observer(followLatest);
        observer.observe(list);
        return () => observer.disconnect();
    }, [entries]);

    const onScroll = ({currentTarget: list}) => {
        if (!list.clientHeight) return;
        const atLatest = list.scrollHeight - list.clientHeight - list.scrollTop <= 8;
        followingRef.current = atLatest;
        setFollowing(atLatest);
    };

    const jumpToLatest = () => {
        const list = listRef.current;
        followingRef.current = true;
        setFollowing(true);
        list.scrollTop = list.scrollHeight;
        list.focus({preventScroll: true});
    };

    if (!entries.length) return null;
    return <>
    <ol ref={listRef} className={styles.list} aria-label="Coding activity" tabIndex={0} onScroll={onScroll}>
        {entries.map(({id, message, metadata}) => {
            const [icon, label] = activityKind(metadata?.phase, message);
            return <li key={id} className={styles.item}>
                <ActivityIcon icon={icon}/>
                <div>
                    <strong>{label}</strong> <span>{message}</span>
                    {metadata?.paths?.length > 0 && <ul className={styles.paths}>
                        {metadata.paths.map(path => <li key={path}><code>{path}</code></li>)}
                    </ul>}
                </div>
            </li>;
        })}
    </ol>
    {!following && <button type="button" className={styles.jump} onClick={jumpToLatest}>Jump to latest</button>}
    </>;
}
