// Moving a portal between documents or detaching an inactive task destroys
// Chromium's scroll boxes. Capture only moved elements, once per handoff.
// Keep the element identity so a new section never inherits another's offset.
export function captureAssistantScroll(root) {
    const offsets = [];
    for (const element of root.querySelectorAll('*')) {
        const field = element.dataset.assistantInput;
        // A short conversation fits in the window at offset zero. Docking
        // should keep the latest reply visible, even when it no longer fits.
        const atEnd = element.hasAttribute('data-assistant-thread') && element.clientHeight > 0 &&
            element.scrollHeight - element.clientHeight - element.scrollTop <= 1;
        if (element.scrollTop || element.scrollLeft || field || atEnd) {
            offsets.push({previous: element, top: element.scrollTop, left: element.scrollLeft, field, atEnd});
        }
    }
    return () => {
        for (const {previous, top, left, field, atEnd} of offsets) {
            // A companion-created input gets an editor-native replacement on
            // return. Its React id stays stable across this one handoff.
            const element = root.contains(previous) ? previous :
                field && root.querySelector(`[data-assistant-input="${field}"]`);
            if (!element) continue;
            if (element !== previous && previous.selectionStart != null && element.value === previous.value) {
                element.setSelectionRange(previous.selectionStart, previous.selectionEnd, previous.selectionDirection);
            }
            if (atEnd && !element.hasAttribute('data-assistant-thread')) continue;
            element.scrollTop = atEnd ? element.scrollHeight - element.clientHeight : top;
            element.scrollLeft = left;
        }
    };
}
