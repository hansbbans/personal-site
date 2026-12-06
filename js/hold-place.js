// After a reload or a step back, the browser puts a page where it was. The
// food, gear and books pages draw their lists after they load, so for a
// moment they are too short for that, and the place is lost. This keeps the
// page as tall as it was when it was left until the list is in; the page's
// own script calls HoldPlace.release() once it is.
//
// Loaded in the <head>, so the height is set before anything is drawn.
window.HoldPlace = (() => {
    const root = document.documentElement;
    const key = () => `height:${location.pathname}${location.search}`;
    const kind = performance.getEntriesByType('navigation')[0]?.type;
    try {
        const height = Number(sessionStorage.getItem(key()));
        if (height > 0 && (kind === 'reload' || kind === 'back_forward')) root.style.minHeight = `${height}px`;
        window.addEventListener('pagehide', () => {
            try { sessionStorage.setItem(key(), String(root.scrollHeight)); } catch (error) { /* nowhere to keep it */ }
        });
    } catch (error) {
        // Storage is turned off: the page loads as it always did
    }
    return {
        release() { root.style.minHeight = ''; }
    };
})();
