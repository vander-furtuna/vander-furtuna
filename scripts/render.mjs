// Draws the README images. No dependencies, no external services.
//   node scripts/render.mjs stack             reads stack.json, writes assets/stack-*.svg
//   node scripts/render.mjs activity <folder>  reads GitHub's own API, writes the activity images
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const USER = process.env.GITHUB_REPOSITORY_OWNER ?? "vander-furtuna";
const WIDTH = 410;
// Empty space on the right, so two images side by side keep a gap and still stack flush left on a phone.
const GAP = 20;
const THEMES = {
  light: { deep: "#1d293d", ink: "#45556c", mute: "#5b6b83", guide: "#a9bbd3" },
  dark: { deep: "#f3f6fa", ink: "#d3dbe6", mute: "#9aa8bb", guide: "#46546a" },
};
// Bottom and top of each gradient, from the vander.id file.
const GRADIENTS = {
  interface: ["#f25a05", "#f2c70c"],
  "data and server": ["#9a2bff", "#c44dff"],
  native: ["#0073df", "#07a0ff"],
  "design and tools": ["#f20c0c", "#ff31e4"],
  year: ["#f25a05", "#f2c70c"],
  languages: ["#f25a05", "#f2c70c"],
};

const glyphs = JSON.parse(readFileSync(new URL("./instrument-sans.json", import.meta.url), "utf8"));
const round = (value) => Math.round(value * 100) / 100;

function measure(string, size, weight) {
  return [...string].reduce((sum, char) => sum + (glyphs[weight][char]?.[0] ?? 500), 0) * (size / 1000);
}

// Text becomes outlines, so it looks the same everywhere and needs no font file.
function text(string, x, y, { size, weight = 400, fill, anchor = "start" }) {
  const scale = size / 1000;
  let cursor = (anchor === "end" ? x - measure(string, size, weight) : x) / scale;
  const paths = [...string].map((char) => {
    const [advance, d] = glyphs[weight][char] ?? [500, ""];
    const path = d ? `<path transform="translate(${round(cursor)})" d="${d}"/>` : "";
    cursor += advance;
    return path;
  });
  return `<g fill="${fill}" transform="translate(0 ${y}) scale(${scale})">${paths.join("")}</g>`;
}

// The brand's period: a rectangle, 0.244 by 0.192 em.
const dot = (x, baseline, size) =>
  `<rect x="${x}" y="${round(baseline - size * 0.192)}" width="${round(size * 0.244)}" height="${round(size * 0.192)}" fill="url(#dot)"/>`;

const line = (y, color) => `<path d="M0 ${y}H${WIDTH}" stroke="${color}" stroke-dasharray="3 4"/>`;

function card({ name, title, height, theme, label, body }) {
  const [from, to] = GRADIENTS[name];
  const colors = THEMES[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH + GAP}" height="${height}" viewBox="0 0 ${WIDTH + GAP} ${height}" role="img" aria-label="${label}">
<defs><linearGradient id="dot" x1="0" y1="1" x2="0" y2="0"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>
<linearGradient id="ink" gradientUnits="userSpaceOnUse" x1="0" y1="${height}" x2="0" y2="0"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
${dot(0, 27, 42)}${text(title, 18, 27, { size: 23, weight: 600, fill: colors.deep })}
${line(45, colors.guide)}
${body(colors)}
</svg>
`;
}

function icon(slug, x, y) {
  if (!slug) return dot(x + 5.5, y + 16.5, 46);
  const d = readFileSync(new URL(`../assets/icons/${slug}.svg`, import.meta.url), "utf8").match(/ d="([^"]+)"/)[1];
  return `<path transform="translate(${x} ${y})" fill="url(#local)" d="${d}"/>`;
}

function renderStack() {
  const stack = JSON.parse(readFileSync(new URL("../stack.json", import.meta.url), "utf8"));
  for (const [name, items] of Object.entries(stack)) {
    const rows = Math.ceil(items.length / 2);
    const height = 62 + rows * 42;
    const [from, to] = GRADIENTS[name];
    for (const theme of Object.keys(THEMES)) {
      const svg = card({
        name, title: name, height, theme,
        label: `${name}: ${items.map(([label]) => label).join(", ")}`,
        body: (colors) =>
          `<defs><linearGradient id="local" gradientUnits="userSpaceOnUse" x1="0" y1="24" x2="0" y2="0"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
          items.map(([label, slug], index) => {
            const x = index >= rows ? 212 : 0;
            const y = 63 + (index % rows) * 42;
            return icon(slug, x, y) + text(label, x + 37, y + 19, { size: 20, fill: colors.ink });
          }).join("\n"),
      });
      writeFileSync(new URL(`../assets/stack-${name.replaceAll(" ", "-")}-${theme}.svg`, import.meta.url), svg);
    }
  }
}

async function fetchActivity() {
  const query = `query($login: String!) { user(login: $login) {
    contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { contributionCount } } } }
    repositories(first: 100, privacy: PUBLIC, isFork: false, ownerAffiliations: OWNER) { nodes { primaryLanguage { name } } } } }`;
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { authorization: `bearer ${process.env.GITHUB_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { login: USER } }),
  });
  const { data, errors } = await response.json();
  if (!response.ok || errors || !data?.user) throw new Error(`GitHub API: ${response.status} ${JSON.stringify(errors)}`);
  const calendar = data.user.contributionsCollection.contributionCalendar;
  return {
    total: calendar.totalContributions,
    days: calendar.weeks.flatMap((week) => week.contributionDays.map((day) => day.contributionCount)),
    languages: data.user.repositories.nodes.map((repository) => repository.primaryLanguage?.name).filter(Boolean),
  };
}

function longestStreak(days) {
  let best = 0;
  let current = 0;
  for (const count of days) {
    current = count > 0 ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return best;
}

async function renderActivity(folder) {
  const sample = process.env.ACTIVITY_SAMPLE;
  const { total, days, languages } = sample ? JSON.parse(readFileSync(sample, "utf8")) : await fetchActivity();
  const number = new Intl.NumberFormat("en-US").format(total);
  const active = days.filter((count) => count > 0).length;
  const streak = longestStreak(days);
  const tally = new Map();
  for (const name of languages) tally.set(name, (tally.get(name) ?? 0) + 1);
  const counts = [...tally]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5);
  const max = counts[0]?.[1] ?? 1;
  mkdirSync(folder, { recursive: true });

  for (const theme of Object.keys(THEMES)) {
    writeFileSync(`${folder}/year-${theme}.svg`, card({
      name: "year", title: "last 12 months", height: 250, theme,
      label: `${number} contributions in the last 12 months, ${active} active days, longest streak of ${streak} days`,
      body: (colors) =>
        text(number, -4, 138, { size: 98, weight: 600, fill: colors.deep }) +
        text("contributions", 0, 170, { size: 20, fill: colors.mute }) +
        line(190, colors.guide) +
        text(String(active), 0, 226, { size: 28, weight: 600, fill: colors.deep }) +
        text("active days", measure(String(active), 28, 600) + 9, 226, { size: 18, fill: colors.mute }) +
        text(String(streak), 205, 226, { size: 28, weight: 600, fill: colors.deep }) +
        text("days, best streak", 205 + measure(String(streak), 28, 600) + 9, 226, { size: 18, fill: colors.mute }),
    }));
    writeFileSync(`${folder}/languages-${theme}.svg`, card({
      name: "languages", title: "public repositories by language", height: 250, theme,
      label: `Public repositories by main language: ${counts.map(([name, count]) => `${name} ${count}`).join(", ")}`,
      body: (colors) =>
        counts.map(([name, count], index) => {
          const y = 77 + index * 38;
          const width = Math.max(10, (count / max) * 222);
          return text(name, 0, y, { size: 19, fill: colors.ink }) +
            `<rect x="124" y="${y - 14}" width="${round(width)}" height="15" fill="url(#ink)"/>` +
            text(String(count), 124 + width + 10, y, { size: 19, weight: 600, fill: colors.deep });
        }).join("\n"),
    }));
  }
}

const [command, folder = "dist"] = process.argv.slice(2);
if (command === "stack") renderStack();
else if (command === "activity") await renderActivity(folder);
else throw new Error("Use: node scripts/render.mjs stack | activity <folder>");
