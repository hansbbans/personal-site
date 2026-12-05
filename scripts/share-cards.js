#!/usr/bin/env node

// Makes images/share/<page>.png: the picture a link to each page unfolds
// into when it is sent in a message or posted. Each card is that page's
// question and its short answer, set like the page itself; the food and home
// cards also carry the dot map of the home city.
//
//   npm run cards
//
// Run it again after changing a question below, the fonts or the colours.
// The pages point at these files from their og:image tags.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { HOME_CITY } = require('../js/cities.js');

// `question` may hold <em> for the one word set in red
const CARDS = [
    {
        page: 'index',
        statement: true,
        question: 'Friends keep asking me the same few questions, so I keep the answers here.',
        answer: 'Where to eat, what to carry, what to read.',
        map: true
    },
    {
        page: 'food',
        question: `Where should I eat in <em>${HOME_CITY}</em>?`,
        answer: 'And in Paris, Tokyo, Los Angeles and eight other cities. Every dot is a place I’ve been.',
        map: true
    },
    {
        page: 'gear',
        question: 'What backpack should I get?',
        answer: 'One of two, after buying almost every backpack of the last five years. Plus the rest of what I use every day.'
    },
    {
        page: 'books',
        question: 'What should I read next?',
        answer: 'The ones that stuck: mostly novels, with some non-fiction, business and theology.'
    },
    {
        page: 'photos',
        question: 'Where was that taken?',
        answer: 'Kyoto, Zion, Paris, Big Sur, and home in New York. The place is written under each photo.'
    },
    {
        page: 'now',
        question: 'What are you up to?',
        answer: 'What I’m working on, reading and eating at the moment.'
    },
    {
        page: 'about',
        question: 'Who are you, anyway?',
        answer: 'I work in tech, live in Brooklyn, and have probably spent too much time researching backpacks and restaurants.'
    }
];

const WIDTH = 1200;
const HEIGHT = 630;

// What a card says, for the og:image:alt of the page it belongs to
const cardAlt = (card) => `${card.question.replace(/<[^>]+>/g, '')} ${card.answer}`;

async function makeCards(root) {
    const { chromium } = require('playwright');
    const { cities } = JSON.parse(fs.readFileSync(path.join(root, 'data/food-data.json'), 'utf8'));
    const home = cities.find((city) => city.name === HOME_CITY);
    const out = path.join(root, 'images/share');
    fs.mkdirSync(out, { recursive: true });

    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(path.join(root, 'scripts/share-card.html')).href);

    for (const card of CARDS) {
        await page.evaluate(({ card, places }) => {
            const question = document.getElementById('question');
            question.innerHTML = card.question;
            question.classList.toggle('is-statement', !!card.statement);
            document.getElementById('answer').textContent = card.answer;
            const map = document.getElementById('map');
            map.replaceChildren();
            if (card.map) DotMap.render(map, places, { width: 380, height: 380, pad: 44, radius: 6, furniture: false });
            return document.fonts.ready;
        }, { card, places: home ? home.restaurants : [] });

        // Words that run off the card are a mistake in the list above
        const fits = await page.evaluate(() => {
            const body = document.querySelector('.card-body');
            return body.scrollHeight <= body.clientHeight && body.scrollWidth <= body.clientWidth;
        });
        if (!fits) throw new Error(`The ${card.page} card's words don't fit`);

        await page.screenshot({ path: path.join(out, `${card.page}.png`) });
        console.log(`made  images/share/${card.page}.png`);
    }
    await browser.close();
}

module.exports = { CARDS, WIDTH, HEIGHT, cardAlt };

if (require.main === module) {
    makeCards(path.join(__dirname, '..')).catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
