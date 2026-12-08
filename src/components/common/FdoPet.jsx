import React, {useEffect, useRef} from "react";
import * as styles from "./FdoPet.module.css";

const LOOK_COLUMNS = 8;
const LOOK_DIRECTIONS = 16;
const RADIANS_PER_DIRECTION = 2 * Math.PI / LOOK_DIRECTIONS;

export function FdoPetActivity({size = 28, testId = "fdo-pet-activity"}) {
    return <span className={`${styles.sprite} ${styles.activity}`} style={{width: size}}
                 aria-hidden="true" data-testid={testId}/>;
}

export default function FdoPet({label, onClick, disabled, className, eventDocument, scopeSelector = "[data-pet-scope]"}) {
    const buttonRef = useRef(null);

    useEffect(() => {
        const button = buttonRef.current;
        const scope = button.closest(scopeSelector);
        const view = (eventDocument ?? button.ownerDocument).defaultView;
        const motion = view?.matchMedia?.("(prefers-reduced-motion: reduce)");
        if (!scope || !motion) return;

        let frame = null;
        let lastDirection = null;
        let pointer;

        const showDirection = (direction) => {
            if (direction === lastDirection) return;
            lastDirection = direction;
            const x = direction === null ? 0 : direction % LOOK_COLUMNS;
            const y = direction === null ? 0 : direction < LOOK_COLUMNS ? 50 : 100;
            button.style.setProperty("--pet-x", `${x * 100 / (LOOK_COLUMNS - 1)}%`);
            button.style.setProperty("--pet-y", `${y}%`);
        };

        const reset = () => {
            if (frame !== null) view.cancelAnimationFrame(frame);
            frame = null;
            showDirection(null);
        };

        const lookAtPointer = (event) => {
            if (motion.matches || event.pointerType !== "mouse") return;
            pointer = {x: event.clientX, y: event.clientY};
            if (frame !== null) return;

            frame = view.requestAnimationFrame(() => {
                frame = null;
                const bounds = button.getBoundingClientRect();
                if (!bounds.width || !bounds.height) return;
                const dx = pointer.x - (bounds.left + bounds.width / 2);
                const dy = pointer.y - (bounds.top + bounds.height / 2);
                if (Math.hypot(dx, dy) < bounds.width / 3) {
                    showDirection(null);
                    return;
                }
                // Sprite directions start at 12 o'clock and advance clockwise.
                const direction = Math.round(Math.atan2(dx, -dy) / RADIANS_PER_DIRECTION);
                showDirection((direction + LOOK_DIRECTIONS) % LOOK_DIRECTIONS);
            });
        };

        scope.addEventListener("pointermove", lookAtPointer, {passive: true});
        scope.addEventListener("pointerleave", reset);
        view.addEventListener("blur", reset);
        motion.addEventListener("change", reset);
        return () => {
            scope.removeEventListener("pointermove", lookAtPointer);
            scope.removeEventListener("pointerleave", reset);
            view.removeEventListener("blur", reset);
            motion.removeEventListener("change", reset);
            reset();
        };
    }, [eventDocument, scopeSelector]);

    return (
        <button
            ref={buttonRef}
            className={className ? `${styles.button} ${className}` : styles.button}
            type="button"
            data-testid="fdo-pet"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onClick}
        >
            <span className={styles.sprite} aria-hidden="true"/>
        </button>
    );
}
