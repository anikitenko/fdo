// Runs in the renderer. The guidance rows inherit the opaque callout surface.
function calloutContrast(nodes) {
    const ctx = document.createElement('canvas').getContext('2d');
    function luminance(color) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, value => {
            const c = value / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return nodes.map(node => {
        const surface = luminance(getComputedStyle(node).backgroundColor);
        const ratio = element => {
            const ink = luminance(getComputedStyle(element).color);
            return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
        };
        const heading = node.querySelector('.bp6-heading, strong');
        return {fields:[...node.querySelectorAll('dt,dd')].map(ratio), text: ratio(node), icon: ratio(node.querySelector('.bp6-icon')), heading: heading && ratio(heading)};
    });
}

module.exports={calloutContrast};
