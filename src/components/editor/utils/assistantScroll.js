// Moving a portal between documents or detaching an inactive task destroys
// Chromium's scroll boxes. Capture only moved elements, once per handoff.
// Keep the element identity so a new section never inherits another's offset.
export function captureAssistantScroll(root) {
    const offsets = [];
    for (const element of root.querySelectorAll('*')) {
        if (element.scrollTop || element.scrollLeft) {
            offsets.push([element, element.scrollTop, element.scrollLeft]);
        }
    }
    return () => {
        for (const [element, top, left] of offsets) {
            if (!root.contains(element)) continue;
            element.scrollTop = top;
            element.scrollLeft = left;
        }
    };
}
