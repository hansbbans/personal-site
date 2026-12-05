// Home page: draws one small dot map per city from the food guide's data.
// Pointing at a city puts its name into the question above. The page already
// lists the cities with an empty square each, so the maps land without
// moving anything.
document.addEventListener('DOMContentLoaded', async () => {
    const list = document.getElementById('cityMultiples');
    const question = document.getElementById('foodQuestion');
    const questionCity = document.getElementById('foodQuestionCity');
    const count = document.getElementById('foodCount');
    if (!list || !question || !questionCity) return;

    const cityUrl = (name) => `food.html?city=${encodeURIComponent(name)}`;
    const ask = (name) => {
        questionCity.textContent = name;
        question.href = cityUrl(name);
    };

    try {
        const response = await fetch('data/food-data.json');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        // Same order as the food page: home first, then by how much is there
        const cities = [...data.cities].sort((a, b) => {
            if (a.name === 'NYC') return -1;
            if (b.name === 'NYC') return 1;
            return (b.restaurants?.length || 0) - (a.restaurants?.length || 0);
        });

        const total = cities.reduce((sum, city) => sum + (city.restaurants?.length || 0), 0);
        if (count) count.textContent = `${total} places in ${cities.length} cities`;

        const items = cities.map((city) => {
            const places = city.restaurants || [];
            const item = document.createElement('li');
            const link = document.createElement('a');
            link.className = 'city-multiple';
            link.href = cityUrl(city.name);

            const map = document.createElement('div');
            DotMap.render(map, places, {
                width: 120,
                height: 120,
                pad: 16,
                radius: 3,
                furniture: false,
                label: `Dot map of ${places.length} places in ${city.name}`
            });

            const name = document.createElement('b');
            name.textContent = city.name;
            const number = document.createElement('span');
            number.textContent = ` ${places.length}`;

            link.append(map, name, number);
            link.addEventListener('pointerenter', () => ask(city.name));
            link.addEventListener('focus', () => ask(city.name));
            item.appendChild(link);
            return item;
        });
        list.replaceChildren(...items);

        // The question as friends actually ask it, when that city is in the guide
        const asked = questionCity.textContent.trim();
        ask(cities.some((city) => city.name === asked) ? asked : cities[0].name);
    } catch (error) {
        // The city links still work; only the empty squares go
        console.warn('Could not draw the city maps:', error);
        list.classList.add('no-maps');
    }
});
