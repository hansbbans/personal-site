// The order the food guide's cities appear in, wherever they appear: home
// first, then by how many places each has. The city buttons written into
// food.html and index.html (scripts/sync-static.js) follow it too, so a
// button's position always means the same city.
const HOME_CITY = 'NYC';

function sortCities(cities) {
    const size = (city) => city.restaurants?.length || 0;
    return [...cities].sort((a, b) => {
        if (a.name === HOME_CITY) return -1;
        if (b.name === HOME_CITY) return 1;
        return size(b) - size(a);
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { HOME_CITY, sortCities };
}
